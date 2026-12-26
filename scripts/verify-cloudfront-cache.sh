#!/bin/bash
# Spec#182: CloudFront が、API と写真の応答を正しくためているかを確かめる (読み取りだけ)
#
# 確かめること:
#   - 公開の API (地図のピン) はためられ、地図の範囲が違えば違う応答になる
#   - アプリからの呼び出しに、アプリ向けの CORS のヘッダーが付く
#   - エラーの応答は、長くためられない
#   - 人によって違う応答 (個人の情報・ログインの入口・今いる国) はためられず、ほかの人に返らない
#   - 写真の CORS のヘッダーが、読みに来た相手に合わせて変わる
#
# 使用方法:
#   ./scripts/verify-cloudfront-cache.sh <env> [--photo-only] [写真の URL]
#   例: ./scripts/verify-cloudfront-cache.sh prod
#       ./scripts/verify-cloudfront-cache.sh prod --photo-only
#
# --photo-only を付けると、写真の配信だけを確かめる (API を呼べない、メンテナンス中に使う)。
# 写真の URL がなければ、本番では、隔離した写真の代わりに出す画像で確かめる。
# 環境変数 PHOTLAS_ACCESS_TOKEN にログイン用トークンを入れると、ログイン中の応答も確かめる (curl 7.55 以降が必要)。

set -euo pipefail

usage() {
  echo "Usage: $0 <env> [--photo-only] [photo-url]" >&2
  echo "  env: prod | test" >&2
  exit 1
}

case "${1:-}" in
  prod)
    SITE="https://photlas.jp"
    # 元のファイルはリポジトリになく、本番の S3 にだけある。消すと、写真の確認が NG になる
    PHOTO_URL="https://cdn.photlas.jp/assets/blocked-content.png"
    ;;
  test)
    SITE="https://test.photlas.jp"
    PHOTO_URL=""
    ;;
  *) usage ;;
esac
shift

PHOTO_ONLY=false
for arg in "$@"; do
  case "$arg" in
    --photo-only) PHOTO_ONLY=true ;;
    -*) usage ;;
    *) PHOTO_URL="$arg" ;;
  esac
done
if "$PHOTO_ONLY" && [ -z "$PHOTO_URL" ]; then
  echo "確かめる写真の URL を指定してください" >&2
  exit 1
fi

ACCESS_TOKEN="${PHOTLAS_ACCESS_TOKEN:-}"
APP_ORIGINS=("capacitor://localhost" "https://localhost")
# CloudFront は、400 の応答を、API が max-age を付けたときだけためる。そのときは、短くても 10 秒ためる
# (CloudFront の初期値。cloudfront.tf の error_caching_min_ttl は 403 用なので、関係しない)
ERROR_CACHE_SEC=10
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

# 何度か読んで、1回でもためた応答が返れば「はい」。使い方: is_cached_on_repeat <読む関数> <URL>
# 同じ拠点の中でも別の機械に当たることがあるので、1回では分からない
is_cached_on_repeat() {
  local cached
  for _ in 1 2 3 4 5; do
    cached="$(is_cached "$("$@")")"
    if [ "$cached" != "いいえ" ]; then break; fi
  done
  echo "$cached"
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
  local url headers
  url="$(new_spots_url)"
  headers="$(fetch "$url")"
  check "地図のピンを読める" "200" "$(status_of "$headers")"
  check "同じ範囲をもう一度読むと、ためた応答が返る" "はい" "$(is_cached_on_repeat fetch "$url")"
  check "範囲が違えば、ためた応答は返らない" "いいえ" "$(is_cached "$(fetch "$(new_spots_url)")")"

  local origin
  for origin in "${APP_ORIGINS[@]}"; do
    headers="$(fetch "$url" -H "Origin: ${origin}")"
    check "地図のピンを、アプリ (${origin}) から読める" "$origin" "$(header_of "$headers" access-control-allow-origin)"
  done
}

