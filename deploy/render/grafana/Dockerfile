# Grafana para o Render (Web Service free).
# Provisiona o datasource Prometheus (URL do serviço Prometheus do Render) e
# o dashboard "QuackSec — Visão geral".
FROM grafana/grafana:11.2.0

USER root
COPY provisioning/datasources/prometheus.yml.tpl /etc/grafana/render-provisioning/datasources/prometheus.yml.tpl
COPY provisioning/dashboards/quacksec.yml /etc/grafana/render-provisioning/dashboards/quacksec.yml
COPY dashboards/quacksec-overview.json /etc/grafana/dashboards/quacksec-overview.json
COPY entrypoint.sh /usr/local/bin/render-entrypoint.sh

RUN chmod 0755 /usr/local/bin/render-entrypoint.sh \
  && mkdir -p /var/lib/grafana \
  && chown -R grafana:root /etc/grafana /var/lib/grafana
USER grafana

EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/render-entrypoint.sh"]
