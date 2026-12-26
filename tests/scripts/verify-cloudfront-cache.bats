#!/usr/bin/env bats
#
# Spec#182: scripts/verify-cloudfront-cache.sh の動作を検証する。
# ネットワークには出ず、CloudFront の代わりをする偽の curl を使う。

load helpers

SCRIPT="$REPO_ROOT/scripts/verify-cloudfront-cache.sh"
PHOTO_URL="https://cdn.photlas.jp/uploads/1/a.webp"

# FAKE_FAULT で、設定の間違いを再現する
#   shared:   クエリを見分けず、同じ応答を返す（直す前の設定）
#   nocache:  公開の API もためない
#   leak:     ログイン中の応答をためて、ほかの人に返す
#   dropauth: Authorization を API に届けない
#   photo:    写真の印を、最初に読んだ相手のまま返す
#   down:     1回もつながらない
#   evildown: 知らないサイトとして読むときだけ、つながらない
setup() {
  FAKE_DIR="$(mktemp -d)"
  export FAKE_DIR FAKE_FAULT=""
  cat > "$FAKE_DIR/curl" <<'FAKE_CURL'
#!/bin/bash
origin="" auth="" url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -H) header="$2"
        [ "${header:0:1}" = "@" ] && header="$(cat "${header:1}")"
        case "$header" in
          Origin:*) origin="${header#Origin: }" ;;
          Authorization:*) auth="${header#Authorization: }" ;;
        esac
        shift 2 ;;
    -o|-D|--max-time) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
echo "$url" >> "$FAKE_DIR/calls"
[ "$FAKE_FAULT" = down ] && exit 7
[ "$FAKE_FAULT" = evildown ] && [ "$origin" = "https://evil.example" ] && exit 7

respond() { printf 'HTTP/2 %s\r\n' "$1"; shift; printf '%s\r\n' "$@"; }
cors=""; [ -n "$origin" ] && [ "$origin" != "https://evil.example" ] && cors="access-control-allow-origin: $origin"
case "$url" in
  */api/v1/spots*)
    key="$url|$origin"; [ "$FAKE_FAULT" = shared ] && key="spots"
    hit="Miss from cloudfront"; grep -qxF "$key" "$FAKE_DIR/seen" 2>/dev/null && [ "$FAKE_FAULT" != nocache ] && hit="Hit from cloudfront"
    echo "$key" >> "$FAKE_DIR/seen"
    respond 200 "cache-control: public, max-age=60" "x-cache: $hit" "$cors" ;;
  */api/v1/users/me)
    code=401; [ "$auth" = "Bearer good-token" ] && [ "$FAKE_FAULT" != dropauth ] && code=200
    if [ "$FAKE_FAULT" = leak ] && [ -f "$FAKE_DIR/leaked" ]; then code=200; fi
    [ "$code" = 200 ] && touch "$FAKE_DIR/leaked"
    respond "$code" "cache-control: no-cache, no-store" "x-cache: Miss from cloudfront" ;;
  *)
    [ "$FAKE_FAULT" = photo ] && cors="access-control-allow-origin: https://photlas.jp"
    respond 200 "x-cache: Hit from cloudfront" "vary: Origin" "$cors" ;;
esac
FAKE_CURL
  chmod +x "$FAKE_DIR/curl"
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

@test "verify-cloudfront-cache.sh: 正しい設定なら、すべて OK で終わる" {
  PHOTLAS_ACCESS_TOKEN=good-token run bash "$SCRIPT" prod "$PHOTO_URL"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  hides "NG"
  hides "省略"
}

@test "verify-cloudfront-cache.sh: 通行証と写真の URL がなければ、その確認を省略したと伝える" {
  run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [ "$(grep -c '省略' <<< "$output")" -eq 2 ]
}

@test "verify-cloudfront-cache.sh: test では、ステージングだけを呼ぶ" {
  run bash "$SCRIPT" test
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [ "$(grep -c '^https://test.photlas.jp/' "$FAKE_DIR/calls")" -eq "$(wc -l < "$FAKE_DIR/calls")" ]
}

@test "verify-cloudfront-cache.sh: 設定の間違いを見つける" {
  for fault in shared nocache leak dropauth photo evildown; do
    rm -f "$FAKE_DIR/seen" "$FAKE_DIR/leaked"
    FAKE_FAULT="$fault" PHOTLAS_ACCESS_TOKEN=good-token run bash "$SCRIPT" prod "$PHOTO_URL"
    [ "$status" -ne 0 ] && shows "NG" || { echo "$fault を見逃した: $output"; return 1; }
  done
}

@test "verify-cloudfront-cache.sh: つながらないときも、途中で止まらずに、NG と伝える" {
  FAKE_FAULT=down PHOTLAS_ACCESS_TOKEN=good-token run bash "$SCRIPT" prod "$PHOTO_URL"
  [ "$status" -ne 0 ]
  shows "NG  地図のピンを読める"
  shows "NG  知らないサイトには"
  hides "OK"
}

@test "verify-cloudfront-cache.sh: 通行証を画面に出さない" {
  PHOTLAS_ACCESS_TOKEN=good-token run bash "$SCRIPT" prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  hides "good-token"
}
