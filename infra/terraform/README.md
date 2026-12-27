# Photlas インフラ（Terraform）

Spec#147「インフラ構成の全面 IaC 化」の実装。AWS の全インフラを Terraform で単一正本化する。

## 方針（Spec#147 決定事項のサマリ）

- **import 先行**：稼働中の本番リソースを `terraform import` で取り込み、`terraform plan` が **No changes（差分ゼロ）** になることで「コード＝実構成」を検証する。import 自体はリソースを変更しないため本番無害・コスト0。
- **state は4分割**：`shared`（VPC/NAT/ALB本体/ACM/ECR・prod/staging 共通）／`prod`／`staging`／`dns-email`（メール系 DNS の隔離）。
- **公開リポジトリ対応（決定 E）**：`*.tf` の汎用コードはコミット。具体値（`*.tfvars`）・`*.tfstate`・`backend.hcl`・`.terraform/` は `.gitignore`。モジュールに account ID/ARN をハードコードしない。
- **apply はハイブリッド（決定 F）**：PR で `plan` を可視化、`apply` は手動/承認ゲート。本番自動 apply はしない。
- **冬眠（決定 D）**：コスト削減の「畳む/戻す」は `terraform destroy/apply` で再現（RDS は final snapshot＋snapshot 復元、EC2 は CI 再デプロイ）。

詳細は `documents/spec/SPEC-0147.md`。

## ディレクトリ

```
infra/terraform/
└── envs/
    ├── shared/     # 【state①】VPC/NAT/ALB本体/ACM/ECR/VPCフローログ/GitHub OIDC ＋ Route53 ゾーン参照
    ├── prod/       # 【state②】本番（import 先行・plan no-op）
    ├── staging/    # 【state③】ステージング（生存リソースは import・EC2/RDS はコードのみ）
    └── dns-email/  # 【state④】メール系 DNS（冬眠 destroy 経路に含めない・prevent_destroy）
```

> **モジュールは未使用**：当初案（§5.1）の `modules/` は作らず、各 env 直下にフラットな `.tf` を
> 置く構成にした。import 先行＋env ごとの実構成差（prod/staging で OAC・ロール・lifecycle 等が
> 非対称）が大きく、モジュール抽象より「実機に1:1で対応する素直な HCL」の方が import と
> plan no-op 検証がしやすいと判断したため。共有リソースは remote state / data source で参照する。

## 使い方（各 env ディレクトリで実行）

state バケットは Terraform の外で bootstrap 済み（`photlas-terraform-state-<ACCOUNT_ID>`、ap-northeast-1、versioning＋SSE＋native lock）。
バックエンドの具体値は `backend.hcl`（Git 管理外）に置き、partial backend config で init する。

```bash
# 初期化（バックエンドの具体値は backend.hcl から）
terraform init -backend-config=backend.hcl

# テスト＝差分ゼロの確認（import 後にこれが No changes になれば正本化 OK）
terraform validate
terraform plan
```

prod・staging の `plan`・`apply` には、`-var-file=<env>.tfvars` を付ける（tfvars も Git 管理外）。

## import の進め方（TDD：plan no-op をテストとする）

1. 対象リソースの `.tf` を実構成に合わせて記述（`scripts/hibernate/state/*.json` を参照ソースに）
2. `terraform import <addr> <id>` で state に取り込む（**リソース未変更**）
3. `terraform plan` が **No changes** になるまで `.tf` を修正（= テストが green）
4. 小さく1リソースずつ。差分が出たら実構成に合わせる

> import/plan/バケット作成など AWS に触れる操作は、本リポジトリの運用ルール（Spec#147）に従い段階承認で実行する。

## 新しい公開ルートを足すとき（再発防止・必須レビュー観点）

本 Spec の発端は「公開ルートを足したのに CloudFront ビヘイビア＋ALB ルールの追加が漏れ、SEO/OGP が
サイレント未配信になった」事故（`/tags`=#136・`/photo-viewer`=#58）。**コード上で 1 セット**にして再発を防ぐ。

backend に新しい SSR/OGP 公開ルート（例 `/foo/*`）を足すときは、**同じ PR で必ず以下を全部**書く:

1. `envs/prod/cloudfront.tf` と `envs/staging/cloudfront.tf` に `/foo/*` の `ordered_cache_behavior`
   （ALB オリジン向け）を追加。
2. `envs/prod/alb_rules.tf` と `envs/staging/alb_rules.tf` に host+path のリスナールール（`/foo/*` → tg）を追加。
3. 必要なら `frontend` のサイトマップ/プリレンダ対象にも追加。

