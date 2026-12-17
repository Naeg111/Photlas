# ローカル開発・CI 用の PostgreSQL + PostGIS イメージ（docker-compose.yml の db サービス）
#
# postgis/postgis は Intel(amd64) 版しか公開されておらず、Apple Silicon ではエミュレーションになるため、
# Docker 公式の postgres イメージを土台に PostGIS を追加して、amd64 / arm64 の両方でネイティブに動かす。
#
# - PostgreSQL は本番（AWS RDS）と同じマイナーバージョンに合わせる（infra/terraform/envs/prod/rds.tf の engine_version）
# - PostGIS 拡張の有効化（CREATE EXTENSION postgis）は Flyway マイグレーション V44 が行うため、ここではインストールのみ
# - 本番は RDS のため、このイメージは本番では使われない
FROM postgres:17.9-bookworm

# PostGIS は本番 RDS のバージョンを確認したうえで更新するため、3.6 系に固定する。
# 通常の公式 apt リポジトリ（ベースイメージで設定済み）は、新しい系列が出ると古い系列の配布をやめてしまい、
# 固定したバージョンを入れられなくなる（3.5 系・3.6 系で発生）。そのため、過去のバージョンも残っている
# 公式の apt-archive を追加して、そこから入れる。
ENV POSTGIS_VERSION=3.6.*

# apt-archive は https でしか配布していないので、先に ca-certificates（証明書）を入れる。
RUN . /etc/os-release \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && echo "deb [ signed-by=/usr/local/share/keyrings/postgres.gpg.asc ] https://apt-archive.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg-archive main" \
      > /etc/apt/sources.list.d/pgdg-archive.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      "postgresql-${PG_MAJOR}-postgis-3=${POSTGIS_VERSION}" \
      "postgresql-${PG_MAJOR}-postgis-3-scripts=${POSTGIS_VERSION}" \
 && rm -rf /var/lib/apt/lists/*
