#!/usr/bin/env bats
#
# Spec#182: ALB のメンテナンス用の決まり (Terraform) が、切り替え用のスクリプトと合っているかを確かめる。
# 決まりがないか、条件がずれていると、maintenance-off.sh が途中で止まり、メンテナンス画面を解除できない。

load helpers

# スクリプトに環境ごとに書かれた値。使い方: script_value <on|off> <prod|test> <変数名>
script_value() {
  awk -v env="  $2)" '$0 == env { found = 1 } found && /;;/ { exit } found' "$SCRIPTS_DIR/maintenance-$1.sh" |
    sed -n "s/^ *$3=\"\{0,1\}\([^\"]*\)\"\{0,1\}\$/\1/p"
}

# alb_rules.tf に書いた決まりの中身。使い方: alb_rule <prod|staging> <決まりの名前>
alb_rule() {
  awk -v head="resource \"aws_lb_listener_rule\" \"$2\" {" '$0 == head { found = 1 } found { print } found && /^}/ { exit }' \
    "$REPO_ROOT/infra/terraform/envs/$1/alb_rules.tf"
}

priority_of() {
  sed -n 's/^  priority *= *\([0-9]*\)$/\1/p' <<< "$1"
}

# 使い方: assert_rule_matches_scripts <prod|staging> <スクリプトでの環境名>
assert_rule_matches_scripts() {
  local rule api_priority
  rule="$(alb_rule "$1" maintenance)"
  [ -n "$rule" ] || { echo "$1 に、メンテナンス用の決まりがない"; return 1; }

  # スクリプトは、ホスト名と fixed-response で、この決まりを探す
  grep -qF "values = [\"$(script_value off "$2" HOST_HEADER)\"]" <<< "$rule" || { echo "ホスト名が違う: $rule"; return 1; }
  grep -qF 'type = "fixed-response"' <<< "$rule"
  grep -qE 'status_code *= "503"' <<< "$rule"

  [ "$(priority_of "$rule")" = "$(script_value off "$2" INACTIVE_PRIORITY)" ] || { echo "ふだんの優先度が違う: $rule"; return 1; }
  # 切り替えたあとに apply しても、メンテナンス中かどうかが変わらないようにする
  grep -qE 'ignore_changes *= \[priority\]' <<< "$rule" || { echo "apply で優先度が戻る: $rule"; return 1; }

  # 数字が小さい決まりが先に当てはまる。ふだんは API に負け、メンテナンス中は勝つ
  api_priority="$(priority_of "$(alb_rule "$1" api_subdomain)")"
  [ "$(script_value on "$2" ACTIVE_PRIORITY)" -lt "$api_priority" ]
  [ "$api_priority" -lt "$(priority_of "$rule")" ]
}

@test "alb_rules.tf: 本番のメンテナンス用の決まりが、切り替え用のスクリプトと合っている" {
  assert_rule_matches_scripts prod prod
}

@test "alb_rules.tf: ステージングのメンテナンス用の決まりが、切り替え用のスクリプトと合っている" {
  assert_rule_matches_scripts staging test
}