`/api/*` に、Cookie や IP アドレスなど **`Authorization` 以外で人を見分ける API** を足すときは、両方の env の
`cloudfront.tf` の `uncached_api_paths` にも足す（`/api/*` のキャッシュの決まりは、その違いを見分けない。Spec#182）。

> 二重の番犬: 上記に加え、`deploy.yml` のデプロイ後スモークテスト（`/tags` の SSR・`/photo-viewer` の
> 個別 OGP・`/api/*` と写真のキャッシュを検証）が配信レイヤーの退化を毎デプロイで検知する
> （#136 §9 / #58 §6 / #182 で実装済）。

## CI（GitHub Actions・決定 F）

`.github/workflows/terraform.yml` が PR で `fmt-check` / `validate` / `plan` を 4 env 分実行し、
plan を PR にコメントする。`apply` は CI では行わず**手元（ローカル）**で実行する。

- AWS 認証は **OIDC**（長期キー不使用）。CI の plan は読み取り専用ロール **PhotlasTerraformPlanRole**
  （`ReadOnlyAccess` のみ）を引き受ける。書き込み権限を持つデプロイロール **PhotlasGitHubActionsRole**
  とは**別ロール・別信頼**（デプロイは main/develop プッシュのみ・PR からは引き受け不可）。
- plan は `-lock=false` で state を書かない。
- 必要な GitHub 設定はワークフロー冒頭コメント参照（`AWS_ACCOUNT_ID` / `*_MODERATION_API_KEY` /
  `STAGING_SHARED_S3_OAC_ID`）。

## 冬眠（コスト削減の畳む/戻す・決定 D / §5.3）

「畳む/戻す」は手続きスクリプト（旧 `scripts/hibernate/`）ではなく Terraform で行う。

**畳む（fold）:**
- **staging だけ畳む**＝ staging state を `terraform -chdir=envs/staging destroy`
  （共有 ALB・VPC・Route53・本番は無傷。decision H の blast radius 分離）。
  ※ RDS は `prevent_destroy`/`deletion_protection` を一時的に外す必要あり。destroy 時に
  `final_snapshot_identifier` のスナップショットが自動取得される。
- **本番も畳む**＝ prod state も同様に destroy（RDS は final snapshot）。
- **共有 NAT（≈¥8,160/月）を畳む**＝ shared の `aws_nat_gateway`/`aws_eip.nat` と private RT の
  NAT ルートを落とす。※ 現状は env-destroy 方式で実装済み（§6.8 の OR 条件を満たす）。NAT 単体を
  VPC を残したまま畳む `nat_enabled` トグル（count=0）は、本番ネットワーク state への影響を避けるため
  **実際に冬眠する時に count 化＋state mv で導入**する（未実装・runbook のみ）。

**戻す（unfold）= `terraform apply`:**

本番は、先に下の「本番を戻す前の準備」を済ませる。`cd` で始まるコマンドは、リポジトリの直下から行う。

1. `terraform apply` で RDS・EC2・NAT 等を再作成。
   - **`shared` を先に、そのあと `prod`（または `staging`）を反映する。** `prod` は、`shared` が作り直す ALB の
     接続先を使うため。PR に出ている `prod` の `plan` は、`shared` を反映する前のものなので、古い ALB を指している。
   - `apply` は、変更の一覧を出して止まる。**削除（destroy）が 0 件であること**を確かめてから `yes` と入れる。
     `plan -out=...` でファイルに残すと、パスワードも入るので使わない。

     ```bash
     cd infra/terraform/envs
     terraform -chdir=shared init -backend-config=backend.hcl
     terraform -chdir=shared apply
     ```

     `shared` が終わってから、`prod` を反映する。

     ```bash
     terraform -chdir=prod init -backend-config=backend.hcl
     terraform -chdir=prod apply -var-file=prod.tfvars
     ```

   - **本番のデータベースは、空で作られる**（前の本番のデータは破棄すると決めたため。Spec#191）。
     表は、アプリが最初に起動したときに作られる。
   - staging の RDS は、冬眠スナップショット（`snapshot_identifier = photlas-db-staging-hibernate-...`）から復元する（データ保持）。
   - EC2 は素のインスタンスを作り、アプリは CI（`deploy.yml`）の SSM 再デプロイで復元。
   - **Lambda（写真の審査とサムネイル作り）のコードは、`apply` では新しくならない。** 本番は、`prod` を反映したあと、
     メンテナンス画面を解除する前に、リポジトリの直下で次を行う。最後に `完了` と出ればよい。
     古いままだと、審査が済んだ写真をコピーしたときに、もう一度審査してしまう（Spec#162）。

     ```bash
     ./scripts/deploy-lambda.sh prod
     ```

