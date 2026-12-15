# Monitoramento público no Render (prometheus + Grafana free)

O backend já expõe `GET /metrics` em <https://quackback-6rn1.onrender.com/metrics>
(formato Prometheus). O arquivo [`render.yaml`](../../render.yaml) na raiz do repositório
é um **Blueprint** do Render que cria dois Web Services gratuitos:

| Serviço | Imagem | Função |
| :--- | :--- | :--- |
| `quacksec-prometheus` | `prom/prometheus:v2.55.1` | raspa `https://quackback-6rn1.onrender.com/metrics` a cada 30 s |
| `quacksec-grafana` | `grafana/grafana:11.2.0` | Grafana com datasource Prometheus + dashboard “QuackSec — Visão geral” provisionados |

## Como aplicar

1. Acesse o [Render Dashboard](https://dashboard.render.com) → **New → Blueprint**.
2. Selecione o repositório `p0ulofer/quackback` (branch `main`).
3. O Render lê o `render.yaml` e mostra os dois serviços. Informe a senha do admin do
   Grafana no campo `GRAFANA_ADMIN_PASSWORD` (usuário: `admin`).
4. Clique em **Apply** e aguarde os builds (alguns minutos).

O backend que já está no Render não é recriado: o Blueprint usa o mesmo serviço
`quackback` já existente e acrescenta os dois serviços de monitoramento.

- Se o projeto já foi criado por Blueprint: abra **Blueprints → quackback → Sync**.
- Se o backend foi criado manualmente: **New → Blueprint → repositório `p0ulofer/quackback`**;
  o Render reconcilia pelo nome do serviço.

## Endereços

- Grafana: `https://quacksec-grafana.onrender.com`
- Prometheus (opcional, para inspecionar targets): `https://quacksec-prometheus.onrender.com`

## Limitações do plano free

- Os serviços dormem após 15 min sem acesso. O primeiro acesso leva ~30–60 s (o
  Prometheus precisa acordar antes de aparecerem os gráficos; abra também
  `https://quackback-6rn1.onrender.com/api/health` para acordar o backend).
- Disco efêmero: o histórico do Prometheus é perdido a cada reinício (retenção de 24 h
  enquanto ativo).
- As variáveis vêm por serviço: `BACKEND_HOST` (Prometheus) e
  `PROMETHEUS_HOST`/`GRAFANA_ADMIN_PASSWORD` (Grafana).

## Testar as imagens localmente

```bash
# na raiz do repositório quackback
docker build -t quack-render-prom:test -f deploy/render/prometheus/Dockerfile deploy/render/prometheus
docker build -t quack-render-graf:test -f deploy/render/grafana/Dockerfile deploy/render/grafana

docker network create quack-render-test
docker run -d --name test-prom --network quack-render-test --network-alias prom.local \
  -e PORT=10000 -p 19090:10000 quack-render-prom:test
docker run -d --name test-graf --network quack-render-test \
  -e PORT=13000 -e PROMETHEUS_URL=http://prom.local:10000 -e GRAFANA_ADMIN_PASSWORD=testpass \
  -p 13000:13000 quack-render-graf:test

curl http://127.0.0.1:19090/-/healthy
curl http://127.0.0.1:13000/api/health
# abra http://localhost:13000 (admin / testpass)
```

O dashboard em `deploy/render/grafana/dashboards/quacksec-overview.json` é uma cópia de
`monitoring/grafana/dashboards/quacksec-overview.json` (o contexto Docker do Render é a
própria pasta `deploy/render/grafana`).
