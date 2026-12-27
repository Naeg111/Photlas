#!/usr/bin/env bats
#
# Spec#117: scripts/maintenance-off.sh の動作を検証する。
# このスクリプトはメンテナンスモード OFF 切替で、毎リリース時に実行する。
# **OFF 時の順序: API → フロント**（フロントが復活した瞬間に API に到達できる
# 状態にするため）。
#
# Source of truth: documents/spec/SPEC-0117.md §3.3, §4.7

load helpers

SCRIPT="$REPO_ROOT/scripts/maintenance-off.sh"

@test "maintenance-off.sh: exists and is executable" {
  assert_script_executable "$SCRIPT"
}

@test "maintenance-off.sh: passes shellcheck" {
  assert_shellcheck_passes "$SCRIPT"
}

@test "maintenance-off.sh: uses bash shebang" {
  assert_matches "$SCRIPT" '^#!/bin/bash'
}

@test "maintenance-off.sh: enables strict mode (set -euo pipefail)" {
  assert_contains "$SCRIPT" 'set -euo pipefail'
}

# --- 環境引数のサポート ------------------------------------------------------

@test "maintenance-off.sh: requires environment argument" {
  setup_aws_mock
  trap teardown_aws_mock EXIT
  run bash "$SCRIPT"
  [ "$status" -ne 0 ]
}

@test "maintenance-off.sh: rejects invalid environment argument" {
  setup_aws_mock
  trap teardown_aws_mock EXIT
  run bash "$SCRIPT" staging
  [ "$status" -ne 0 ]
}

@test "maintenance-off.sh: accepts prod" {
  setup_aws_mock
  trap teardown_aws_mock EXIT
  run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
}

@test "maintenance-off.sh: accepts test" {
  setup_aws_mock
  trap teardown_aws_mock EXIT
  run bash "$SCRIPT" test
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
}

# --- ALB rule priority (API 側) ---------------------------------------------

@test "maintenance-off.sh: changes ALB rule priority via set-rule-priorities" {
  assert_contains "$SCRIPT" 'aws elbv2 set-rule-priorities'
}

@test "maintenance-off.sh: prod inactive priority is 50" {
  assert_matches "$SCRIPT" '\b50\b'
}

@test "maintenance-off.sh: test inactive priority is 51" {
  assert_matches "$SCRIPT" '\b51\b'
}

# --- CloudFront Function update / publish (フロント側) ----------------------

@test "maintenance-off.sh: updates function with passthrough.js" {
  assert_contains "$SCRIPT" 'aws cloudfront update-function'
  assert_contains "$SCRIPT" 'passthrough.js'
}

@test "maintenance-off.sh: publishes function" {
  assert_contains "$SCRIPT" 'aws cloudfront publish-function'
}

@test "maintenance-off.sh: uses --if-match for optimistic locking" {
  assert_contains "$SCRIPT" '--if-match'
}

@test "maintenance-off.sh: targets photlas-frontend-fn-{env}" {
  assert_matches "$SCRIPT" 'photlas-frontend-fn-'
}

# --- 切替順序: API → フロント ------------------------------------------------

@test "maintenance-off.sh prod: API (elbv2 set-rule-priorities) precedes front (cloudfront update-function)" {
  setup_aws_mock
  trap teardown_aws_mock EXIT
  bash "$SCRIPT" prod
  assert_aws_call_order '^elbv2 set-rule-priorities' '^cloudfront update-function'
}

@test "maintenance-off.sh test: API precedes front in staging" {
  setup_aws_mock
  trap teardown_aws_mock EXIT
  bash "$SCRIPT" test
  assert_aws_call_order '^elbv2 set-rule-priorities' '^cloudfront update-function'
}

# --- 確認ステップ ------------------------------------------------------------

@test "maintenance-off.sh: waits for CloudFront Function propagation (sleep)" {
  assert_contains "$SCRIPT" 'sleep'
}

@test "maintenance-off.sh: verifies via curl" {
  assert_contains "$SCRIPT" 'curl'
}

# --- apply の直後 (Spec#182) ------------------------------------------------

# trap ... EXIT で片付けると、失敗したときに理由が表示されないので、teardown で片付ける
teardown() {
  teardown_aws_mock
}

