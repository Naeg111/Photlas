#!/usr/bin/env bats
#
# 本番を再開するときに、新しい OS とデータベースで作られることを確かめる（Spec#182）
# Terraform は動かさず、書いてある設定だけを見る。

load helpers

# 本番の設定ファイルから、コメントを除いた中身を出す。使い方: settings_of <ファイル名>
settings_of() {
  sed 's/#.*//' "$REPO_ROOT/infra/terraform/envs/prod/$1"
}

@test "ec2.tf: サーバーの OS は、AWS が公開している最新の版から選ぶ" {
  run settings_of ec2.tf
  [ "$status" -eq 0 ]
  echo "$output" | grep -qF '"/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"'
  echo "$output" | grep -qE '^ *ami += data\.aws_ssm_parameter\.'
}

@test "ec2.tf: OS の版を、決まった番号で書かない" {
  run settings_of ec2.tf
  [ "$status" -eq 0 ]
  ! grep -qF '"ami-' <<< "$output" || false
}

@test "ec2.tf: 新しい版が出ても、動いているサーバーを作り直さない" {
  run settings_of ec2.tf
  [ "$status" -eq 0 ]
  echo "$output" | grep -qE 'ignore_changes += \[([a-z0-9_]+, )*ami[],]'
}

@test "rds.tf: データベースの細かい版は書かず、自動の更新に任せる" {
  run settings_of rds.tf
  [ "$status" -eq 0 ]
  echo "$output" | grep -qE '^ *engine_version += "17"$'
  echo "$output" | grep -qE '^ *auto_minor_version_upgrade += true$'
}
