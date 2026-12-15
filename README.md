# 🦆 QuackSec — Plataforma DevSecOps (API + Frontend + Infra)

> **Entrega final — tag [`v1.0`](https://github.com/p0ulofer/quackback/releases/tag/v1.0).**
> Este repositório é o **repositório único de entrega**: contém o backend NestJS (`src/`),
> o frontend Next.js (`frontend/`), a infraestrutura Docker/Compose (`compose*.yaml`, `nginx/`,
> `monitoring/`, `infra/`) e o pipeline de CI/CD (`.github/workflows/ci-cd.yml`).

## 1. Título e Descrição

**QuackSec** é uma plataforma de **DevSecOps / DAST** para aplicações web e APIs. O usuário
cadastra uma aplicação, comprova a posse do domínio (DNS TXT ou arquivo `.well-known`) e dispara
varreduras assíncronas. O sistema enumera rotas, identifica headers/CORS/TLS inseguros, analisa
dependências e normaliza os achados em vulnerabilidades priorizadas por severidade. Cada achado
pode ser vinculado a um **plano de remediação**, com acompanhamento de status e validação por
re-scan.

O problema resolvido: transformar saídas ruidosas de scanners em um fluxo acionável de
**identificar → priorizar → corrigir → validar**, sem exigir que o time opere cada ferramenta
manualmente.

---

## 2. Equipe

| Integrante (GitHub) | Responsabilidade principal |
| :--- | :--- |
| **`p0ulofer`** | Backend core e segurança (NestJS, workers de scan, anti-SSRF, verificação de domínio, e-mail Brevo, otimizações de memória) e frontend Next.js. |
| **`JeanLucas05`** | Banco de dados e usuários (PostgreSQL/Supabase, entidades/migrations, exclusão de conta com senha, testes de `users`/DTOs, i18n). |
| **`Aecio09`** | CI/CD e entrega (GitHub Actions, build/push GHCR, testes de integração com containers reais, deploy hooks e smoke test pós-deploy). |

---

## 3. Endereços da Aplicação (HTTPS) e Monitoramento

| Serviço | Endereço público | Observações |
| :--- | :--- | :--- |
| **Frontend — produção (Vercel)** | <https://quacksec.vercel.app> | Next.js 16; a raiz redireciona para `/pt-BR`. |
| **API — produção (Render)** | <https://quackback-6rn1.onrender.com> | Plano free (cold start de até ~30 s). Health: `/health` e `/api/health`. |
| **API via proxy do front** | <https://quacksec.vercel.app/api/health> | Route handler same-origin (`frontend/src/app/api/[...path]/route.ts`) → Render. |
| **Stack completa (VM/Docker)** | `https://<DOMAIN>` | Nginx único ponto público (80/443), TLS, HSTS e HTTP→HTTPS. |
| **Grafana (stack Compose)** | `https://<DOMAIN>/grafana/` | Login `admin` / `GRAFANA_ADMIN_PASSWORD`. |
| **Grafana (Render free, opcional)** | `https://quacksec-grafana.onrender.com` | Requer aplicar o Blueprint `render.yaml` (ver `deploy/render/README.md`). |
| **Prometheus** | interno (`prometheus:9090`) | Na stack Compose; no Render opcional em `quacksec-prometheus.onrender.com`. |

> A produção atual usa PaaS gerenciado (Render + Vercel), que é aceitável no guia. A stack
> Docker com Nginx/TLS/Prometheus/Grafana está pronta para uma VM e é a mesma validada no CI.
> O monitoramento público no plano free do Render também é possível via Blueprint
> `render.yaml` (Prometheus + Grafana como dois Web Services free).

---

## 4. Arquitetura

```mermaid
flowchart TD
    Browser["Navegador do usuário"]

    subgraph Edge["Borda — única porta pública"]
        Nginx["Nginx 1.27 (80/443)\nTLS + HTTP→HTTPS + HSTS\n/ → front · /api/ → back\n/grafana/ → Grafana"]
    end

    subgraph App["Aplicação"]
        Front["Frontend Next.js 16\n(standalone, USER nextjs)"]
        Back["Backend NestJS 11\n(USER node, tini, /metrics)"]
    end

    subgraph Data["Dados e fila"]
        DB[("PostgreSQL 16\nvolume nomeado")]
        Redis[("Redis 7\nBullMQ")]
    end

    subgraph Obs["Observabilidade"]
        Prom["Prometheus v2.55.1"]
        Graf["Grafana 11.2.0\n(dashboard provisionado)"]
        Expo["nginx-prometheus-exporter 1.3.0"]
    end

    subgraph Ext["Serviços externos (HTTPS :443)"]
        Brevo["Brevo API (e-mail)"]
        Gemini["Google Gemini (opcional)"]
    end

    Browser --> Nginx
    Nginx --> Front
    Nginx --> Back
    Nginx --> Graf
    Front -->|"/api (proxy same-origin)"| Back
    Back --> DB
    Back --> Redis
    Back --> Brevo
    Back -.-> Gemini
    Prom -->|scrape /metrics| Back
    Prom -->|scrape 9113| Expo
    Expo -->|"/stub_status"| Nginx
    Graf --> Prom
```

### Função de cada serviço

| Serviço / componente | Função |
| :--- | :--- |
| **nginx** | Único ponto de entrada público. Termina TLS, redireciona HTTP→HTTPS, aplica HSTS e roteia `/`, `/api/`, `/grafana/` e `/stub_status`. |
| **front** | Interface Next.js (landing, login, verificação, dashboard de scans, vulnerabilidades, planos). Build `standalone`, roda como `nextjs` (não-root). |
| **back** | API REST NestJS + workers BullMQ no mesmo container, com `ffuf`/`httpx` pinados. Expõe `/health`, `/api/health` e `/metrics`. |
| **postgres** | Persistência relacional (TypeORM + migrations). Volume nomeado `postgres_data`; init cria `uuid-ossp`. |
| **redis** | Broker BullMQ (`scans`), cancelamento cooperativo e estado de jobs. |
| **prometheus** | Coleta séries do backend e do Nginx a cada 15 s. |
| **grafana** | Dashboard provisionado “QuackSec — Visão geral” com requisições, latência p95, 5xx, memória, event-loop lag e Nginx. |
| **nginx-prometheus-exporter** | Converte o `stub_status` do Nginx em métricas Prometheus. |

### Arquivos Compose

| Arquivo | Papel |
| :--- | :--- |
| `compose.yaml` | Base: `postgres`, `redis`, `back`, `front`, `nginx` (4+ containers). |
| `compose.dev.yaml` | Alvos `dev`, hot reload, portas locais, seed e Swagger. |
| `compose.prod.yaml` | Imagens do GHCR, portas 80/443, `nginx/prod.conf`, certificados. |
| `compose.monitoring.yaml` | `prometheus`, `grafana` e `nginx-exporter` (overlay opcional). |
| `compose.ci.yaml` | Stack efêmera em `127.0.0.1:18080` + serviço `seed` para o teste de integração. |

---

## 5. Tecnologias e Versões

### Backend (`quackback`)

| Categoria | Tecnologia | Versão |
| :--- | :--- | :--- |
| Runtime | Node.js (imagem `node:20.19.0-alpine3.21`) | `>= 20.19.0` |
| Linguagem | TypeScript | `^5.7.3` |
| Framework | NestJS | `^11.0.1` |
| ORM / migrations | TypeORM + `pg` | `^1.1.1` / `^8.23.1` |
| Fila | BullMQ + `@nestjs/bullmq` + `ioredis` | `^6.1.1` / `^11.0.5` / `^5.11.1` |
| Auth / segurança | `@nestjs/jwt`, `passport-jwt`, `bcrypt`, `tldts` | `^11.0.2`, `^4.0.1`, `^6.0.0`, `^7.4.19` |
| Validação / docs | `class-validator`, `@nestjs/swagger` | `^0.15.1` / `^11.4.6` |
| Métricas | `prom-client` | `^15.1.3` |
| IA (opcional) | `@google/genai` (`gemini-2.0-flash`) | `^2.17.1` |
| Testes / qualidade | Jest, Supertest, ESLint, Prettier | `^30.0.0`, `^7.0.0`, `^9.18.0`, `^3.4.2` |

### Frontend (`frontend/`)

| Camada | Tecnologia | Versão |
| :--- | :--- | :--- |
| Framework | Next.js (output `standalone`) | `16.3.1` |
| UI | React / Tailwind CSS / shadcn-ui | `19.2.8` / `^4` |
| i18n / gráficos | `next-intl` / `recharts` | `^4.14.2` / `^3.10.1` |
| Runtime da imagem | `node:22.19.0-alpine3.21` | Node 22 LTS |

### Imagens base e ferramentas (todas pinadas)

| Componente | Imagem / versão | Não-root |
| :--- | :--- | :--- |
| Backend runtime | `node:20.19.0-alpine3.21` | `USER node` |
| Frontend runtime | `node:22.19.0-alpine3.21` | `USER nextjs` (UID/GID 1001) |
| Proxy | `nginx:1.27-alpine` | padrão da imagem |
| Banco | `postgres:16-alpine` | padrão da imagem |
| Fila | `redis:7-alpine` | padrão da imagem |
| Monitoramento | `prom/prometheus:v2.55.1`, `grafana/grafana:11.2.0`, `nginx/nginx-prometheus-exporter:1.3.0` | padrão das imagens |
| Ferramentas de scan | `ffuf v2.2.1`, `httpx v1.10.0` | baixadas no build com SHA-256 |

---

## 6. Pré-requisitos

- **Docker Engine 24+** e **Docker Compose v2** (`docker compose`).
- **Git**.
- **Node.js >= 20.19.0 / npm 10+** (apenas para rodar lint/testes/build fora do Docker).
- **OpenSSL** (para gerar o certificado autoassinado do ambiente de produção local).
- Portas livres: `80` e `443` (prod) ou `3000`, `3001`, `5433`, `6379`, `18080` (dev/CI).

Verificação rápida:

```bash
docker --version
docker compose version
node --version
```

---

## 7. Como Rodar em Desenvolvimento (Passo a Passo)

### Passo 1 — Clonar e criar o `.env`

```bash
git clone https://github.com/p0ulofer/quackback.git
cd quackback
cp .env.example .env
```

O `.env` **nunca é versionado** (está no `.gitignore`); apenas `.env.example` fica no Git.
Para o Compose de desenvolvimento os defaults já funcionam.

### Passo 2 — Subir a stack com hot reload

```bash
make dev
# equivalente a:
# docker compose -f compose.yaml -f compose.monitoring.yaml -f compose.dev.yaml up -d --build
```

O primeiro build baixa `ffuf` e `httpx` com verificação SHA-256.

### Passo 3 — Popular dados de exemplo

```bash
make seed
```

Cria o usuário **`demo@quacksec.dev` / `demo1234`** (e-mail já verificado), uma aplicação, um
scan concluído, três vulnerabilidades e um plano de remediação.

### Passo 4 — Verificar

```bash
make health                 # GET http://localhost/api/health -> {"status":"ok"}
curl http://localhost/api/health
```

| URL | O que é |
| :--- | :--- |
| <http://localhost> | Frontend (Nginx → Next.js) |
| <http://localhost/api/health> | API via Nginx |
| <http://localhost/api> | Swagger (habilitado no dev) |
| <http://localhost/grafana/> | Grafana (admin / `GRAFANA_ADMIN_PASSWORD`) |
| `http://localhost:3001` | Backend exposto só em loopback no dev |
| `http://localhost:3000` | Frontend exposto só em loopback no dev |

### Comandos úteis

```bash
make logs     # logs da stack de dev
make ps       # status dos containers
make down     # derruba a stack de dev (mantém volumes)
make test     # testes do back + lint/build do front
```

Para limpar tudo, incluindo dados:

```bash
docker compose -f compose.yaml -f compose.monitoring.yaml -f compose.dev.yaml down -v
```

---

## 8. Variáveis de Ambiente

Template versionado: [`.env.example`](.env.example). Regra: **nenhum segredo real no Git**.

### Compose / imagens

| Variável | Função | Exemplo |
| :--- | :--- | :--- |
| `BACKEND_IMAGE` / `BACKEND_TAG` | Imagem/tag do backend no GHCR | `ghcr.io/p0ulofer/quackback` / `latest` |
| `FRONTEND_IMAGE` / `FRONTEND_TAG` | Imagem/tag do frontend no GHCR | `ghcr.io/p0ulofer/quacksec-frontend` / `latest` |
| `HTTP_PORT` / `HTTPS_PORT` | Portas públicas do Nginx | `80` / `443` |
| `FRONTEND_PORT` / `BACKEND_PORT` | Portas de dev (loopback) | `3000` / `3001` |
| `POSTGRES_PORT` | Porta do Postgres no host (dev) | `5433` |
| `DOMAIN` | CN do certificado autoassinado | `localhost` |

### Banco e fila

| Variável | Função | Exemplo |
| :--- | :--- | :--- |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Credenciais do serviço `postgres` | `quack` / `quack_dev_password` / `quacksec` |
| `DATABASE_URL` | Conexão do backend (host `postgres` no Compose) | `postgresql://quack:quack_dev_password@postgres:5432/quacksec` |
| `DIRECT_URL` | Conexão direta usada só nas migrations (opcional) | *(vazio)* |
| `DATABASE_SSL` | SSL do Postgres (`false` no Compose local) | `false` |
| `REDIS_URL` | URL completa do Redis (preferida em prod) | `rediss://...` |
| `REDIS_HOST` / `REDIS_PORT` | Alternativa sem URL | `redis` / `6379` |

### Aplicação, CORS e autenticação

| Variável | Função | Exemplo |
| :--- | :--- | :--- |
| `NODE_ENV` / `PORT` | Ambiente e porta da API | `production` / `3001` |
| `FRONTEND_URL` | Origens permitidas no CORS (vírgula) | `https://quacksec.vercel.app` |
| `CORS_ORIGIN` | Fallback de CORS se `FRONTEND_URL` vazio | `http://localhost` |
| `APP_URL` | URL pública usada em links de e-mail | `https://quacksec.vercel.app` |
| `JWT_SECRET` | Assinatura do access token — **obrigatório** | `openssl rand -hex 32` |
| `JWT_REFRESH_SECRET` | Assinatura do refresh token — **obrigatório** | `openssl rand -hex 32` |
| `JWT_ACCESS_EXPIRATION` / `JWT_REFRESH_EXPIRATION` | Validade dos tokens | `1d` / `7d` |

### Frontend / proxy same-origin

| Variável | Função | Exemplo |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | URL que o browser usa (pública) | `/api` |
| `API_PROXY_URL` | Backend interno usado pelo route handler `/api/[...path]` | `http://back:3001` |

### E-mail (Brevo via HTTPS)

| Variável | Função | Exemplo |
| :--- | :--- | :--- |
| `BREVO_API_KEY` | Chave da API Brevo — **obrigatória no boot** | `xkeysib-...` |
| `EMAIL_FROM_ADDRESS` | Remetente verificado no Brevo — **obrigatório** | `noreply@exemplo.com` |
| `EMAIL_FROM_NAME` | Nome do remetente — **obrigatório** | `QuackSec` |
| `EMAIL_VERIFICATION_HASH_SECRET` | HMAC dos códigos de 6 dígitos | `openssl rand -hex 32` |
| `EMAIL_VERIFICATION_CODE_TTL_MINUTES` | Validade do código | `10` |
| `EMAIL_VERIFICATION_MX_CHECK` | Consulta MX no cadastro | `false` em testes |

### Segurança de scan

| Variável | Função | Exemplo |
| :--- | :--- | :--- |
| `ALLOW_PRIVATE_URLS` | Libera IPs privados/loopback (SSRF) — **`false` em prod** | `false` |
| `ALLOW_UNVERIFIED_SCANS` | Bypass da posse de domínio — **`false` em prod** | `false` |
| `SCAN_RATE_LIMIT_PER_MINUTE` | Limite de scans por minuto por IP | `5` |
| `SCAN_MODE` | Intensidade das wordlists | `normal` / `lab` |
| `VERIFICATION_TTL_DAYS` / `MAX_DOMAINS_PER_USER` | Regras de verificação | `30` / `5` |
| `DEMO_TARGETS` | Alvos liberados sem verificação | `example.com` |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | IA opcional (fallback heurístico) | *(vazio)* / `gemini-2.0-flash` |
| `TOOL_NUCLEI_ENABLED` | Habilita Nuclei (desligado por padrão) | `false` |
| `TOOL_TIMEOUT_*`, `TOOL_MAX_OUTPUT_BYTES` | Timeouts e teto de saída das ferramentas | `360`, `16777216` |
| `SWAGGER_ENABLED` | Força Swagger em produção | `false` |

### Monitoramento

| Variável | Função | Exemplo |
| :--- | :--- | :--- |
| `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` | Credenciais do admin | `admin` / `troque-isto` |
| `GRAFANA_ROOT_URL` | URL pública do Grafana (subpath) | `https://exemplo.com/grafana/` |
| `GRAFANA_DOMAIN` | Domínio do Grafana | `exemplo.com` |

---

## 9. Como Rodar em Produção

### Produção gerenciada (estado atual)

- **Backend:** Render, `runtime: docker`, healthcheck `/health`, variáveis cadastradas no painel.
- **Frontend:** Vercel, build Next.js, `NEXT_PUBLIC_API_URL=/api` e `API_PROXY_URL=https://quackback-6rn1.onrender.com`.
- **Banco:** PostgreSQL gerenciado (Supabase) com `DATABASE_URL` (pooler) e `DIRECT_URL` (migrations).
- **Redis:** instância gerenciada via `REDIS_URL` (`rediss://`).
- **HTTPS:** terminado pelos proxies da Render e da Vercel (TLS gerenciado).

### Stack completa em VM (Nginx + TLS)

Em uma VM com Docker e as portas 80/443 liberadas:

```bash
git clone https://github.com/p0ulofer/quackback.git
cd quackback
cp .env.example .env
# Edite .env com DOMAIN, DATABASE_URL, JWT_SECRET, BREVO_*, GRAFANA_* etc.
# Para TLS, ajuste também:
#   DOMAIN=seu.dominio.com
#   GRAFANA_ROOT_URL=https://seu.dominio.com/grafana/
#   GRAFANA_DOMAIN=seu.dominio.com
#   FRONTEND_URL=https://seu.dominio.com
#   CORS_ORIGIN=https://seu.dominio.com
#   APP_URL=https://seu.dominio.com

# 1. Certificado (autoassinado para teste; em domínio real use Let's Encrypt)
make cert

# 2. Suba as imagens publicadas no GHCR com Nginx + TLS + monitoramento
make prod
```

O `nginx/prod.conf`:

- escuta **80** e redireciona tudo para **443** (`301`);
- usa **TLS 1.2/1.3**, envia **HSTS** (`max-age=31536000; includeSubDomains`);
- roteia `/api/` para `back:3001` (removendo o prefixo), `/grafana/` para `grafana:3000`
  e `/` para `front:3000`;
- expõe `stub_status` apenas na rede interna (porta 8080) para o exporter.

Para um domínio real, substitua `nginx/certs/fullchain.pem` e `privkey.pem` pelos arquivos do
Let's Encrypt (Certbot) e renove via cron/systemd timer.

### Build manual das imagens

```bash
docker build -t ghcr.io/p0ulofer/quackback:v1.0 .
docker build -t ghcr.io/p0ulofer/quacksec-frontend:v1.0 \
  --build-arg NEXT_PUBLIC_API_URL=/api ./frontend
```

### Segurança das imagens

- `USER node` (back) e `USER nextjs` (front): nenhum processo de aplicação roda como root.
- `HEALTHCHECK` em back, front e Nginx.
- `.dockerignore` em ambos os contextos (sem `node_modules`, `.next`, `.env`, `.git`).
- Runtime do backend com `tini` como PID 1 e `NODE_OPTIONS=--max-old-space-size=256`.
- Front standalone (sem código-fonte e sem devDependencies na imagem final).

---

## 10. Pipeline de CI/CD

Workflow: [`.github/workflows/ci-cd.yml`](.github/workflows/ci-cd.yml).

### Quando dispara

- `push` em `main`;
- `pull_request` para `main`;
- `push` de tags `v*` (release).

### Jobs

| # | Job | O que faz |
| :-: | :--- | :--- |
| 1 | `test-back` | `npm ci`, ESLint, testes unitários, E2E e build NestJS. |
| 2 | `test-front` | `npm ci`, lint e build Next.js (`NEXT_PUBLIC_API_URL=/api`). |
| 3 | `build` | Buildx das duas imagens; publica no GHCR como `sha-<commit>` apenas na `main`. |
| 4 | `integration` | Sobe `compose.yaml + compose.ci.yaml` com Postgres/Redis reais, aguarda `/api/health`, roda o seed, faz login demo, cria e lê uma aplicação via API (`POST/GET /applications`) e valida JWT (`401` sem token). |
| 5 | `deploy` | Promove `:latest` das duas imagens e dispara os hooks do Render e da Vercel. |
| 6 | `post-deploy-test` | Valida HTTPS em produção: `/api/health`, `/scans` sem token (`401`), raiz do front e `/api/health` no domínio do front; confere redirecionamento HTTP→HTTPS. |
| 7 | `release` | Em tag `v*`, cria a GitHub Release com notas automáticas. |

### Segredos (apenas nomes)

| Segredo | Uso |
| :--- | :--- |
| `GITHUB_TOKEN` | Automático; login no GHCR e permissions de packages. |
| `RENDER_DEPLOY_HOOK_URL` | Dispara o deploy do backend no Render. |
| `VERCEL_DEPLOY_HOOK_URL` | Dispara o deploy do frontend na Vercel. |
| `PROD_API_URL` | URL pública da API no smoke test (`https://quackback-6rn1.onrender.com`). |
| `PROD_FRONTEND_URL` | URL pública do front (`https://quacksec.vercel.app`). |

---

## 11. Testes

### Como executar localmente

```bash
# Backend
npm ci
npx eslint "{src,apps,libs,test}/**/*.ts"
npm test
npm run test:cov
npm run test:e2e
npm run build

# Frontend
cd frontend
npm ci
npm run lint
npm run build
```

### Cobertura principal

- **Autenticação/usuários:** cadastro, login, refresh, troca de senha, exclusão de conta,
  bloqueio de troca de e-mail verificado.
- **Verificação de e-mail/Brevo:** código de 6 dígitos, expiração, limite de tentativas,
  rate limit por IP e respostas anti-enumeração.
- **Domínios:** normalização de host, sufixos públicos/privados, DNS TXT e arquivo
  `.well-known`, redirects e timeout.
- **Anti-SSRF:** bloqueio de IPs privados/loopback, validação de protocolo e DNS pinning.
- **Scans:** criação, cancelamento, reconciliação de jobs travados e processor BullMQ.
- **Aplicações e migrations:** CRUD e migrations de verificação de e-mail.
- **E2E HTTP:** `GET /health` e `GET /api/health` retornando `200 {"status":"ok"}`.

A integração real com Postgres + Redis + seed roda no job `integration` do CI, não em mocks.

---

## 12. Deploy

### Hospedagem atual

| Camada | Provedor | Configuração |
| :--- | :--- | :--- |
| Backend | Render (`render.yaml`) | Docker, `plan: free`, `region: virginia`, health `/health`. |
| Frontend | Vercel | Next.js, `NEXT_PUBLIC_API_URL=/api`, `API_PROXY_URL` → Render. |
| Banco | Supabase (PostgreSQL) | `DATABASE_URL` (pooler) + `DIRECT_URL` (migrations). |
| Fila | Redis gerenciado | `REDIS_URL` com TLS (`rediss://`). |
| E-mail | Brevo API | HTTPS 443 (contorna bloqueio SMTP do Render free). |

### HTTPS / rede

- Render e Vercel terminam TLS e renovam certificados automaticamente.
- Na stack própria, o Nginx termina TLS, redireciona HTTP→HTTPS e envia HSTS.
- `src/main.ts` usa `trust proxy = 1` para respeitar `X-Forwarded-*`.
- CORS é normalizado (`new URL(origin).origin`) e restrito a `FRONTEND_URL`.
- O módulo de scan bloqueia IPs internos/loopback (`ALLOW_PRIVATE_URLS=false`).

### Migração do frontend para o monorepo

O código do frontend agora vive em `frontend/` neste repositório. Para que o deploy automático
continue atualizando o endereço público:

1. No painel da Vercel, abra o projeto → **Settings → Git** e selecione o repositório
   `p0ulofer/quackback`.
2. Defina **Root Directory** como `frontend`.
3. Configure as variáveis de produção:
   - `NEXT_PUBLIC_API_URL=/api`
   - `API_PROXY_URL=https://quackback-6rn1.onrender.com`
4. Gere um **Deploy Hook** e cadastre como `VERCEL_DEPLOY_HOOK_URL` no GitHub Actions.

Sem o `API_PROXY_URL`, o route handler `/api/[...path]` não sabe para qual backend encaminhar.
Alternativamente, mantenha o deploy da Vercel apontando para a tag/imagem do GHCR ou use a stack
Nginx da VM, que já roteia `/api/` diretamente para o backend.

### Checklist de deploy na VM

1. Liberar 80/443 no firewall/security group.
2. Apontar o DNS do domínio para o IP da VM.
3. Emitir o certificado (Certbot) e copiar para `nginx/certs/`.
4. Preencher `.env` com segredos fortes (`openssl rand -hex 32`).
5. `make prod` e validar `https://<DOMAIN>/api/health`.
6. Confirmar `http://<DOMAIN>` → `301 https://...`.

---

## 13. Monitoramento

### O que é coletado

| Métrica | Origem | Uso |
| :--- | :--- | :--- |
| `http_requests_total{method,route,status}` | `prom-client` no backend | throughput e taxa de erro por rota |
| `http_request_duration_seconds` | histograma no backend | latência p50/p95/p99 |
| `quackback_process_resident_memory_bytes` | métricas default do Node | consumo de memória |
| `quackback_nodejs_eventloop_lag_seconds` | métricas default do Node | saturação do event loop |
| `nginx_http_requests_total` | `nginx-prometheus-exporter` | tráfego no proxy |
| `up{job=...}` | Prometheus | disponibilidade dos alvos |

Dashboard provisionado: **`monitoring/grafana/dashboards/quacksec-overview.json`**
(“QuackSec — Visão geral”), com requisições/s, latência p95, 5xx/s, RSS, event-loop lag e
tráfego do Nginx.

### Como acessar

- **Grafana:** `https://<DOMAIN>/grafana/` (ou `http://localhost/grafana/` no dev).
- **Prometheus:** interno em `prometheus:9090`; consultas via Grafana.
- **No Render (free, opcional):** aplicar o Blueprint `render.yaml` cria
  `quacksec-prometheus` (raspa `https://quackback-6rn1.onrender.com/metrics`) e
  `quacksec-grafana` com o dashboard provisionado — passo a passo em
  [`deploy/render/README.md`](deploy/render/README.md).
- **Métricas cruas:** `https://<DOMAIN>/api/metrics` (backend) e
  `http://nginx:8080/stub_status` (interno).
- **Healthchecks:** `docker compose ps` mostra `healthy` para back/front/nginx/postgres/redis.

Exemplos de PromQL:

```promql
sum(rate(http_requests_total[1m])) by (route)
histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le, route))
sum(rate(http_requests_total{status=~"5.."}[5m]))
quackback_nodejs_eventloop_lag_seconds
```

---

## 14. Decisões Técnicas

### Por que estas escolhas

- **NestJS 11 + TypeScript:** modularização por domínio, validação declarativa, injeção de
  dependência e Swagger.
- **BullMQ + Redis:** separa o ciclo HTTP das varreduras longas, com timeout, retry e
  cancelamento cooperativo.
- **PostgreSQL + TypeORM migrations:** schema explícito e versionado; `synchronize: false` em
  produção.
- **4+ containers com Nginx único:** atende ao requisito de porta pública única, permite TLS
  próprio, roteamento same-origin e troca de front/back sem expor portas internas.
- **Imagens pinadas e slim/alpine:** builds reproduzíveis e menor superfície de ataque.
- **Non-root (`USER node` / `USER nextjs`):** reduz impacto de uma eventual RCE no container.
- **HEALTHCHECK + `depends_on: condition: service_healthy`:** ordem de subida determinística.
- **Volume nomeado do Postgres + init SQL (`uuid-ossp`):** dados persistem entre `up/down` e as
  migrations funcionam em banco vazio.
- **`.dockerignore` + `.env` fora do Git:** evita vazar segredos e inflar o contexto de build.
- **Front standalone + proxy `/api` same-origin:** elimina CORS no browser e permite Vercel ou
  Nginx sem mudar o cliente.
- **Brevo via HTTPS:** contorna o bloqueio de SMTP do Render free.
- **Prometheus/Grafana + exporter:** observabilidade sem agente proprietário, com dashboard
  versionado em JSON.
- **CI com integração real (Compose + seed + CRUD):** valida o que o usuário faz, não apenas
  testes unitários mockados.

### O que faríamos diferente

1. Separar API HTTP e workers de scan em serviços/containers distintos (hoje dividem CPU/RAM).
2. Rate limiting distribuído em Redis (os guards atuais são em memória por instância).
3. Sentry/OpenTelemetry para tracing de exceções e spans entre front, back e ferramentas.
4. Deploy automatizado na VM via Ansible/Terraform ou Kubernetes, em vez de Compose manual.
5. Assinatura de imagens (cosign) e SBOM no pipeline.

---

## 15. Problemas Encontrados (Erros Reais e Soluções)

1. **OOM e processos zumbis no Render Free (512 MB / 0.1 vCPU)**
   - **Problema:** `httpx` (Go) + `ffuf` + Node simultâneos estouravam memória e deixavam
     filhos órfãos após cancelamentos.
   - **Solução:** `tini` como PID 1, heap do Node em 256 MB, `GOMEMLIMIT=160MiB`, `GOGC=75`,
     teto de saída de 16 MB e encerramento explícito do grupo de processos (`SIGTERM` → `SIGKILL`).

2. **Bloqueio de portas SMTP no Render Free**
   - **Problema:** envio SMTP (25/465/587) bloqueado, quebrando a verificação de e-mail.
   - **Solução:** API HTTPS do Brevo na porta 443, com timeout e validação de credenciais no boot.

3. **CORS quebrando por barra final/maiúsculas na origem**
   - **Problema:** `FRONTEND_URL` com `/` ou variação de caixa não batia com o header `Origin`.
   - **Solução:** normalização com `new URL(origin).origin` antes de `enableCors`.

4. **Scripts `.sh` quebrando no Alpine por CRLF**
   - **Problema:** commits do Windows com CRLF quebravam `sh` no container.
   - **Solução:** `.gitattributes` com `eol=lf` para scripts/Dockerfile e migrations no `CMD`.

5. **Volume antigo do Postgres ignorando o init**
   - **Problema:** ao reutilizar um volume de outro projeto, o entrypoint do Postgres pula
     `docker-entrypoint-initdb.d` (“database directory appears to contain a database”) e o
     usuário/banco configurados não existem → `28P01 password authentication failed`.
   - **Solução:** usar volume limpo (`docker compose ... down -v`) ou um nome de volume
     exclusivo por projeto; em CI o volume é sempre efêmero.

6. **Nginx não subia sem o Grafana**
   - **Problema:** `proxy_pass http://grafana:3000` é resolvido no boot; no CI (sem overlay de
     monitoramento) o Nginx abortava com `host not found in upstream "grafana"`.
   - **Solução:** resolver dinâmico do Docker (`resolver 127.0.0.11`) com `proxy_pass` em
     variável; o Nginx sobe sempre e `/grafana/` só responde quando o serviço existe.

7. **Raiz do front responde `307`**
   - **Problema:** o Next redireciona `/` para `/pt-BR`, quebrando checagens que esperavam `200`.
   - **Solução:** smoke tests usam `curl -L` e validam o código final `200`.

8. **Cold start do Render free**
   - **Problema:** o primeiro request após inatividade pode levar ~30 s.
   - **Solução:** o job `post-deploy-test` espera 20 s e tenta por até 30 vezes (15 s cada).

---

## 16. Custos e Limpeza

### Consumo na nuvem

- **Render free:** 512 MB RAM, CPU compartilhada, sleep por inatividade.
- **Supabase:** armazenamento do banco e tráfego na cota gratuita.
- **Redis gerenciado:** memória e comandos/s do BullMQ.
- **Brevo:** cota diária de e-mails transacionais.
- **Gemini (opcional):** tokens por requisição, limitados por `GEMINI_RATE_LIMIT_PER_MINUTE`.
- **GitHub Actions/GHCR:** minutos de runner e armazenamento de tags `sha-*`/`latest`.
- **Vercel:** hospedagem e banda do frontend no plano gratuito/Hobby.

### Como desligar/limpar

```bash
# Stack local (containers, rede e volumes)
docker compose -f compose.yaml -f compose.monitoring.yaml -f compose.dev.yaml down -v

# Stack de produção local
docker compose -f compose.yaml -f compose.monitoring.yaml -f compose.prod.yaml down
```

- **Render:** painel do serviço → *Suspend* ou *Delete*.
- **Supabase/Redis/Vercel:** pausar ou excluir o projeto no painel.
- **GHCR:** *Packages* → remover tags antigas.
- **VM:** `docker system prune -af --volumes` e revogar o IP no firewall.

---

## 17. Contribuição de Cada Integrante

- **`p0ulofer`**
  - Arquitetura e implementação do backend e do frontend.
  - Módulos de scan, integração `ffuf`/`httpx`, sanitização de evidências, Gemini com fallback.
  - Anti-SSRF, verificação de domínio, e-mail Brevo, cancelamento, CORS e otimizações de memória.
  - Nesta entrega: monorepo, Dockerfiles non-root com healthcheck, Compose dev/prod/monitoramento,
    Nginx TLS, métricas Prometheus/Grafana, seed e documentação/roteiro.

- **`JeanLucas05`**
  - Migração/configuração do PostgreSQL/Supabase, entidades e migrations.
  - Exclusão de conta com validação de senha (back + front) e i18n `pt-BR`.
  - Testes de `users`, DTOs e correções de nulabilidade em `remediation-plans`.

- **`Aecio09`**
  - Pipeline de CI/CD: lint, testes unitários/E2E, build e push no GHCR.
  - Testes de integração com Postgres/Redis reais, promoção `:latest`, deploy hooks e smoke test.

### Histórico de PRs

| PR | Título | Estado |
| :--: | :--- | :--- |
| [#1](https://github.com/p0ulofer/quackback/pull/1) | Configuração do Nginx | merged |
| [#2](https://github.com/p0ulofer/quackback/pull/2) | Pipeline de CI | merged |
| [#3](https://github.com/p0ulofer/quackback/pull/3) | Documento de arquitetura (`ADM.md`) | merged |
| [#4](https://github.com/p0ulofer/quackback/pull/4) | Checklist de verificação da entrega | merged |
| [#5](https://github.com/p0ulofer/quackback/pull/5) | Validação dos overlays do Compose no CI | merged |

> Consulte também [`ADM.md`](ADM.md) para o histórico detalhado de decisões e
> [`docs/ROTEIRO-APRESENTACAO.md`](docs/ROTEIRO-APRESENTACAO.md) para o roteiro da apresentação
> e [`docs/slides.md`](docs/slides.md) para a versão em slides (Marp).

---

## Apêndice — Checklist do guia de entrega

- [x] 4+ containers: `nginx`, `front`, `back`, `postgres` (+ `redis`, `prometheus`, `grafana`).
- [x] Nginx como único ponto público (80/443) com proxy para front/API.
- [x] Backend com `/api/health` e `/health`.
- [x] Postgres com volume nomeado + init (`uuid-ossp`) + seed idempotente.
- [x] Imagens base pinadas (node/nginx/postgres/redis/prometheus/grafana/exporter).
- [x] `USER` non-root no backend e no frontend.
- [x] `.dockerignore` nos dois contextos.
- [x] `HEALTHCHECK` em back, front e Nginx.
- [x] Compose de desenvolvimento e de produção separados.
- [x] `.env` fora do Git + `.env.example` versionado.
- [x] CI com testes, lint, build, push GHCR, integração com seed/CRUD, deploy e pós-deploy.
- [x] HTTPS + HTTP→HTTPS + HSTS na stack própria.
- [x] Prometheus + Grafana + dashboard provisionado + exporter do Nginx.
- [x] README raiz com as 17 seções.
- [x] Tag `v1.0`.