verify_error_response() {
  # 地図の範囲がないので、必ず 400 になる
  local url="${SITE}/api/v1/spots?check=$RANDOM$RANDOM" headers mark first_date is_kept="いいえ"
  headers="$(fetch "$url")"
  mark="$(header_of "$headers" cache-control | grep -o "no-store" || echo "印なし")"
  check "エラーの応答に、ためない印が付く" "400 no-store" "$(status_of "$headers") $mark"

  # エラーの応答は、x-cache では、ためたものか見分けられない。
  # 応答を作った時刻 (Date) が同じなら、前に作った応答を返している
  first_date="$(header_of "$headers" date)"
  sleep "$((ERROR_CACHE_SEC + 2))"
  for _ in 1 2 3 4 5; do
    headers="$(fetch "$url")"
    if [ "$(header_of "$headers" date)" = "$first_date" ]; then
      is_kept="はい"
      break
    fi
  done
  check "エラーの応答は、長くためられない" "400 いいえ" "$(status_of "$headers") $is_kept"
}

# ログインしていなくても、人によって違う応答
verify_per_visitor_api() {
  local provider url
  for provider in google line; do
    url="${SITE}/api/v1/auth/oauth2/authorization/${provider}"
    check "ログインの入口 (${provider}) の応答は、ためられない" "302 いいえ" \
      "$(status_of "$(fetch "$url")") $(is_cached_on_repeat fetch "$url")"
  done
  url="${SITE}/api/v1/geo/my-country"
  check "今いる国の応答は、ためられない" "200 いいえ" \
    "$(status_of "$(fetch "$url")") $(is_cached_on_repeat fetch "$url")"
}

# 自分の通行証を付けて読む。ほかの利用者のコマンドの一覧に出ないよう、引数ではなくファイルとして渡す
fetch_as_me() {
  fetch "$1" -H @<(printf 'Authorization: Bearer %s' "$ACCESS_TOKEN")
}

verify_personal_api() {
  local url="${SITE}/api/v1/users/me" headers
  headers="$(fetch "$url")"
  check "ログインしていなければ、個人の情報は読めない" "401" "$(status_of "$headers")"
  if [ -z "$ACCESS_TOKEN" ]; then
    echo "--  ログイン中の応答の確認は省略 (PHOTLAS_ACCESS_TOKEN がない)"
    return
  fi
  headers="$(fetch_as_me "$url")"
  check "ログインしていれば、個人の情報を読める" "200" "$(status_of "$headers")"
  check "ログイン中の応答は、続けて読んでも、ためられない" "いいえ" "$(is_cached_on_repeat fetch_as_me "$url")"
  headers="$(fetch "$url")"
  check "そのすぐあとでも、ログインしていない人には返らない" "401" "$(status_of "$headers")"
}

verify_photo() {
  if [ -z "$PHOTO_URL" ]; then
    echo "--  写真の配信の確認は省略 (写真の URL がない)"
    return
  fi
  local origin headers
  # 写真がないと、ほかの確認もすべて NG になる。設定の間違いと見分けられるよう、先に確かめる
  check "確かめる写真がある (${PHOTO_URL})" "200" "$(status_of "$(fetch "$PHOTO_URL")")"
  for origin in "$SITE" "${APP_ORIGINS[@]}"; do
    headers="$(fetch "$PHOTO_URL" -H "Origin: ${origin}")"
    check "写真を ${origin} から読める" "$origin" "$(header_of "$headers" access-control-allow-origin)"
  done
  headers="$(fetch "$PHOTO_URL" -H "Origin: https://evil.example")"
  check "知らないサイトには、写真を読む許可を出さない" "200 許可なし" \
    "$(status_of "$headers") $(header_of "$headers" access-control-allow-origin | grep . || echo "許可なし")"
}

echo "=== CloudFront のキャッシュの確認 (${SITE}) ==="
if ! "$PHOTO_ONLY"; then
  verify_public_api
  verify_error_response
  verify_per_visitor_api
  verify_personal_api
fi
verify_photo
exit "$FAILED"