2. **secrets を同期**（§5.6・下記）。
3. CloudFront の ALB オリジン・A レコードは apply で live な共有 ALB を指すよう自己修復する
   （冬眠で ALB が再作成され DNS が変わってもドリフトしない）。
4. **本番は、メンテナンス画面を出したままデプロイし、サーバーが動いてから解除する**（Spec#182）。
   問題を直して、もう一度公開するときも、同じ順番で行う。
   1. デプロイ。何かの変更を `main` に取り込むと始まる（手動で始めるボタンはない）。
      - `envs/prod/cloudfront.tf` に `import` ブロックが残っていれば、それを消す PR を作ってマージする。
        メンテナンス画面用の関数を Terraform の管理に取り込むための記述で、`prod` の反映が済めば要らない。
        残したまま次に本番を畳むと、関数もなくなるので、作り直すときの `apply` が失敗する。
        反映の前に消すと、関数をもう一度作ろうとして失敗するので、必ず反映のあとに消す。
      - 消すものも、ほかに取り込む変更もなければ、中身のないコミット（`git commit --allow-empty`）で PR を作ってマージする。

      画面が出ているので、`Health check` の手順で**必ず「失敗」と表示される**。その前の
      `Deploy to Production EC2 via SSM` まで成功していればよい。それより前で失敗したら、解除せずに直す。
   2. サーバーが動いていることを確かめる。`healthy` と出るまで、解除しない。
      1 の手順は、起動した直後にアプリが落ちても「成功」と表示されるため。
      状態が変わるまで1分半ほどかかるので、デプロイが終わって2分ほど待ってから見る（直後は、前の状態が出ることがある）。

      ```bash
      aws elbv2 describe-target-health --region ap-northeast-1 \
        --target-group-arn "$(aws elbv2 describe-target-groups --region ap-northeast-1 \
          --names photlas-tg-prod --query 'TargetGroups[0].TargetGroupArn' --output text)" \
        --query 'TargetHealthDescriptions[].TargetHealth.State' --output text
      ```

   3. `./scripts/maintenance-off.sh prod`（ALB のメンテナンス用の決まりは、`apply` で作られる）。
      CloudFront に残っている応答も消し、消し終わるのを待ってから解除する（最大 10 分）。
      途中で止まったら、原因を直してもう一度実行する。
   4. すぐに `./scripts/verify-cloudfront-cache.sh prod` を手元で実行する。画面が出ている間は、デプロイの最後の
      自動の確認が動かないため。NG が出たら、Spec#182 の 7 章の表に従う（`./scripts/maintenance-on.sh prod` で戻す）。
      投稿された写真を開けるかも確かめるが、公開中の写真がまだなければ省略と出る。最初の写真が公開されたら、もう一度実行する。
   5. 自動の見張り（死活監視。Spec#148）が動いているかを確かめる。タグのページと写真の共有ページを 30 分おきに見て、
      おかしければメールで知らせる仕組み。Terraform の外で作っているので、止まっていても `apply` では動き出さない。

      ```bash
      aws synthetics get-canary --region ap-northeast-1 --name photlas-seo-canary \
        --query 'Canary.Status.State' --output text
      ```

      - `RUNNING` なら、動いている。
      - `STOPPED` か `READY` なら、止まっているので動かす。

        ```bash
        aws synthetics start-canary --region ap-northeast-1 --name photlas-seo-canary
        ```

      - `ERROR` か、見つからない（`ResourceNotFoundException`）なら、作り直す（`scripts/canary/README.md` の「デプロイ」）。

   `deploy.yml` は、画面が出ていないときは、最後に `photlas.jp` を開いて動きを確かめ、CloudFront のキャッシュの
   設定も確かめる（4 と同じスクリプト）。
   キャッシュの確認には、本番の写真のバケットにある `assets/blocked-content.png` を使う（リポジトリにはない）。消すと、毎回 NG になる。

> ⚠ **prod を畳む前に必ず staging で `apply→destroy→apply→データ保持` を実証する**
> （本番 RDS をぶっつけ本番で畳まない・§5.3）。

## 本番を戻す前の準備（Spec#182）

先に `aws` と `gh` にログインしておく。1 は毎回行う。2 と 3 は、`terraform apply` に要る設定ファイルが手元にないときに行う
（Git に入れていないため）。

