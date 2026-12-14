# Checklist de verificação da entrega — QuackSec v1.0

Este documento mapeia cada requisito do guia para o arquivo/comando que o comprova.
Use antes da apresentação: todos os comandos abaixo foram executados localmente em
Dezembro/2026 (Docker 29.6.1, Compose 2.40.3, Node 22.22.2).

## 1. Containers e portas

| Requisito | Onde está | Como verificar |
| :--- | :--- | :--- |
| 4+ containers | `compose.yaml` + `compose.monitoring.yaml` | `docker compose ... ps` mostra `nginx`, `front`, `back`, `postgres`, `redis`, `prometheus`, `grafana`, `nginx-exporter`. |
| Nginx como única porta pública | `compose.yaml` (só `nginx` tem `ports`) + `nginx/prod.conf` | `docker compose ... ps` mostra `80/443` apenas no `nginx`; front/back usam `expose`. |
| Front na raiz | `nginx/default.conf` (`location / → front:3000`) | `curl -L http://localhost/` → `200`. |
| API em `/api` | `nginx/default.conf` (`location /api/ → back:3001/`) | `curl http://localhost/api/health` → `{"status":"ok"}`. |
| Health do backend | `src/health.controller.ts` (`/health` e `/api/health`) | `curl` nos dois caminhos → `200`. |

## 2. Imagens e Dockerfiles

| Requisito | Onde está | Como verificar |
| :--- | :--- | :--- |
| Imagens base fixas | `Dockerfile`, `frontend/Dockerfile`, `compose*.yaml` | Nenhuma tag `latest`; `node:20.19.0`, `node:22.19.0`, `nginx:1.27`, `postgres:16`, `redis:7`, `prometheus:v2.55.1`, `grafana:11.2.0`. |
| Non-root | `USER node` (back) e `USER nextjs` (front) | `docker inspect <img> --format '{{.Config.User}}'`. |
| `HEALTHCHECK` | back, front e Nginx | `docker inspect <img> --format '{{json .Config.Healthcheck}}'`. |
| Multi-stage | back: `tools → build → dev → runtime`; front: `deps → dev → build → runner` | imagem final sem código-fonte/devDependencies. |
| `.dockerignore` | raiz e `frontend/.dockerignore` | `docker build` não envia `node_modules`, `.next`, `.git`, `.env`. |
| Tamanhos | back ~517 MB, front ~327 MB | `docker images`. |

## 3. Compose e persistência

| Requisito | Onde está | Como verificar |
| :--- | :--- | :--- |
| Compose de desenvolvimento | `compose.dev.yaml` + `Makefile` (`make dev`) | hot reload por bind mount; portas em `127.0.0.1`. |
| Compose de produção | `compose.prod.yaml` (`make prod`) | imagens do GHCR; só `80/443`; `restart: unless-stopped`. |
| Volume do Postgres | `postgres_data` em `compose.yaml` | `docker volume ls` e `docker compose down` mantém dados. |
| Init do banco | `infra/postgres/init/001-extensions.sql` | `SELECT extname FROM pg_extension WHERE extname='uuid-ossp';`. |
| Seed idempotente | `infra/postgres/seed/seed.sql` | rodar duas vezes não duplica (`NOT EXISTS`). |
| `.env` fora do Git | `.gitignore` | `git check-ignore .env`; apenas `.env.example` versionado. |

## 4. HTTPS e segurança

| Requisito | Onde está | Como verificar |
| :--- | :--- | :--- |
| HTTP → HTTPS | `nginx/prod.conf` (`return 301 https://...`) | `curl -I http://localhost/` → `301`. |
| TLS | `nginx/prod.conf` (`ssl_certificate`) + `make cert` | `curl -k https://localhost/api/health` → `200`. |
| HSTS | `nginx/prod.conf` | resposta HTTPS contém `strict-transport-security`. |
| Headers | `nginx/*.conf` e `frontend/next.config.ts` | `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`. |
| Anti-SSRF | `src/common/security/url-safety.service.ts` | testes unitários de IP privado/loopback. |
| Segredos | `.env.example` sem valores reais; Secrets no CI | `grep` por chaves reais não encontra nada. |