# apply で作られた決まりは、はじめからふだんの優先度になっている。
# 同じ優先度を設定し直すと AWS がエラーを返すかは文書にないので、返す場合でも解除できることを確かめる。
@test "maintenance-off.sh: ALB がすでにふだんの優先度なら、そのまま画面を解除する" {
  setup_aws_mock
  mv "$AWS_MOCK_DIR/aws" "$AWS_MOCK_DIR/aws-default"
  cat > "$AWS_MOCK_DIR/aws" <<'AWS_EOF'
#!/bin/bash
case "$*" in
  *"describe-rules --rule-arns"*) echo "50" ;;
  *set-rule-priorities*) echo "PriorityInUse" >&2; exit 254 ;;
  *) exec "$(dirname "$0")/aws-default" "$@" ;;
esac
AWS_EOF
  chmod +x "$AWS_MOCK_DIR/aws"

  run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  grep -q "cloudfront publish-function" "$AWS_MOCK_LOG"
}

# --- CloudFront に残っている応答を消す (Spec#182) ---------------------------

# 偽の aws の、1つの呼び出しだけを差し替える。使い方: override_aws <呼び出しに含まれる文字> <代わりに行うこと>
override_aws() {
  mv "$AWS_MOCK_DIR/aws" "$AWS_MOCK_DIR/aws-default"
  cat > "$AWS_MOCK_DIR/aws" <<AWS_EOF
#!/bin/bash
case "\$*" in
  *"$1"*) $2 ;;
  *) exec "$AWS_MOCK_DIR/aws-default" "\$@" ;;
esac
AWS_EOF
  chmod +x "$AWS_MOCK_DIR/aws"
}

# API もフロントも切り替えていない（メンテナンス画面が出たまま）ことを確かめる
assert_still_in_maintenance() {
  ! grep -E "set-rule-priorities|update-function|publish-function" "$AWS_MOCK_LOG"
}

@test "maintenance-off.sh prod: photlas.jp に残っている応答を、すべて消す" {
  setup_aws_mock
  run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  grep -q "^cloudfront list-distributions .*'photlas.jp'" "$AWS_MOCK_LOG"
  grep -qF "cloudfront create-invalidation --distribution-id TESTDISTRIBUTION --paths /* " "$AWS_MOCK_LOG"
}

@test "maintenance-off.sh test: test.photlas.jp に残っている応答を、すべて消す" {
  setup_aws_mock
  run bash "$SCRIPT" test
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  grep -q "^cloudfront list-distributions .*'test.photlas.jp'" "$AWS_MOCK_LOG"
  grep -qF "cloudfront create-invalidation --distribution-id TESTDISTRIBUTION --paths /* " "$AWS_MOCK_LOG"
}

@test "maintenance-off.sh: 消し終わるのを待ってから、API とフロントを戻す" {
  setup_aws_mock
  run bash "$SCRIPT" test
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  local wait_call='^cloudfront wait invalidation-completed --distribution-id TESTDISTRIBUTION --id TESTINVALIDATION'
  assert_aws_call_order '^cloudfront create-invalidation' "$wait_call"
  assert_aws_call_order "$wait_call" '^elbv2 set-rule-priorities'
  assert_aws_call_order "$wait_call" '^cloudfront update-function'
}

@test "maintenance-off.sh: 配信が見つからないときは、メンテナンス画面を出したまま止まる" {
  setup_aws_mock
  override_aws "list-distributions" 'echo "None"'
  run bash "$SCRIPT" prod
  [ "$status" -ne 0 ]
  [[ "$output" == *"photlas.jp の CloudFront が見つからない"* ]] || { echo "$output"; return 1; }
  assert_still_in_maintenance
}

@test "maintenance-off.sh: 消す依頼に失敗したら、メンテナンス画面を出したまま止まる" {
  setup_aws_mock
  override_aws "create-invalidation" 'echo "AccessDenied" >&2; exit 254'
  run bash "$SCRIPT" prod
  [ "$status" -ne 0 ]
  assert_still_in_maintenance
}

@test "maintenance-off.sh: 消し終わらないときは、メンテナンス画面を出したまま止まる" {
  setup_aws_mock
  override_aws "wait invalidation-completed" 'echo "Max attempts exceeded" >&2; exit 255'
  run bash "$SCRIPT" prod
  [ "$status" -ne 0 ]
  assert_still_in_maintenance
}