1. ALB の証明書の期限を確かめる。ALB がない間は使われていないので、自動では更新されない（AWS の文書による）。

   ```bash
   aws acm list-certificates --region ap-northeast-1 --output table \
     --query 'CertificateSummaryList[].{domain:DomainName,status:Status,expires:NotAfter,in_use:InUse}'
   ```

   - `photlas.jp` の `status` が `ISSUED` で、`expires` が先の日付なら、次へ進む。
   - **切れていたら（`EXPIRED`）、`apply` せずに、新しい証明書を作る**（`envs/shared/acm.tf` の変更が要る）。
     切れたまま公開すると、CloudFront が ALB につながらず、API がすべてエラーになる。`healthy` の確認では分からない。
   - 残りが 45 日より短いときは、使い始めても自動で更新されるか、AWS の文書に書かれていない。
     反映したあとも、期限が延びたかを見る。

2. `backend.hcl` を、`envs/shared/` と `envs/prod/` に作る（`key` だけが違う。CI の `terraform.yml` と同じ値）。

   ```bash
   cd infra/terraform/envs
   ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
   for ENV_NAME in shared prod; do
     cat > "$ENV_NAME/backend.hcl" <<EOF
   bucket       = "photlas-terraform-state-$ACCOUNT_ID"
   key          = "$ENV_NAME/terraform.tfstate"
   region       = "ap-northeast-1"
   encrypt      = true
   use_lockfile = true
   EOF
   done
   ```

3. データベースのパスワードと、審査の Lambda がサーバーを呼ぶときの鍵を新しく作り、`envs/prod/prod.tfvars` と
   GitHub Secrets の両方に入れる。新しいデータベースのパスワードは `prod.tfvars` の値になり、アプリは GitHub Secrets の
   値でつなぐので、違うとアプリが動かない。2 と同じターミナルで続ける（値は画面に出ない）。

   ```bash
   DB_PASSWORD="$(openssl rand -hex 24)"
   MODERATION_API_KEY="$(openssl rand -hex 32)"
   (umask 077 && cat > prod/prod.tfvars <<EOF
   state_bucket       = "photlas-terraform-state-$ACCOUNT_ID"
   db_password        = "$DB_PASSWORD"
   moderation_api_key = "$MODERATION_API_KEY"
   EOF
   )
   printf '%s' "$DB_PASSWORD" | gh secret set PRODUCTION_DATABASE_PASSWORD
   printf '%s' "$MODERATION_API_KEY" | gh secret set PRODUCTION_MODERATION_API_KEY
   unset DB_PASSWORD MODERATION_API_KEY
   ```

   - **本番のデータベースがまだないときだけ行う。** あるときに行うと、データベースのパスワードは変わらず
     （`ignore_changes`）、GitHub Secrets だけが変わるので、次のデプロイでアプリがつながらなくなる。
   - 自分で決めるときも、英数字だけにする。`deploy.yml` が文字の置き換え（`sed`）で渡すので、`&` `|` `\` `'` などが入ると壊れる。
   - `prod.tfvars` は、パスワード管理アプリなどに控えておく。GitHub Secrets の値は、あとから見られない。

## 復旧後の secrets 同期（§5.6）

冬眠の destroy/apply で **instance ID・CloudFront dist ID・bucket 名**が変わるため、
`deploy.yml` が参照する GitHub Secrets を更新する。Terraform output から取得する
（staging は `envs/staging` で、`production_*`・`PRODUCTION_*` を `staging_*`・`STAGING_*` に読み替える）:

```bash
cd infra/terraform/envs/prod
gh secret set PRODUCTION_INSTANCE_ID -b "$(terraform output -raw production_instance_id)"
gh secret set PRODUCTION_CLOUDFRONT_DISTRIBUTION_ID -b "$(terraform output -raw production_cloudfront_distribution_id)"
gh secret set PRODUCTION_S3_BUCKET -b "$(terraform output -raw production_uploads_bucket)"
gh secret set PRODUCTION_CLOUDFRONT_DOMAIN -b cdn.photlas.jp
```

- `PRODUCTION_S3_BUCKET` は、投稿写真の保存先（uploads）。画面用のバケット（frontend）を入れると、写真が画面のファイルと
  同じ場所に入り、次のデプロイの `aws s3 sync --delete` で消えてしまう。
- `PRODUCTION_CLOUDFRONT_DOMAIN` は、写真の配信元。サーバーが写真の URL を作るときに使う。画面用の配信のドメイン
  （`production_cloudfront_domain`）を入れると、写真が1枚も表示されなくなる。staging は `test-cdn.photlas.jp`。

`PRODUCTION_DATABASE_URL`・`PRODUCTION_DATABASE_USER` は、データベースを同じ名前（`photlas-db-prod`）・同じ利用者（`postgres`）で
作り直すので、変えなくてよい見込み（§5.3）。アプリがデータベースにつながらないときは、この2つも確かめる。

これで restore.sh の「secret 更新の積み残し（旧 instance-id のままデプロイが `InvalidInstanceId` で失敗）」を解消する。
