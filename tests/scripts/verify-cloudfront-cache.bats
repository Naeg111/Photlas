#!/usr/bin/env bats
#
# Spec#182: scripts/verify-cloudfront-cache.sh の動作を検証する。
# ネットワークには出ず、CloudFront の代わりをする偽の curl を使う。

load helpers

SCRIPT="$REPO_ROOT/scripts/verify-cloudfront-cache.sh"
DEPLOY_WORKFLOW="$REPO_ROOT/.github/workflows/deploy.yml"
PHOTO_URL="https://cdn.photlas.jp/uploads/1/a.webp"
DEFAULT_PHOTO_URL="https://cdn.photlas.jp/assets/blocked-content.png"

# FAKE_FAULT で、設定の間違いを再現する
#   shared:   クエリを見分けず、同じ応答を返す（直す前の設定）
#   nocache:  公開の API もためない
#   leak:     ログイン中の応答をためて、ほかの人に返す
#   dropauth: Authorization を API に届けない
#   photo:    写真の印を、最初に読んだ相手のまま返す
#   down:     1回もつながらない
#   evildown: 知らないサイトとして読むときだけ、つながらない
#   errormark:    エラーの応答に、ためる印を付ける
#   errorcache:   エラーの応答を、長くためる
#   nodate:       応答を作った時刻が分からない
#   selfcache:    ログイン中の応答をためて、本人にだけ返す
#   logincache:   ログインの入口の応答をためる
#   countrycache: 今いる国の応答をためる
#   nophoto:      確かめる写真が、配信元にない
#   wrongdomain:  投稿された写真の URL が、画面用の配信を指している（ないファイルには、トップページが 200 で返る）
#   lostposts:    投稿された写真が、どれも配信元にない
#   lostfirst:    投稿された写真のうち、1枚目だけが配信元にない
#   noposts:      まだ誰も投稿していない
#   prefix:       細工した X-Forwarded-Prefix で、応答が変わる
setup() {
  FAKE_DIR="$(mktemp -d)"
  export FAKE_DIR FAKE_FAULT=""
  cat > "$FAKE_DIR/curl" <<'FAKE_CURL'
#!/bin/bash
origin="" auth="" prefix="" url="" wants_body=true
while [ $# -gt 0 ]; do
  case "$1" in
    -H) header="$2"
        [ "${header:0:1}" = "@" ] && header="$(cat "${header:1}")"
        case "$header" in
          Origin:*) origin="${header#Origin: }" ;;
          Authorization:*) auth="${header#Authorization: }" ;;
          X-Forwarded-Prefix:*) prefix="${header#X-Forwarded-Prefix: }" ;;
        esac
        shift 2 ;;
    -D) wants_body=false; shift 2 ;;
    -o|--max-time) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
echo "$url" >> "$FAKE_DIR/calls"
[ "$FAKE_FAULT" = down ] && exit 7
[ "$FAKE_FAULT" = evildown ] && [ "$origin" = "https://evil.example" ] && exit 7

