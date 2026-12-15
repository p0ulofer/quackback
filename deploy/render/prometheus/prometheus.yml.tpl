global:
  scrape_interval: 15s
  evaluation_interval: 15s
  external_labels:
    stack: quacksec

scrape_configs:
  - job_name: prometheus
    static_configs:
      - targets: ["127.0.0.1:__PORT__"]

  - job_name: quackback
    scheme: https
    metrics_path: /metrics
    scrape_interval: 30s
    scrape_timeout: 25s
    static_configs:
      - targets: ["__BACKEND_HOST__:443"]
