#!/bin/sh
set -eu

PORT="${PORT:-3000}"

if [ -z "${PROMETHEUS_URL:-}" ]; then
  host="${PROMETHEUS_HOST:-127.0.0.1:9090}"
  case "$host" in
    *://*)
      PROMETHEUS_URL="$host"
      ;;
    *.*)
      PROMETHEUS_URL="https://${host}"
      ;;
    *)
      # O Blueprint do Render expõe `property: host` como hostname interno
      # curto (ex.: quacksec-prometheus); o FQDN público é <host>.onrender.com.
      PROMETHEUS_URL="https://${host}.onrender.com"
      ;;
  esac
fi

ROOT_URL="${GRAFANA_ROOT_URL:-${RENDER_EXTERNAL_URL:-http://localhost:${PORT}}}"
case "$ROOT_URL" in
  */) ;;
  *) ROOT_URL="${ROOT_URL}/" ;;
esac

export GF_SERVER_HTTP_PORT="$PORT"
export GF_SERVER_HTTP_ADDR="0.0.0.0"
export GF_SERVER_ROOT_URL="$ROOT_URL"
export GF_SECURITY_ADMIN_USER="${GRAFANA_ADMIN_USER:-admin}"
export GF_SECURITY_ADMIN_PASSWORD="${GRAFANA_ADMIN_PASSWORD:-admin}"
export GF_USERS_ALLOW_SIGN_UP="false"
export GF_AUTH_ANONYMOUS_ENABLED="false"
export GF_ANALYTICS_REPORTING_ENABLED="false"
export GF_ANALYTICS_CHECK_FOR_UPDATES="false"
export GF_PATHS_PROVISIONING="/tmp/grafana-provisioning"

mkdir -p /tmp/grafana-provisioning/datasources /tmp/grafana-provisioning/dashboards

sed "s|__PROMETHEUS_URL__|${PROMETHEUS_URL}|g" \
  /etc/grafana/render-provisioning/datasources/prometheus.yml.tpl \
  > /tmp/grafana-provisioning/datasources/prometheus.yml

cp /etc/grafana/render-provisioning/dashboards/quacksec.yml \
  /tmp/grafana-provisioning/dashboards/quacksec.yml

exec /run.sh