respond() { printf 'HTTP/2 %s\r\n' "$1"; shift; printf '%s\r\n' "$@"; }
# 指定した間違いのときだけ、3回目から「ためた応答」になる。使い方: hit_if <間違い>
hit_if() {
  if [ "$FAKE_FAULT" = "$1" ] && [ "$(grep -cxF "$url" "$FAKE_DIR/calls")" -ge 3 ]; then
    echo "x-cache: Hit from cloudfront"
  else
    echo "x-cache: Miss from cloudfront"
  fi
}
cors=""; [ -n "$origin" ] && [ "$origin" != "https://evil.example" ] && cors="access-control-allow-origin: $origin"
case "$url" in
  */api/v1/spots\?check=*)
    mark="no-store"; [ "$FAKE_FAULT" = errormark ] && mark="public, max-age=60"
    # ためた応答が返るときだけ、待ったあとも、作った時刻が変わらない
    date="date: Sat, 26 Dec 2026 00:00:00 GMT"
    [ -f "$FAKE_DIR/slept" ] && [ "$(hit_if errorcache)" != "x-cache: Hit from cloudfront" ] && date="date: Sat, 26 Dec 2026 00:00:12 GMT"
    [ "$FAKE_FAULT" = nodate ] && date=""
    respond 400 "cache-control: $mark" "x-cache: Error from cloudfront" "$date" ;;
  */api/v1/auth/oauth2/authorization/*)
    respond 302 "cache-control: no-cache, no-store" "$(hit_if logincache)" ;;
  */api/v1/categories\?check=*)
    mark="public, max-age=300"; [ "$FAKE_FAULT" = prefix ] && [ -n "$prefix" ] && mark="no-cache, no-store"
    respond 200 "cache-control: $mark" "x-cache: Miss from cloudfront" ;;
  */api/v1/geo/my-country)
    respond 200 "cache-control: no-cache, no-store" "$(hit_if countrycache)" ;;
  */api/v1/spots\?north=90*)
    [ "$FAKE_FAULT" = noposts ] && { printf '[]'; exit; }
    cdn="${url%%/api/*}"; cdn="${cdn/photlas.jp/cdn.photlas.jp}"; cdn="${cdn/test.cdn/test-cdn}"
    "$wants_body" && printf '[{"spotId":1,"thumbnailUrl":"%s/thumbnails/1/a.webp"},{"spotId":2,"thumbnailUrl":"%s/thumbnails/2/b.webp"}]' "$cdn" "$cdn" ;;
  */thumbnails/*)
    case "$FAKE_FAULT:$url" in
      wrongdomain:*) respond 200 "content-type: text/html" ;;
      lostposts:*|lostfirst:*/1/a.webp) respond 403 "content-type: application/xml" ;;
      *) respond 200 "content-type: image/webp" ;;
    esac ;;
  */api/v1/spots*)
    key="$url|$origin"; [ "$FAKE_FAULT" = shared ] && key="spots"
    hit="Miss from cloudfront"; grep -qxF "$key" "$FAKE_DIR/seen" 2>/dev/null && [ "$FAKE_FAULT" != nocache ] && hit="Hit from cloudfront"
    echo "$key" >> "$FAKE_DIR/seen"
    respond 200 "cache-control: public, max-age=60" "x-cache: $hit" "$cors" ;;
  */api/v1/users/me)
    code=401; [ "$auth" = "Bearer good-token" ] && [ "$FAKE_FAULT" != dropauth ] && code=200
    if [ "$FAKE_FAULT" = leak ] && [ -f "$FAKE_DIR/leaked" ]; then code=200; fi
    [ "$code" = 200 ] && touch "$FAKE_DIR/leaked"
    respond "$code" "cache-control: no-cache, no-store" "$(hit_if selfcache)" ;;
  *)
    [ "$FAKE_FAULT" = nophoto ] && { respond 403 "x-cache: Error from cloudfront"; exit; }
    [ "$FAKE_FAULT" = photo ] && cors="access-control-allow-origin: https://photlas.jp"
    respond 200 "x-cache: Hit from cloudfront" "vary: Origin" "$cors" ;;
esac
FAKE_CURL
  # 待たずに、待ったことだけを残す
  printf '#!/bin/bash\ntouch "$FAKE_DIR/slept"\n' > "$FAKE_DIR/sleep"
  chmod +x "$FAKE_DIR/curl" "$FAKE_DIR/sleep"
  export PATH="$FAKE_DIR:$PATH"
}

teardown() { rm -rf "$FAKE_DIR"; }

# macOS の bash 3.2 は、テストの途中の [[ ]] の失敗を見逃すので、関数にして確かめる
shows() { grep -qF -- "$1" <<< "$output" || { echo "「$1」が出ていない: $output"; return 1; }; }
hides() { ! grep -qF -- "$1" <<< "$output" || { echo "「$1」が出ている: $output"; return 1; }; }

@test "verify-cloudfront-cache.sh: 実行できて、shellcheck に通る" {
  assert_script_executable "$SCRIPT"
  assert_shellcheck_passes "$SCRIPT"
}

