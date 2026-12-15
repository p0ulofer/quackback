# Prometheus para o Render (Web Service free).
# Escuta na porta definida por $PORT (o Render injeta a porta) e raspa o
# backend público do QuackSec em https://<BACKEND_HOST>/metrics.
FROM prom/prometheus:v2.55.1

COPY prometheus.yml.tpl /etc/prometheus/prometheus.yml.tpl
COPY entrypoint.sh /usr/local/bin/render-entrypoint.sh

USER root
RUN chmod 0755 /usr/local/bin/render-entrypoint.sh
USER nobody

EXPOSE 10000
ENTRYPOINT ["/usr/local/bin/render-entrypoint.sh"]
