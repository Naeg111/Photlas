#!/usr/bin/env bats
#
# Spec#182: deploy.yml が本番・ステージングのサーバーで動かす処理を検証する。
# deploy.yml に書いた処理をそのまま取り出し、偽のコマンドで動かす（サーバーにはつながない）。

load helpers

DEPLOY_YML="$REPO_ROOT/.github/workflows/deploy.yml"

setup() {
  SERVER="$(mktemp -d)"
  CALLS="$SERVER/calls.log"
  mkdir -p "$SERVER/bin" "$SERVER/photlas"
  : > "$CALLS"
  export SERVER CALLS

  # 引数を記録するだけの偽のコマンド
  local name
  for name in git aws dnf yum systemctl sleep; do
    fake_command "$name" 'exit 0'
  done
  # docker だけが入っていて、docker compose（docker-compose とは別の形の、同じ道具）は入っていない
  fake_command docker '[ "$1" != "compose" ]'
  fake_command uname 'echo "aarch64"'
  # 手元や CI に入っている本物は見つけず、偽のコマンドだけを探す
  fake_command which '[ -x "$SERVER/bin/$1" ]'
  # 取ってきたファイルの代わりに、偽の docker-compose を置く
  fake_command curl 'cp "$SERVER/docker-compose" "$SERVER/bin/docker-compose"'
  fake_docker_compose 0
}

teardown() {
  rm -rf "$SERVER"
}

# 使い方: fake_command <名前> <行うこと>
fake_command() {
  printf '#!/bin/bash\necho "%s $*" >> "$CALLS"\n%s\n' "$1" "$2" > "$SERVER/bin/$1"
  chmod +x "$SERVER/bin/$1"
}

# アプリの起動 (up) に、はじめの何回か失敗する docker-compose。まだサーバーには入れない。使い方: fake_docker_compose <失敗する回数>
fake_docker_compose() {
  cat > "$SERVER/docker-compose" <<EOF
#!/bin/bash
echo "docker-compose \$*" >> "$CALLS"
case "\$*" in
  *" up "*) [ "\$(grep -c "^docker-compose .* up " "$CALLS")" -gt $1 ] ;;
esac
EOF
  chmod +x "$SERVER/docker-compose"
}

install_docker_compose() {
  cp "$SERVER/docker-compose" "$SERVER/bin/docker-compose"
}

# サーバーで動く処理を取り出し、置き場所だけをテスト用に変えて動かす。使い方: run_server_script <prod|staging>
run_server_script() {
  local script="$SERVER/deploy.sh"
  awk -v compose="docker-compose.$1.yml" '
    /<< .SCRIPT_END./ { reading = 1; block = ""; next }
    /^ *SCRIPT_END$/ { if (index(block, compose)) print block; reading = 0 }
    reading { sub(/^        /, ""); block = block $0 "\n" }
  ' "$DEPLOY_YML" \
    | sed -e "s|^export PATH=.*|export PATH=$SERVER/bin:/usr/bin:/bin|" \
          -e "s|/usr/local/bin/docker-compose|$SERVER/bin/docker-compose|g" \
          -e "s|/home/ec2-user/photlas|$SERVER/photlas|g" > "$script"
  grep -q "docker-compose.$1.yml up -d" "$script"
  run bash "$script"
  # 失敗したときに見るのは最後の数行だけでよい
  output="$(tail -5 <<< "$output")"
}

assert_installs_compose_for_arm() {
  run_server_script "$1"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  grep -q "^curl .*/docker-compose-linux-aarch64 " "$CALLS" || { cat "$CALLS"; return 1; }
}

assert_fails_when_app_does_not_start() {
  fake_docker_compose 3
  install_docker_compose
  run_server_script "$1"
  [ "$status" -ne 0 ] || { echo "起動に失敗したのに、成功で終わった"; return 1; }
  [ "$(grep -c "^docker-compose .* up " "$CALLS")" -eq 3 ]
}

@test "deploy.yml (prod): docker-compose がなければ、サーバーの CPU (ARM) に合うものを入れる" {
  assert_installs_compose_for_arm prod
}

@test "deploy.yml (staging): docker-compose がなければ、サーバーの CPU (ARM) に合うものを入れる" {
  assert_installs_compose_for_arm staging
}

# 処理は docker-compose を呼ぶので、docker compose があるだけでは動かない
@test "deploy.yml (prod): docker compose だけがあるサーバーにも、docker-compose を入れる" {
  fake_command docker 'exit 0'
  assert_installs_compose_for_arm prod
}

@test "deploy.yml (prod): すでに docker-compose があれば、入れ直さない" {
  install_docker_compose
  run_server_script prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [ "$(grep -c "^curl " "$CALLS")" -eq 0 ]
}

@test "deploy.yml (prod): 起動に3回失敗したら、失敗で終わる" {
  assert_fails_when_app_does_not_start prod
}

@test "deploy.yml (staging): 起動に3回失敗したら、失敗で終わる" {
  assert_fails_when_app_does_not_start staging
}

@test "deploy.yml (prod): 起動に2回失敗しても、3回目に成功すれば、成功で終わる" {
  fake_docker_compose 2
  install_docker_compose
  run_server_script prod
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
}