@test "verify-cloudfront-cache.sh: 環境の指定がないか、知らない名前なら断る" {
  run bash "$SCRIPT"
  [ "$status" -ne 0 ]
  run bash "$SCRIPT" staging
  [ "$status" -ne 0 ]
}

@test "verify-cloudfront-cache.sh: 知らない指定は断る" {
  run bash "$SCRIPT" prod --photo
  [ "$status" -ne 0 ]
  [ ! -f "$FAKE_DIR/calls" ]
}

@test "verify-cloudfront-cache.sh: 正しい設定なら、すべて OK で終わる" {
  PHOTLAS_ACCESS_TOKEN=good-token run bash "$SCRIPT" prod "$PHOTO_URL"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  hides "NG"
  hides "省略"
}

@test "verify-cloudfront-cache.sh: 通行証がなければ、その確認を省略したと伝える" {
  run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [ "$(grep -c '省略' <<< "$output")" -eq 1 ]
  shows "PHOTLAS_ACCESS_TOKEN がない"
}

@test "verify-cloudfront-cache.sh: 写真の URL がなければ、本番では、配信元にいつもある画像で確かめる" {
  run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  grep -qxF "$DEFAULT_PHOTO_URL" "$FAKE_DIR/calls"
}

@test "verify-cloudfront-cache.sh: 写真の URL がなければ、その画像がないステージングでは省略したと伝える" {
  run bash "$SCRIPT" test
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  shows "写真の配信の確認は省略"
}

@test "verify-cloudfront-cache.sh: --photo-only では、写真の配信だけを確かめる" {
  run bash "$SCRIPT" prod --photo-only
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  shows "OK  写真を"
  [ "$(sort -u "$FAKE_DIR/calls")" = "$DEFAULT_PHOTO_URL" ]
}

@test "verify-cloudfront-cache.sh: --photo-only で確かめる写真がなければ、成功にしない" {
  run bash "$SCRIPT" test --photo-only
  [ "$status" -ne 0 ]
  hides "OK"
}

@test "verify-cloudfront-cache.sh: test では、ステージングだけを呼ぶ" {
  run bash "$SCRIPT" test
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [ "$(grep -cE '^https://test(-cdn)?\.photlas\.jp/' "$FAKE_DIR/calls")" -eq "$(wc -l < "$FAKE_DIR/calls")" ]
}

@test "verify-cloudfront-cache.sh: 設定の間違いを見つける" {
  for fault in shared nocache leak dropauth photo evildown errormark errorcache nodate selfcache logincache countrycache nophoto wrongdomain lostposts prefix; do
    rm -f "$FAKE_DIR/seen" "$FAKE_DIR/leaked" "$FAKE_DIR/calls" "$FAKE_DIR/slept"
    FAKE_FAULT="$fault" PHOTLAS_ACCESS_TOKEN=good-token run bash "$SCRIPT" prod "$PHOTO_URL"
    [ "$status" -ne 0 ] && shows "NG" || { echo "$fault を見逃した: $output"; return 1; }
  done
}

@test "verify-cloudfront-cache.sh: つながらないときも、途中で止まらずに、NG と伝える" {
  FAKE_FAULT=down PHOTLAS_ACCESS_TOKEN=good-token run bash "$SCRIPT" prod "$PHOTO_URL"
  [ "$status" -ne 0 ]
  shows "NG  地図のピンを読める"
  shows "NG  知らないサイトには"
  shows "NG  エラーの応答は"
  shows "NG  ログインの入口 (google)"
  shows "NG  今いる国の応答は"
  shows "NG  投稿された写真を開ける"
  shows "NG  細工した値"
  hides "OK"
}

@test "verify-cloudfront-cache.sh: 確かめる写真がなければ、設定の間違いと見分けられるように伝える" {
  FAKE_FAULT=nophoto run bash "$SCRIPT" prod --photo-only
  [ "$status" -ne 0 ]
  shows "NG  確かめる写真がある ($DEFAULT_PHOTO_URL)"
}

@test "verify-cloudfront-cache.sh: 投稿された写真の URL を API から読み、画像が返ることを確かめる" {
  run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  shows "OK  投稿された写真を開ける (https://cdn.photlas.jp/thumbnails/1/a.webp)"
}

