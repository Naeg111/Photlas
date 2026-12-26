#!/bin/bash
# Spec#182: CloudFront が、API と写真の応答を正しくためているかを確かめる (読み取りだけ)
#
# 確かめること:
#   - 公開の API (地図のピン) はためられ、地図の範囲が違えば違う応答になる
#   - アプリからの呼び出しに、アプリ向けの CORS のヘッダーが付く
#   - 個人の応答はためられず、ほかの人に返らない
#   - 写真の CORS のヘッダーが、読みに来た相手に合わせて変わる
#
# 使用方法:
#   ./scripts/verify-cloudfront-cache.sh <env> [写真の URL]
#   例: ./scripts/verify-cloudfront-cache.sh prod https://cdn.photlas.jp/uploads/...
#
# 環境変数 PHOTLAS_ACCESS_TOKEN にログイン用トークンを入れると、ログイン中の応答も確かめる (curl 7.55 以降が必要)。

set -euo pipefail

case "${1:-}" in
  prod) SITE="https://photlas.jp" ;;
  test) SITE="https://test.photlas.jp" ;;
  *)
    echo "Usage: $0 <env> [photo-url]" >&2
    echo "  env: prod | test" >&2
    exit 1
    ;;
esac
PHOTO_URL="${2:-}"
ACCESS_TOKEN="${PHOTLAS_ACCESS_TOKEN:-}"
APP_ORIGINS=("capacitor://localhost" "https://localhost")
FAILED=0

# 応答のヘッダーだけを読む。つながらなければ何も出さず、check が NG にする。使い方: fetch <URL> [curl の引数...]
fetch() {
  local url="$1"
  shift
  curl -sS -o /dev/null -D - --max-time 15 "$@" "$url" | tr -d '\r' || true
}

status_of() { awk 'NR == 1 { print $2 }' <<< "$1"; }
header_of() { awk -v name="$2" -F': ' 'tolower($1) == name { print $2; exit }' <<< "$1"; }

# ためた応答なら「はい」、サーバーまで取りに行った応答なら「いいえ」
is_cached() {
  case "$(header_of "$1" x-cache)" in
    Hit*) echo "はい" ;;
    Miss*) echo "いいえ" ;;
    *) echo "不明" ;;
  esac
}

# 使い方: check <確かめること> <期待する値> <実際の値>
check() {
  if [ "$2" = "$3" ]; then
    echo "OK  $1"
  else
    echo "NG  $1 (期待: ${2:-なし} / 実際: ${3:-なし})"
    FAILED=1
  fi
}

# まだ誰も呼んでいない、地図の範囲の URL を作る。
# 違うのはクエリだけなので、ためた応答が返ったら、クエリを見分けていないと分かる
new_spots_url() {
  local south="10.$RANDOM$RANDOM"
  echo "${SITE}/api/v1/spots?north=11&south=${south}&east=150.1&west=150"
}

verify_public_api() {
  local url headers cached
  url="$(new_spots_url)"
  headers="$(fetch "$url")"
  check "地図のピンを読める" "200" "$(status_of "$headers")"
  # 同じ拠点の中でも別の機械に当たることがあるので、何度か試す
  for _ in 1 2 3 4 5; do
    cached="$(is_cached "$(fetch "$url")")"
    if [ "$cached" = "はい" ]; then break; fi
  done
  check "同じ範囲をもう一度読むと、ためた応答が返る" "はい" "$cached"
  check "範囲が違えば、ためた応答は返らない" "いいえ" "$(is_cached "$(fetch "$(new_spots_url)")")"

  local origin
  for origin in "${APP_ORIGINS[@]}"; do
    headers="$(fetch "$url" -H "Origin: ${origin}")"
    check "地図のピンを、アプリ (${origin}) から読める" "$origin" "$(header_of "$headers" access-control-allow-origin)"
  done
}

verify_personal_api() {
  local url="${SITE}/api/v1/users/me" headers
  headers="$(fetch "$url")"
  check "ログインしていなければ、個人の情報は読めない" "401" "$(status_of "$headers")"
  if [ -z "$ACCESS_TOKEN" ]; then
    echo "--  ログイン中の応答の確認は省略 (PHOTLAS_ACCESS_TOKEN がない)"
    return
  fi
  # ほかの利用者のコマンドの一覧に出ないよう、引数ではなくファイルとして渡す
  headers="$(fetch "$url" -H @<(printf 'Authorization: Bearer %s' "$ACCESS_TOKEN"))"
  check "ログインしていれば、個人の情報を読める" "200" "$(status_of "$headers")"
  headers="$(fetch "$url")"
  check "そのすぐあとでも、ログインしていない人には返らない" "401" "$(status_of "$headers")"
}

verify_photo() {
  if [ -z "$PHOTO_URL" ]; then
    echo "--  写真の配信の確認は省略 (写真の URL がない)"
    return
  fi
  local origin headers
  for origin in "$SITE" "${APP_ORIGINS[@]}"; do
    headers="$(fetch "$PHOTO_URL" -H "Origin: ${origin}")"
    check "写真を ${origin} から読める" "$origin" "$(header_of "$headers" access-control-allow-origin)"
  done
  headers="$(fetch "$PHOTO_URL" -H "Origin: https://evil.example")"
  check "知らないサイトには、写真を読む許可を出さない" "200 許可なし" \
    "$(status_of "$headers") $(header_of "$headers" access-control-allow-origin | grep . || echo "許可なし")"
}

echo "=== CloudFront のキャッシュの確認 (${SITE}) ==="
verify_public_api
verify_personal_api
verify_photo
exit "$FAILED"