## 5. CI/CD

| Requisito | Onde está | Como verificar |
| :--- | :--- | :--- |
| Lint/testes/build | jobs `test-back` e `test-front` | execução verde na aba Actions. |
| Build e push GHCR | job `build` | duas imagens `ghcr.io/p0ulofer/quackback` e `.../quacksec-frontend` com tag `sha-<commit>`. |
| Integração real | job `integration` (`compose.yaml + compose.ci.yaml`) | health, seed, login demo, `POST/GET /applications`, `401` sem token. |
| Deploy | job `deploy` | hooks Render/Vercel; `:latest` promovido. |
| Pós-deploy | job `post-deploy-test` | HTTPS, health, `401` e `/api/health` no front. |
| Release | job `release` em tag `v*` | GitHub Release `v1.0`. |

## 6. Observabilidade

| Requisito | Onde está | Como verificar |
| :--- | :--- | :--- |
| Métricas do backend | `src/metrics/` (`prom-client`) | `curl http://localhost/api/metrics`. |
| Prometheus | `monitoring/prometheus/prometheus.yml` | targets `quackback`, `nginx`, `prometheus` com `up`. |
| Grafana | `monitoring/grafana/` | `/grafana/` e dashboard “QuackSec — Visão geral”. |
| Nginx | `stub_status` + `nginx-prometheus-exporter` | série `nginx_http_requests_total`. |

## 7. Documentação e processo

| Requisito | Onde está | Como verificar |
| :--- | :--- | :--- |
| README com 17 seções | `README.md` | títulos numerados de 1 a 17. |
| Roteiro | `docs/ROTEIRO-APRESENTACAO.md` | 19 slides + demo + Q&A. |
| Slides | `docs/slides.md` | abrir com Marp (`marp --preview`). |
| Tag | `v1.0` | `git tag -l` / GitHub Releases. |
| PRs com revisão cruzada | histórico do GitHub | #1 a #5 merged (Nginx, CI, ADM, checklist e validação do Compose). |

## Comandos de verificação rápida

```bash
# Stack de desenvolvimento (com seed e monitoramento)
make dev
make seed

# Saúde e produto
curl -fsS http://localhost/api/health
curl -sL -o /dev/null -w '%{http_code}\n' http://localhost/
curl -s  http://localhost/api/metrics | head

# Integração no mesmo formato do CI
docker compose -f compose.yaml -f compose.ci.yaml up -d
docker compose -f compose.yaml -f compose.ci.yaml --profile seed run --rm seed
curl -fsS http://127.0.0.1:18080/api/health

# Produção local com TLS
make cert
GRAFANA_ROOT_URL=https://localhost/grafana/ make prod
curl -sI http://localhost/ | head -1
curl -sk https://localhost/api/health
```

## Pendências que dependem de ação humana

1. Configurar `VERCEL_DEPLOY_HOOK_URL` no GitHub Actions (em 14/12/2026 o job de deploy
   registrou `Secret VERCEL_DEPLOY_HOOK_URL não configurado` e pulou o frontend).
2. Configurar `PROD_FRONTEND_URL=https://quacksec.vercel.app` no GitHub Actions (no mesmo run
   o smoke test pulou as checagens do front porque a variável estava vazia).
3. Garantir que o projeto da Vercel aponte para `p0ulofer/quackback` com **Root Directory**
   `frontend` e `API_PROXY_URL=https://quackback-6rn1.onrender.com` (ver README, seção 12).
4. `RENDER_DEPLOY_HOOK_URL` e `PROD_API_URL` já estão configurados e funcionando: o deploy do
   Render foi disparado e `https://quackback-6rn1.onrender.com/api/health` responde `200`.
