#!/bin/bash
# Spec#117: メンテナンスモード OFF 切替
#
# OFF 時の順序: 残っている応答の削除 → API → フロント
#   フロントが復活した瞬間に API に到達できる状態にするため、API を先に
#   通常運用に戻してからフロントを passthrough に戻す。
#   応答の削除に失敗したときに、どちらもメンテナンスのまま残るよう、削除を最初に行う。
#
# 使用方法:
#   ./scripts/maintenance-off.sh <env>
#   例: ./scripts/maintenance-off.sh test
#       ./scripts/maintenance-off.sh prod

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib/maintenance-common.sh disable=SC1091
. "${SCRIPT_DIR}/lib/maintenance-common.sh"

ENV="${1:-}"
case "$ENV" in
  prod)
    FUNCTION_NAME="photlas-frontend-fn-prod"
    INACTIVE_PRIORITY=50
    HOST_HEADER="api.photlas.jp"
    FRONT_HOST="photlas.jp"
    API_HOST="api.photlas.jp"
    ;;
  test)
    FUNCTION_NAME="photlas-frontend-fn-test"
    INACTIVE_PRIORITY=51
    HOST_HEADER="test-api.photlas.jp"
    FRONT_HOST="test.photlas.jp"
    API_HOST="test-api.photlas.jp"
    ;;
  *)
    echo "Usage: $0 <env>" >&2
    echo "  env: prod | test" >&2
    exit 1
    ;;
esac

PASSTHROUGH_JS="${SCRIPT_DIR}/cloudfront-function/passthrough.js"

echo "=== メンテナンスモード OFF (${ENV}) ==="
echo "Region:   ${REGION}"
echo "Function: ${FUNCTION_NAME}"
echo "Priority: ${INACTIVE_PRIORITY} (inactive)"

# --- 1. CloudFront に残っている応答を消す ---
# 設定の間違いを直したあとに、直す前の応答（ほかの人の情報など）がまた返るのを防ぐ (Spec#182)。
# メンテナンス中は CloudFront Function が先に 503 を返すので、消したあとに新しくたまることはない。
echo "=== CloudFront に残っている応答の削除 (${FRONT_HOST}) ==="
# terraform apply で作り直すと ID が変わるので、ドメイン名で探す
DISTRIBUTION_ID=$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Aliases.Items && contains(Aliases.Items, '${FRONT_HOST}')].Id | [0]" \
  --output text)
if [ -z "$DISTRIBUTION_ID" ] || [ "$DISTRIBUTION_ID" = "None" ]; then
  echo "${FRONT_HOST} の CloudFront が見つからないので、中止します（メンテナンス画面は出たままです）" >&2
  exit 1
fi
INVALIDATION_ID=$(aws cloudfront create-invalidation \
  --distribution-id "$DISTRIBUTION_ID" \
  --paths "/*" \
  --query 'Invalidation.Id' \
  --output text)
echo "消し終わるまで待ちます（最大 10 分。終わらなければ、メンテナンス画面を出したまま止まります）"
aws cloudfront wait invalidation-completed \
  --distribution-id "$DISTRIBUTION_ID" \
  --id "$INVALIDATION_ID"

# --- 2. API 側: ALB のメンテナンスルールを inactive 優先度に戻す ---
echo "=== ALB メンテナンスルール優先度を inactive=${INACTIVE_PRIORITY} に戻し (API 側) ==="
LB_ARN=$(aws elbv2 describe-load-balancers \
  --names "$ALB_NAME" \
  --query 'LoadBalancers[0].LoadBalancerArn' \
  --output text)
# shellcheck disable=SC2016 # JMESPath で `443` はバックティック必須
LISTENER_ARN=$(aws elbv2 describe-listeners \
  --load-balancer-arn "$LB_ARN" \
  --query 'Listeners[?Port==`443`].ListenerArn | [0]' \
  --output text)
RULE_ARN=$(aws elbv2 describe-rules \
  --listener-arn "$LISTENER_ARN" \
  --query "Rules[?Conditions[?Field=='host-header' && contains(Values, '${HOST_HEADER}')] && Actions[?Type=='fixed-response']].RuleArn | [0]" \
  --output text)
# terraform apply で作り直した直後は、すでにふだんの優先度になっている。同じ値を設定し直すと
# エラーになるおそれがあり（AWS の文書に記載がない）、そこで止まると画面を解除できないので、飛ばす。
CURRENT_PRIORITY=$(aws elbv2 describe-rules \
  --rule-arns "$RULE_ARN" \
  --query 'Rules[0].Priority' \
  --output text)
if [ "$CURRENT_PRIORITY" = "$INACTIVE_PRIORITY" ]; then
  echo "すでに ${INACTIVE_PRIORITY} なので、そのままにします"
else
  aws elbv2 set-rule-priorities \
    --rule-priorities "RuleArn=${RULE_ARN},Priority=${INACTIVE_PRIORITY}"
fi

# --- 3. フロント側: CloudFront Function を passthrough.js に戻す + publish ---
echo "=== CloudFront Function を passthrough に戻し (フロント側) ==="
ETAG=$(aws cloudfront describe-function --name "$FUNCTION_NAME" --query 'ETag' --output text)
aws cloudfront update-function \
  --name "$FUNCTION_NAME" \
  --function-config "Comment=passthrough,Runtime=cloudfront-js-2.0" \
  --function-code "fileb://${PASSTHROUGH_JS}" \
  --if-match "$ETAG"

ETAG=$(aws cloudfront describe-function --name "$FUNCTION_NAME" --query 'ETag' --output text)
aws cloudfront publish-function --name "$FUNCTION_NAME" --if-match "$ETAG"

# --- 4. 確認 ---
echo "=== CloudFront Function publish 伝播待機 (${PROPAGATION_WAIT_SEC} 秒) ==="
sleep "$PROPAGATION_WAIT_SEC"

echo "--- フロント (https://${FRONT_HOST}/) → 200 を期待 ---"
curl -I "https://${FRONT_HOST}/" || true
echo "--- API (https://${API_HOST}/health) → 200 を期待 ---"
curl -I "https://${API_HOST}/health" || true

echo "=== メンテナンスモード OFF 完了 (${ENV}) ==="