@test "verify-cloudfront-cache.sh: 写真の代わりにトップページが返るときも、写真を開けないと伝える" {
  FAKE_FAULT=wrongdomain run bash "$SCRIPT" prod
  [ "$status" -ne 0 ]
  shows "NG  投稿された写真を開ける"
  shows "200 text"
}

# 見たいのは、写真が1枚も出ない状態。1枚だけ欠けていても、メンテナンス画面に戻すほどではない
@test "verify-cloudfront-cache.sh: 1枚だけ開けなくても、ほかの写真を開ければ OK にする" {
  FAKE_FAULT=lostfirst run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  shows "OK  投稿された写真を開ける (https://cdn.photlas.jp/thumbnails/2/b.webp)"
}

@test "verify-cloudfront-cache.sh: まだ投稿がなければ、その確認を省略したと伝える" {
  FAKE_FAULT=noposts run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  shows "投稿された写真の確認は省略"
}

@test "verify-cloudfront-cache.sh: 通行証を画面に出さない" {
  PHOTLAS_ACCESS_TOKEN=good-token run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  hides "good-token"
}

# 途中に置くと、NG のときに後ろの確認が動かない。手順を足すときは、この確認より前に足す
@test "deploy.yml: 本番のデプロイの最後に、通行証なしで、キャッシュを確かめる" {
  local last_step
  last_step="$(awk '/^    - name: /{ step = "" } { step = step $0 "\n" } END { printf "%s", step }' "$DEPLOY_WORKFLOW")"
  grep -qF "./scripts/verify-cloudfront-cache.sh prod" <<< "$last_step" || { echo "最後の手順: $last_step"; return 1; }
  ! grep -qF "PHOTLAS_ACCESS_TOKEN" "$DEPLOY_WORKFLOW"
}

@test "cloudfront.tf: サーバーに渡す値の決まりは、細工できる値を除いたものだけを使う" {
  local env tf
  for env in prod staging; do
    tf="$REPO_ROOT/infra/terraform/envs/$env/cloudfront.tf"
    # すべてを渡す決まり (Managed-AllViewer) に戻すと、X-Forwarded-Prefix でページを書き換えられる
    ! grep -qF "Managed-AllViewer" "$tf" || { echo "$env: Managed-AllViewer を使っている"; return 1; }
    # サーバーにつなぐ設定の数と、決まりを使う数が同じ
    [ "$(grep -cE 'target_origin_id += "ALB-' "$tf")" -eq "$(grep -cE 'origin_request_policy_id += aws_cloudfront_origin_request_policy\.' "$tf")" ] \
      || { echo "$env: 決まりを使っていない設定がある"; return 1; }
    grep -qF '"X-Forwarded-Prefix"' "$REPO_ROOT/infra/terraform/envs/$env/"cloudfront*.tf || { echo "$env: 除く値がない"; return 1; }
  done
}

# cloudfront.tf に書いた、ためない API の一覧。使い方: uncached_paths_of <prod|staging>
uncached_paths_of() {
  sed -n '/uncached_api_paths = \[/,/\]/p' "$REPO_ROOT/infra/terraform/envs/$1/cloudfront.tf" | grep -o '"[^"]*"' | tr -d '"'
}

@test "cloudfront.tf: ためない API の一覧が、本番とステージングでそろっている" {
  local prod_paths staging_paths
  prod_paths="$(uncached_paths_of prod)"
  staging_paths="$(uncached_paths_of staging)"
  [ -n "$prod_paths" ]
  [ "$prod_paths" = "$staging_paths" ] || { echo "本番: $prod_paths / ステージング: $staging_paths"; return 1; }
}

@test "verify-cloudfront-cache.sh: ためない API の一覧を、どれも確かめている" {
  local path paths
  paths="$(uncached_paths_of prod)"
  [ -n "$paths" ]
  run bash "$SCRIPT" prod
  while read -r path; do
    grep -qF "https://photlas.jp${path%\*}" "$FAKE_DIR/calls" || { echo "$path の確認がない"; return 1; }
  done <<< "$paths"
}
