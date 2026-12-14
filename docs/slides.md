---
marp: true
theme: default
paginate: true
size: 16:9
header: "QuackSec — entrega final (v1.0)"
footer: "DevSecOps · Docker · CI/CD · Observabilidade"
style: |
  section {
    font-size: 26px;
  }
  section.lead {
    text-align: center;
  }
  h1 { color: #0f766e; }
  h2 { color: #115e59; }
  code { font-size: 0.82em; }
  table { font-size: 0.78em; }
  blockquote { color: #475569; border-left-color: #0f766e; }
  .small { font-size: 0.72em; color: #475569; }
---

<!-- _class: lead -->
# 🦆 QuackSec
## Segurança contínua para aplicações web e APIs

**Do commit ao HTTPS, com pipeline e observabilidade**

`p0ulofer` · `JeanLucas05` · `Aecio09`

Tag **v1.0** · Dezembro/2026

<!--
Fala (20 s): apresentar o trio e o recorte da apresentação: não é só o produto,
é como ele roda igual no desenvolvimento e na produção, e como cada commit
chega ao HTTPS com teste e monitoramento.
-->

---

## O problema

- Times entregam rápido; a segurança entra no fim.
- Achados espalhados em ferramentas diferentes.
- Sem priorização, tudo vira “crítico”.
- Correção sem validação: o mesmo problema volta.

> **QuackSec:** encontrar → priorizar → corrigir → validar.

<!--
Fala (45 s): qualquer time sobe uma app em minutos; a segurança entra depois.
O QuackSec fecha o ciclo e evita que o mesmo achado volte.
-->

---

## A solução em 30 segundos

1. **Scan** — URL autorizada, com proteção anti-SSRF.
2. **Normalização** — API, dependências e configuração.
3. **Priorização** — severidade, confiança e OWASP.
4. **Remediação** — plano de correção + re-scan.

<span class="small">API REST + workers assíncronos (BullMQ) + dashboard + planos de remediação.</span>

<!--
Fala (45 s): fluxo simples de explicar, complexo de executar. O motor é assíncrono.
-->

---

## O produto na prática

- Cadastro/login → verificação de domínio → scan.
- Vulnerabilidades com evidência, severidade e recomendação.
- Planos de remediação com dono, prazo e status.
- Re-scan para validar a correção.

**Produção:** <https://quacksec.vercel.app>  
**API:** <https://quackback-6rn1.onrender.com>

<!--
Fala (60 s): mostrar a tela real. Destacar multi-tenant + JWT e IA opcional
(com fallback heurístico se não houver chave Gemini).
-->

---

## Arquitetura

```text
Navegador (HTTPS)
      │
      ▼
  ┌─────────────┐   /        ┌──────────────┐
  │    Nginx    │──────────▶ │ Front (Next) │
  │  80 / 443   │   /api     ├──────────────┤
  │             │──────────▶ │ Back (Nest)  │
  │             │   /grafana ├──────────────┤
  └─────────────┘──────────▶ │   Grafana    │
                             └──────────────┘
                                │        │
                          ┌─────▼──┐  ┌──▼─────┐
                          │Postgres│  │ Redis  │
                          │(volume)│  │ BullMQ │
                          └────────┘  └────────┘
                             ▲
          Prometheus ────────┘ (back + nginx-exporter)
```

| Camada | Serviço | Função |
|---|---|---|
| Entrada | Nginx | única porta pública, TLS, rotas |
| Aplicação | Front / Back | UI + API/workers |
| Dados | Postgres / Redis | persistência + fila |
| Observabilidade | Prometheus / Grafana | métricas e painéis |

<!--
Fala (60 s): uma única porta pública. Nenhum serviço de aplicação expõe porta.
Em produção PaaS, Render/Vercel terminam o TLS; a lógica de rotas é a mesma.
-->

---

## Containers e Dockerfiles

| Serviço | Imagem base (fixa) | Usuário | Healthcheck |
|---|---|---|---|
| Front | `node:22.19-alpine` | `nextjs` | `GET /` |
| Back | `node:20.19-alpine` | `node` | `GET /api/health` |
| Nginx | `nginx:1.27-alpine` | `nginx` | `/healthz` |
| Postgres | `postgres:16-alpine` | `postgres` | `pg_isready` |
| Redis | `redis:7-alpine` | `redis` | `redis-cli ping` |

**Boas práticas**
- Multi-stage: build separado do runtime.
- `npm ci --omit=dev` no estágio final.
- `.dockerignore` nos dois contextos.
- Nenhuma tag `latest` no build.
- `USER` non-root + `HEALTHCHECK`.

<!--
Fala (60 s): back tem 3 estágios (tools, build, runtime); o front gera
standalone. A imagem final não leva código-fonte nem devDependencies.
-->

---

## Compose: dev vs. produção

| | Desenvolvimento | Produção |
|---|---|---|
| Imagem | `build: .` | `ghcr.io/...:sha-<commit>` |
| Código | bind mount (hot reload) | dentro da imagem |
| Portas | `127.0.0.1:3000/3001/5433` | só Nginx `80/443` |
| Banco | Postgres + seed | Postgres + volume |
| Nginx | HTTP local | `80 → 301 → 443` |
| Restart | não | `unless-stopped` |
| Segredos | `.env` local | `.env` no servidor/Secrets |

```bash
make dev    # compose.yaml + compose.monitoring.yaml + compose.dev.yaml
make prod   # compose.yaml + compose.monitoring.yaml + compose.prod.yaml
```

<!--
Fala (75 s): em dev o código é montado em volume; em prod a imagem exata do SHA.
-->

---

## Banco, volume e migrations

- PostgreSQL 16 com volume nomeado `postgres_data`.
- Init SQL cria a extensão `uuid-ossp`.
- Migrations antes do boot: `npm run db:migrate && node dist/main.js`.
- `synchronize: false` em produção — schema vem das migrations.
- Redis com `redis_data` (fila, não fonte da verdade).
- Seed idempotente: `demo@quacksec.dev` / `demo1234`.

```bash
make seed
```

<!--
Fala (45 s): derrubar o container não apaga os dados. Se a migration falhar,
o container não sobe. O redeloy da VM usa `docker compose pull && up -d`.
-->

---

## Nginx e HTTPS

```nginx
server {                       # HTTP → HTTPS
  listen 80;
  location / { return 301 https://$host$request_uri; }
}

server {                       # TLS + rotas
  listen 443 ssl;
  http2 on;
  ssl_certificate     /etc/nginx/certs/fullchain.pem;
  ssl_certificate_key /etc/nginx/certs/privkey.pem;

  location /         { proxy_pass http://front:3000; }
  location /api/     { proxy_pass http://back:3001/; }
  location /grafana/ { proxy_pass $grafana_upstream; }
}
```

**Extras:** HSTS, `server_tokens off`, `client_max_body_size`, timeouts,
`X-Forwarded-Proto`, `stub_status` interno para o exporter.

<!--
Fala (60 s): HTTPS na 443 e 301 na 80. Os serviços internos não têm `ports`.
Validado localmente: HTTP 301 → HTTPS 200 e header HSTS presente.
-->

---

## Pipeline CI/CD (GitHub Actions)

```text
PR / push ──▶ test-back + test-front
                  │
                  ▼
            build 2 imagens
                  │  (main)
                  ▼
          push GHCR :sha-<commit>
                  │
                  ▼
   integração Compose + seed + CRUD
                  │
                  ▼
        deploy Render + Vercel
                  │
                  ▼
         smoke test HTTPS
                  │
                  ▼
            release v*
```

- PR: valida, **não publica**.
- `main`: publica `sha-<commit>`, testa integração, promove `:latest`, faz deploy.
- Smoke test: health, `401` sem token, front e `HTTP → HTTPS`.
- Segredos: `GITHUB_TOKEN`, `RENDER_DEPLOY_HOOK_URL`, `VERCEL_DEPLOY_HOOK_URL`,
  `PROD_API_URL`, `PROD_FRONTEND_URL`.

<!--
Fala (75 s): o job de integração sobe o Compose real, roda seed, faz login demo,
cria e lê uma aplicação via API. Falha de verdade para o pipeline.
-->

---

## Testes

| Nível | Ferramenta | O que prova |
|---|---|---|
| Unitário | Jest | auth, usuários, domínios, anti-SSRF |
| E2E | Supertest | `/health`, `/api/health`, fluxo HTTP |
| Integração | Compose + PG/Redis | migrations, seed, login, JWT, CRUD |
| Pós-deploy | `curl` | URL pública e HTTPS |

```bash
npm test          # 26 suites / 275 testes
npm run test:e2e  # 16 testes
cd frontend && npm run lint && npm run build
```

<!--
Fala (45 s): a integração usa a imagem que vai para produção e um banco real.
Não é só “passou no mock”. Números atuais: 275 unitários + 16 E2E.
-->

---

## Deploy na nuvem

| Camada | Provedor | Configuração |
|---|---|---|
| Backend | Render | Docker, health `/health`, free |
| Frontend | Vercel | Next.js, `NEXT_PUBLIC_API_URL=/api` |
| Banco | Supabase | `DATABASE_URL` + `DIRECT_URL` |
| Fila | Redis gerenciado | `REDIS_URL` (`rediss://`) |
| E-mail | Brevo API | HTTPS :443 |

- HTTPS e renovação automáticos no PaaS.
- Na VM: Nginx + Let's Encrypt + firewall `22/80/443`.
- Rollback: redeploy da tag `sha-<commit>` anterior.

<!--
Fala (45 s): escolhemos PaaS para não administrar servidor. Custo: menos
controle. A stack Docker completa fica pronta para VM e é validada no CI.
-->

---

## Monitoramento

- **Prometheus** coleta `/metrics` do back e `stub_status` do Nginx.
- **Grafana** com dashboard provisionado em `/grafana/`.
- Quatro sinais: disponibilidade, latência p95, erros 5xx e fila.
- Métricas: `http_requests_total`, `http_request_duration_seconds`,
  RSS, event-loop lag, `nginx_http_requests_total`.
- Acesso protegido por senha vinda do `.env` (fora do Git).

```promql
histogram_quantile(0.95,
  sum(rate(http_request_duration_seconds_bucket[5m])) by (le, route))
```

<!--
Fala (60 s): monitoramento não é “ter um Grafana bonito”: é ver disponibilidade,
latência, erro e fila. O dashboard está versionado em JSON no repositório.
-->

---

## Segurança da aplicação e da entrega

- JWT + refresh token; senha com bcrypt.
- CORS por allowlist, com normalização de origem.
- Anti-SSRF: bloqueia IP privado/loopback, valida protocolo e DNS.
- Rate limit por IP no `POST /scans`.
- Sanitização de evidências (tokens/senhas mascarados).
- Segredos fora do Git; `.env.example` sem valores reais.
- Imagens pinadas, non-root e com healthcheck.
- `trust proxy` para o IP real atrás do proxy.

<!--
Fala (60 s): destacar anti-SSRF, CORS normalizado e segredos. A imagem roda
com usuário comum: comprometer o processo não é root no container.
-->

---

## Problemas reais (o slide que mais rende)

| Problema | Sintoma | Solução |
|---|---|---|
| OOM no Render Free | scan derrubava o container | `tini`, heap 256 MB, `GOMEMLIMIT`, `SIGKILL` no grupo |
| SMTP bloqueado | e-mail de verificação não saía | API HTTPS do Brevo na 443 |
| CORS intermitente | origem com barra/caixa diferente | `normalizeOrigin` com `new URL().origin` |
| CRLF em scripts | entrypoint quebrava no Alpine | `.gitattributes` com `eol=lf` |
| Volume antigo | `28P01` e init ignorado | volume limpo (`down -v`) |
| Nginx sem Grafana | `host not found in upstream` | resolver dinâmico no `proxy_pass` |

<!--
Fala (90 s, um caso por integrante): mostrar commits/trechos. O caso do volume
e o do upstream do Grafana foram descobertos e corrigidos nesta entrega.
-->

---

## Decisões e trade-offs

- **NestJS** — modularidade, DI, validação, Swagger.
- **Next.js** — SSR/SEO, app router, i18n.
- **PostgreSQL** — relacional, migrations, integridade.
- **Redis/BullMQ** — scan assíncrono, retry, cancelamento.
- **Docker/Compose** — paridade dev/prod e entrega reproduzível.
- **PaaS** — velocidade e HTTPS; menos controle.
- **Diferente:** separar API e workers, rate limit distribuído,
  OpenTelemetry/Sentry, assinatura de imagens.

<!--
Fala (60 s): o maior trade-off é API + workers no mesmo container para caber
no free. Se crescer, a primeira mudança é separar os workers.
-->

---

## Processo do trio

- **p0ulofer** — produto, front/back, segurança, infra.
- **JeanLucas05** — banco, usuários, testes, i18n.
- **Aecio09** — CI/CD, containers, deploy, observabilidade.
- Fluxo: branch → PR → revisão cruzada → merge na `main`.
- PRs merged: #1 Nginx, #2 CI, #3 ADM, #4 checklist, #5 validação do Compose.
- Tag **v1.0** no commit entregue.

<span class="small">Cinco PRs merged com revisão cruzada dos três integrantes.</span>

<!--
Fala (45 s): divisão por camada, mas pipeline único para todos. A tag v1.0
marca exatamente o que está sendo apresentado.
-->

---

## Fechamento

- **Aplicação:** <https://quacksec.vercel.app>
- **API:** <https://quackback-6rn1.onrender.com>
- **Monitoramento:** `https://<DOMAIN>/grafana/` (stack Compose)
- **Repositório:** <https://github.com/p0ulofer/quackback>
- **Tag:** `v1.0`

## Obrigado! Perguntas?

<!--
Fala (20 s): tudo está no repositório com a tag v1.0. A aplicação está no ar
em HTTPS. QR code para o repositório e para a aplicação.
-->

---

<!-- _class: lead -->
# Demo ao vivo

1. Dev com hot reload
2. Commit → pipeline
3. URL pública em HTTPS
4. Painel de monitoramento

```bash
make dev && make seed
curl -s http://localhost/api/health
curl -sk https://localhost/api/health
```

<!--
Fala (10 s): agora vamos mostrar o fluxo completo, do arquivo local à URL pública.
Plano B: se a rede falhar, usar prints/vídeo curto do pipeline verde.
-->
