#!/bin/sh
set -eu

PORT="${PORT:-9090}"
BACKEND_HOST="${BACKEND_HOST:-quackback-6rn1.onrender.com}"

mkdir -p /tmp/prometheus/data

sed \
  -e "s|__PORT__|${PORT}|g" \
  -e "s|__BACKEND_HOST__|${BACKEND_HOST}|g" \
  /etc/prometheus/prometheus.yml.tpl > /tmp/prometheus/prometheus.yml

exec /bin/prometheus \
  --config.file=/tmp/prometheus/prometheus.yml \
  --storage.tsdb.path=/tmp/prometheus/data \
  --storage.tsdb.retention.time=24h \
  --web.listen-address="0.0.0.0:${PORT}" \
  --web.enable-lifecycle
