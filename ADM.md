# QuackSec — Backend Core API (`quackback`)

> **Documento histórico.** Este arquivo registra o estado anterior à entrega final
> (quando ainda não havia Nginx próprio, Compose de produção nem Prometheus/Grafana).
> A fonte atual é o [`README.md`](README.md), com as 17 seções e a stack completa.
> Mantido para preservar o histórico de decisões e problemas reais.

> **Versão / Estado documentado:** baseline atual do repositório (`main` / `ci/github-actions-pipeline`, referente à **API v1.0** no Swagger; ainda não há tag Git `v1.0` publicada no repositório).  
> Este documento adapta os requisitos do guia de entrega para refletir **fielmente o estado atual** do projeto.

---

## 1. Título e Descrição

**QuackSec (`quackback`)** é o backend e motor assíncrono de análise de segurança (*DevSecOps* / *DAST* e auditoria de configuração) da plataforma **QuackSec**.  
A aplicação resolve o problema de identificar, priorizar e acompanhar vulnerabilidades em aplicações web e APIs antes e depois do deploy: a partir de uma URL verificada pelo usuário (com proteção anti-SSRF), o sistema enfileira varreduras automatizadas (enumeração de endpoints, descoberta passiva de dependências e análise de headers/CORS/TLS), normaliza e deduplica os achados, gera planos de remediação (com apoio opcional da IA Gemini) e permite validar correções via re-scan.

---

## 2. Equipe

| Integrante (GitHub) | Camada / Responsabilidade Principal |
| :--- | :--- |
| **`p0ulofer`** | Dono do **Backend Core & Segurança** (NestJS, workers de scan `api-scanner`, `dependency-analyzer`, `config-analyzer`, proteção anti-SSRF, verificação de domínios, envio de e-mail via Brevo, otimizações de memória no Render) e do **Frontend** (`quacksec` em Next.js/Vercel). |
| **`JeanLucas05`** | Dono da camada de **Banco de Dados & Usuários** (migração/integração do PostgreSQL para o Supabase, exclusão de conta com validação de senha, correções de entidades/migrations em `remediation-plans`, suíte de testes unitários de `users`/DTOs e ajustes de i18n/exclusão de conta no frontend). |
| **`Aecio09`** | Dono da camada de **CI/CD & Automação de Entrega** (pipeline completo no GitHub Actions em `.github/workflows/ci-cd.yml` com lint, testes unitários e E2E, build e publicação no GHCR, testes de integração com Postgres/Redis reais, promoção `:latest`, deploy hook no Render e smoke test pós-deploy). |

---

## 3. Endereços da Aplicação (HTTPS) e Monitoramento

| Serviço | Endereço HTTPS / Acesso | Observações |
| :--- | :--- | :--- |
| **API Backend (`quackback`)** | `https://quackback-6rn1.onrender.com` | Hospedado no Render (`region: virginia`, plano `free`). Endpoint de healthcheck: `https://quackback-6rn1.onrender.com/health`. |
| **Frontend (`quacksec`)** | `https://quacksec.com` (hospedagem Vercel) | Configurado no backend via `FRONTEND_URL` / `CORS_ORIGIN` (aceita domínios configurados e subdomínios `*.vercel.app` conforme variável de ambiente). |
| **Painel de Monitoramento** | Painel nativo do Render (sem Grafana/Prometheus dedicado) | **Adaptação ao estado atual:** o projeto não possui painel próprio de monitoramento (como Prometheus/Grafana). A observabilidade atual é feita via `GET /health`, logs/métricas do painel do Render e execuções do GitHub Actions. |

---

## 4. Arquitetura

> **Nota sobre o estado atual:** o projeto **não utiliza container Nginx próprio** nem stack dedicada de monitoramento (Prometheus/Grafana). Em produção, a terminação HTTPS/TLS e o proxy reverso são fornecidos pelas próprias plataformas gerenciadas (**Vercel Edge** no frontend e **Proxy HTTPS do Render** no backend, com `trust proxy = 1` configurado no `src/main.ts`).

```mermaid
flowchart TD
    Browser["Navegador do Usuário"]

    subgraph Edge["Camada de Proxy HTTPS (substitui Nginx dedicado)"]
        VercelProxy["Vercel Edge (HTTPS)"]
        RenderProxy["Render Proxy (HTTPS)"]
    end

    subgraph App["Camada de Aplicação"]
        Front["Frontend: quacksec (Next.js 16)"]
        Back["Backend: quackback (NestJS 11 + BullMQ + ffuf/httpx)"]
    end

    subgraph Data["Camada de Dados e Fila"]
        DB[("PostgreSQL (Supabase)")]
        Redis[("Redis 7 (BullMQ)")]
    end

    subgraph Ext["Serviços Externos (HTTPS :443)"]
        Brevo["Brevo API (E-mail)"]
        Gemini["Google Gemini API (Opcional)"]
    end

    Mon["Observabilidade: Render Logs/Metrics + /health + GitHub Actions"]

    Browser -->|HTTPS| VercelProxy
    Browser -->|HTTPS API| RenderProxy
    VercelProxy --> Front
    RenderProxy --> Back
    Back -->|TLS / Pooler| DB
    Back -->|rediss| Redis
    Back --> Brevo
    Back -.-> Gemini
    Mon -.->|Healthcheck e Logs| Back
```

### Função de cada serviço

| Serviço / Componente | Função na Arquitetura |
| :--- | :--- |
| **Proxy Gerenciado (Vercel / Render)** | Substitui um Nginx dedicado: termina TLS/HTTPS, encaminha requisições com cabeçalhos de proxy (`trust proxy = 1`) e aplica isolamento de borda. |
| **Frontend (`quacksec`)** | Interface web em Next.js 16 + React 19 (landing, autenticação, verificação de e-mail/domínios, dashboard de scans, triagem de vulnerabilidades e planos de remediação). |
| **Backend (`quackback`)** | API REST (NestJS 11) + Workers assíncronos (BullMQ) no mesmo container Docker (`node:20-alpine` com `tini`), orquestrando `ffuf`, `httpx`, analisadores em TypeScript, sanitização de evidências e proteção anti-SSRF. |
| **Banco de Dados (PostgreSQL / Supabase)** | Persistência relacional via TypeORM (`users`, `applications`, `scans`, `vulnerabilities`, `dependencies`, `remediation_plans`, `domain_verifications`, `email_verification_tokens`, `audit_logs`). |
| **Fila e Coordenação (Redis 7)** | Broker da fila `scans` no BullMQ, controle de estado e cancelamento cooperativo de varreduras em execução. |
| **Brevo API (HTTPS :443)** | Envio de códigos de 6 dígitos para verificação de e-mail via API HTTPS (contorna o bloqueio de portas SMTP no Render Free). |
| **Google Gemini API (opcional)** | Correlação de achados, classificação de severidade/OWASP e geração de planos de remediação; possui fallback heurístico local se ausente. |
| **Monitoramento atual** | Healthcheck `GET /health`, logs estruturados/métricas no painel do Render, tabela `audit_logs` no PostgreSQL e checks automáticos do GitHub Actions. |

---

## 5. Tecnologias e Versões

### Backend (`quackback`)

| Categoria | Tecnologia | Versão (conforme `package.json` / `Dockerfile` / scripts) |
| :--- | :--- | :--- |
| **Runtime** | Node.js | `>= 20.19.0` (imagem `node:20-alpine`) |
| **Linguagem** | TypeScript | `^5.7.3` |
| **Framework HTTP** | NestJS (`@nestjs/core`, `@nestjs/common`) | `^11.0.1` |
| **ORM / Migrations** | TypeORM + driver `pg` | `typeorm ^1.1.1` / `pg ^8.23.1` |
| **Fila Assíncrona** | BullMQ + `@nestjs/bullmq` + `ioredis` | `bullmq ^6.1.1` / `@nestjs/bullmq ^11.0.5` / `ioredis ^5.11.1` |
| **Autenticação & Segurança** | `@nestjs/jwt`, `passport-jwt`, `bcrypt`, `tldts` | `jwt ^11.0.2`, `passport-jwt ^4.0.1`, `bcrypt ^6.0.0`, `tldts ^7.4.19` |
| **Validação & Docs API** | `class-validator`, `class-transformer`, `@nestjs/swagger` | `0.15.1` / `0.5.1` / `^11.4.6` |
| **IA Generativa** | `@google/genai` (modelo padrão `gemini-2.0-flash`) | `^2.17.1` |
| **Testes & Qualidade** | Jest, Supertest, ESLint, Prettier | `jest ^30.0.0`, `supertest ^7.0.0`, `eslint ^9.18.0`, `prettier ^3.4.2` |

### Banco de Dados, Imagens Base e Ferramentas de Scan

| Componente | Tecnologia / Imagem Base | Versão |
| :--- | :--- | :--- |
| **Banco de Dados** | PostgreSQL | Supabase em produção; `postgres:16-alpine` no CI |
| **Fila / Cache** | Redis | `redis:7-alpine` (Docker Compose e CI) |
| **Imagem Base (Tools)** | Alpine Linux | `alpine:3.20` |
| **Imagem Base (Build & Runtime)** | Node Alpine + `tini` | `node:20-alpine` |
| **Fuzzer de Rotas** | `ffuf` (binário oficial verificado por SHA-256) | `v2.2.1` |
| **Fingerprint HTTP** | `httpx` (binário oficial verificado por SHA-256) | `v1.10.0` |
| **Nuclei (opcional/desativado)** | `nuclei` (`TOOL_NUCLEI_ENABLED=false` por padrão) | `v3.11.1` (referenciado em `tools/README.md`) |

### Frontend (`quacksec`, repositório complementar)

| Camada | Tecnologia | Versão |
| :--- | :--- | :--- |
| **Framework & UI** | Next.js / React / Tailwind CSS | `16.3.1` / `19.2.8` / `^4` |
| **i18n & Gráficos** | `next-intl` / `recharts` | `^4.14.2` / `^3.10.1` |

---

## 6. Pré-requisitos

Instale no ambiente de desenvolvimento:

- **WSL2** (obrigatório para quem desenvolve no Windows, com distribuição Ubuntu/Debian recomendada).
- **Docker** (Docker Engine no Linux/WSL2 ou Docker Desktop integrado ao WSL2).
- **Docker Compose v2** (subcomando `docker compose`).
- **Git** (para clonar o repositório).
- **Node.js `>= 20.19.0` e `npm`** (opcional para subir via Docker; necessário se quiser rodar testes unitários, lint ou migrations diretamente no host).

Verifique se tudo está disponível:

```bash
git --version
docker --version
docker compose version
```

---

## 7. Como Rodar em Desenvolvimento (Passo a Passo)

> **Importante sobre o estado atual:** após a migração do banco para o Supabase, o `docker-compose.yml` sobe apenas os serviços **`redis`** e **`backend`**. Você pode conectar a um PostgreSQL externo (Supabase) **ou** subir um PostgreSQL local no Docker usando os comandos abaixo.

### Passo 1 — Clonar o repositório

```bash
git clone https://github.com/p0ulofer/quackback.git
cd quackback
```

### Passo 2 — (Opcional) Subir um PostgreSQL local via Docker

Se você **não** for usar um projeto Supabase na nuvem, inicie um PostgreSQL 16 local exposto na porta `5432`:

```bash
docker run -d \
  --name quacksec-postgres \
  -e POSTGRES_USER=quack \
  -e POSTGRES_PASSWORD=quack_dev_password \
  -e POSTGRES_DB=quacksec \
  -p 5432:5432 \
  postgres:16-alpine
```

### Passo 3 — Criar e preencher o `.env`

```bash
cp .env.example .env
```

Edite o `.env` garantindo **no mínimo** estas variáveis (o `EmailService` valida `BREVO_API_KEY`, `EMAIL_FROM_ADDRESS` e `EMAIL_FROM_NAME` na inicialização e aborta o boot se estiverem vazios):

```env
DATABASE_URL=postgresql://quack:quack_dev_password@host.docker.internal:5432/quacksec
DATABASE_SSL=false

REDIS_HOST=redis
REDIS_PORT=6379

PORT=3001
CORS_ORIGIN=http://localhost:3000

JWT_SECRET=dev-local-jwt-secret-nao-usar-em-prod
JWT_REFRESH_SECRET=dev-local-refresh-secret-nao-usar-em-prod

BREVO_API_KEY=dev-placeholder-key
EMAIL_FROM_ADDRESS=dev@example.com
EMAIL_FROM_NAME=QuackSec Dev
EMAIL_VERIFICATION_MX_CHECK=false

ALLOW_PRIVATE_URLS=true
SCAN_MODE=normal
TOOL_NUCLEI_ENABLED=false
```

> **Dica:** para envio real de e-mails de verificação localmente, informe uma chave válida do Brevo e um remetente verificado no painel do Brevo. Se rodar fora do Docker (`npm run start:dev`), troque `host.docker.internal` por `localhost` e `REDIS_HOST=redis` por `REDIS_HOST=localhost`.

### Passo 4 — Subir a aplicação com Docker Compose

```bash
docker compose up -d --build
docker compose logs -f backend
```

*(O primeiro build baixa automaticamente `ffuf v2.2.1` e `httpx v1.10.0` com verificação de SHA-256 no estágio `tools` do `Dockerfile`.)*

### Passo 5 — O que esperar ver e onde acessar

Nos logs do container `quacksec-backend`, você deve ver:

```text
📚 Swagger docs: http://localhost:3001/api
🚀 QuackSec API running on http://0.0.0.0:3001
```

Valide que a API responde:

```bash
curl http://localhost:3001/health
```

Resposta esperada:

```json
{"status":"ok"}
```

Endpoints locais disponíveis:
- **API Base:** `http://localhost:3001`
- **Healthcheck:** `http://localhost:3001/health`
- **Swagger UI:** `http://localhost:3001/api`

---

## 8. Variáveis de Ambiente

Crie o arquivo `.env` na raiz de `quackback` a partir do template versionado:

```bash
cp .env.example .env
```

> **Regra de segurança:** nunca versione `.env` nem preencha `.env.example` com segredos reais. Os exemplos abaixo são fictícios.

| Variável | Função | Exemplo (fictício) |
| :--- | :--- | :--- |
| `DATABASE_URL` | String de conexão PostgreSQL (pooler Supabase em prod) — **obrigatória** | `postgresql://user:pass@localhost:5432/quacksec` |
| `DIRECT_URL` | Conexão direta fora do pooler, usada apenas nas migrations (opcional) | `postgresql://user:pass@db.exemplo.local:5432/postgres` |
| `DATABASE_SSL` | Define `false` para Postgres local sem TLS; padrão usa SSL (`rejectUnauthorized: false`) | `false` |
| `REDIS_URL` | URL completa do Redis (`redis://` ou `rediss://`) — preferida em produção | `rediss://default:pass@redis.exemplo.local:6379` |
| `REDIS_HOST` | Host do Redis quando `REDIS_URL` está vazio | `redis` (Compose) ou `localhost` |
| `REDIS_PORT` | Porta do Redis quando `REDIS_URL` está vazio | `6379` |
| `NODE_ENV` | Ambiente de execução (`production` desliga `synchronize` do TypeORM e Swagger padrão) | `production` |
| `PORT` | Porta HTTP da API (no Render é injetada automaticamente) | `3001` |
| `FRONTEND_URL` | Origem(ões) permitida(s) no CORS, separadas por vírgula | `https://quacksec.com` |
| `CORS_ORIGIN` | Fallback legado de CORS caso `FRONTEND_URL` esteja vazio | `http://localhost:3000` |
| `JWT_SECRET` | Segredo de assinatura do access token JWT — **obrigatório em produção** | `<openssl rand -hex 32>` |
| `JWT_REFRESH_SECRET` | Segredo de assinatura do refresh token JWT | `<openssl rand -hex 32>` |
| `JWT_ACCESS_EXPIRATION` | Tempo de expiração do access token | `1d` |
| `JWT_REFRESH_EXPIRATION` | Tempo de expiração do refresh token | `7d` |
| `BREVO_API_KEY` | Chave da API HTTPS do Brevo — **obrigatória no boot** | `xkeysib-exemplo-0000` |
| `EMAIL_FROM_ADDRESS` | E-mail remetente verificado no Brevo — **obrigatório no boot** | `noreply@exemplo.com` |
| `EMAIL_FROM_NAME` | Nome exibido no remetente — **obrigatório no boot** | `QuackSec` |
| `EMAIL_HTTP_TIMEOUT_MS` | Timeout (ms) da chamada HTTPS ao Brevo | `10000` |
| `EMAIL_VERIFICATION_HASH_SECRET` | Segredo HMAC-SHA256 dos códigos de 6 dígitos (fallback: `JWT_SECRET`) | `<openssl rand -hex 32>` |
| `EMAIL_VERIFICATION_CODE_TTL_MINUTES` | Validade do código de verificação por e-mail (minutos) | `10` |
| `EMAIL_VERIFICATION_TTL_HOURS` | Validade do link legado de verificação (horas) | `24` |
| `APP_URL` | URL pública do frontend usada nos links de e-mail (sem barra final) | `https://quacksec.com` |
| `EMAIL_VERIFICATION_MX_CHECK` | Valida registros DNS MX do e-mail no cadastro (`false` em testes offline) | `true` |
| `ALLOW_PRIVATE_URLS` | Libera scan em IPs privados/loopback (`false` em produção; proteção anti-SSRF) | `false` |
| `ALLOW_UNVERIFIED_SCANS` | Bypass temporário da verificação de posse do domínio (`false` em prod normal) | `false` |
| `SCAN_RATE_LIMIT_PER_MINUTE` | Limite de criação de scans por minuto por IP | `5` |
| `SCAN_MODE` | Intensidade das wordlists: `normal` ou `lab` | `normal` |
| `VERIFICATION_TTL_DAYS` | Dias até expirar a verificação de domínio | `30` |
| `MAX_DOMAINS_PER_USER` | Máximo de domínios cadastrados por usuário | `5` |
| `DEMO_TARGETS` | Lista (vírgula) de alvos de demonstração liberados sem verificação de posse | `example.com` |
| `GEMINI_API_KEY` | Chave da API Gemini (opcional; sem ela usa heurística local) | `<sua-chave-gemini>` |
| `GEMINI_MODEL` | Modelo Gemini utilizado (padrão no código: `gemini-2.0-flash`) | `gemini-2.0-flash` |
| `GEMINI_RATE_LIMIT_PER_MINUTE` | Limite de chamadas por minuto à API Gemini | `20` |
| `NVD_API_KEY` | Mantida por compatibilidade no `.env.example` (não lida pelo código atual) | *(vazio)* |
| `SECLISTS_DIR` / `FALLBACK_WORDLIST` / `WORDLIST_PATH` / `FFUF_WORDLIST` / `FFUF_WORDLIST_LAB` | Caminhos de wordlists (`Dockerfile` usa `/wordlist` e `/opt/wordlists/fallback.txt`) | `/wordlist` |
| `FFUF_BIN` / `HTTPX_BIN` / `NUCLEI_BIN` / `NIKTO_BIN` / `TESTSSL_BIN` | Caminhos dos binários externos (padrão busca no `PATH`) | `ffuf` |
| `TOOL_TIMEOUT_FFUF` / `HTTPX` / `NUCLEI` / `NIKTO` / `TESTSSL` | Timeouts em segundos por ferramenta | `360` / `60` / `360` / `300` / `240` |
| `TOOL_DELAY_MS` | Atraso (ms) entre execuções de ferramentas | `250` |
| `TOOL_NUCLEI_ENABLED` | Habilita worker do Nuclei (`false` por padrão) | `false` |
| `NUCLEI_CONCURRENCY` | Concorrência de templates do Nuclei | `50` |
| `TOOL_HTTPX_ENABLED` | Habilita/pula módulo `httpx` no analisador de dependências | `true` |
| `TOOL_HTTPX_GOMEMLIMIT` / `TOOL_HTTPX_GOGC` | Limites de memória e GC do processo Go `httpx` | `160MiB` / `75` |
| `TOOL_MAX_OUTPUT_BYTES` | Teto de stdout/stderr em memória por ferramenta (bytes) | `16777216` |
| `FFUF_THREADS` / `FFUF_RATE` / `HTTPX_THREADS` | Controle de paralelismo e taxa das ferramentas | `10` / `100` / `10` |
| `SWAGGER_ENABLED` | Força exibição do Swagger `/api` (`false` por padrão quando `NODE_ENV=production`) | `false` |

---

## 9. Como Rodar em Produção

### Diferenças em relação ao desenvolvimento

| Aspecto | Desenvolvimento | Produção |
| :--- | :--- | :--- |
| **Comando de inicialização** | `npm run start:dev` (NestJS `--watch` com bind mount `.:/app`) | `ENTRYPOINT ["/sbin/tini", "--"]` + `CMD ["sh", "-c", "npm run db:migrate && node dist/main.js"]` |
| **Schema do Banco (TypeORM)** | `synchronize: true` (`NODE_ENV != 'production'`) | `synchronize: false`; schema aplicado via `npm run db:migrate` antes do boot |
| **Banco & Redis** | Serviços locais (`localhost` / `host.docker.internal` + container `redis`) | Supabase PostgreSQL (TLS + pooler) e Redis gerenciado (`rediss://`) |
| **Memória & Processos** | Sem `tini` no comando dev do Compose | `tini` como PID 1 (evita processos zumbis) e `NODE_OPTIONS=--max-old-space-size=256` |
| **Segurança & Swagger** | `ALLOW_PRIVATE_URLS=true`, Swagger `/api` ligado por padrão | `ALLOW_PRIVATE_URLS=false` (SSRF ativo), `SWAGGER_ENABLED=false` por padrão, `FRONTEND_URL` restrito |

### Comando usado para build e execução em produção

```bash
# Build da imagem multi-stage de produção (tools + build + runtime enxuto)
docker build -t quackback:prod .

# Execução do container (roda migrations e inicia node dist/main.js sob tini)
docker run -d \
  --name quackback \
  --env-file .env \
  -p 3001:3001 \
  quackback:prod
```

---

## 10. Pipeline de CI/CD

O pipeline está definido em [`.github/workflows/ci-cd.yml`](file:///mnt/d/repositories/quack/quackback/.github/workflows/ci-cd.yml).

### Quando dispara

- Em todo **`push`** na branch `main`.
- Em todo **`pull_request`** direcionado à branch `main`.
- Usa `concurrency` por branch/ref, cancelando execuções anteriores em aberto em PRs/branches que não sejam `main`.

### Etapas do pipeline

1. **`test` — Testes e Lint** *(roda em PR e push na `main`)*:
   - Faz checkout, configura Node.js 20 com cache `npm` e instala dependências (`npm ci`).
   - Executa lint estrito sem autofix (`npx eslint "{src,apps,libs,test}/**/*.ts"`), testes unitários (`npm test`), testes E2E (`npm run test:e2e`) e compilação TypeScript (`npm run build`).
2. **`build` — Build e Push GHCR** *(depende de `test`; roda em PR e push na `main`)*:
   - Configura Docker Buildx e gera a tag imutável `ghcr.io/<owner>/quackback:sha-<commit>`.
   - Em PR, apenas valida o build do `Dockerfile` sem publicar; em `push` na `main`, faz login no `ghcr.io` com `GITHUB_TOKEN` e envia a imagem.
3. **`integration` — Teste de Integração** *(apenas em `push` na `main`, após `build`)*:
   - Sobe serviços reais de `postgres:16-alpine` e `redis:7-alpine` com healthchecks.
   - Baixa a imagem recém-publicada do GHCR, inicia o container (executando as migrations do TypeORM no PostgreSQL), aguarda `GET /health` retornar `"ok"`, testa consulta real no banco (`POST /auth/login` inválido retornando `401`), valida proteção JWT (`GET /scans` sem token retornando `401`) e confirma a presença dos binários `ffuf` e `httpx` no container (`which ffuf httpx`).
4. **`deploy` — Promover Imagem e Deploy (`main`)** *(apenas em `push` na `main`, após `build` e `integration`)*:
   - Promove a tag `:sha-<commit>` para `:latest` no GHCR via `docker buildx imagetools create`.
   - Dispara o Deploy Hook do Render via `POST` em `RENDER_DEPLOY_HOOK_URL`.
5. **`post-deploy-test` — Teste Pós-Deploy** *(apenas em `push` na `main`, após `deploy`)*:
   - Aguarda o Render subir o novo container (espera inicial de 20s + até 30 tentativas a cada 15s) e valida em produção `GET ${PROD_API_URL}/health` (`"ok"`) e `GET ${PROD_API_URL}/scans` sem autenticação (`401`).

---

## 11. Testes

### Como executar localmente

Requer Node.js `>= 20.19.0` e dependências instaladas:

```bash
# 1. Instalar dependências
npm ci

# 2. Lint (mesmo comando do CI)
npx eslint "{src,apps,libs,test}/**/*.ts"

# 3. Testes unitários (Jest — arquivos *.spec.ts em src/)
npm test

# 4. Testes unitários com relatório de cobertura (pasta coverage/)
npm run test:cov

# 5. Testes E2E HTTP (Supertest — test/jest-e2e.json)
npm run test:e2e
```

### O que os testes cobrem

- **Autenticação & Usuários:** `auth.service.spec.ts`, `user.service.spec.ts`, `users.controller.spec.ts`, `create-user.dto.spec.ts`, `update-user.dto.spec.ts`, `change-password.dto.spec.ts` (cadastro, login, alteração de senha, bloqueio de troca de e-mail após verificação, exclusão de conta).
- **Verificação de E-mail & Entrega Brevo:** `email.service.spec.ts`, `email-validation.service.spec.ts`, `email-verification.service.spec.ts`, `email-verified.guard.spec.ts` e E2E `test/email-verification.e2e-spec.ts` (validação de código de 6 dígitos, link legado, expiração, bloqueio após 5 tentativas, rate limit por IP, respostas genéricas anti-enumeração).
- **Verificação e Autorização de Domínios:** `domains.service.spec.ts`, `domain-authorization.service.spec.ts`, `domain-dns-verifier.service.spec.ts`, `domain-file-verifier.service.spec.ts`, `domain-host.service.spec.ts` (normalização de host, sufixos públicos/privados como `vercel.app`/`onrender.com`, verificação DNS TXT e arquivo `.well-known`).
- **Segurança & Anti-SSRF:** `target-url.service.spec.ts`, `url-safety.service.spec.ts`, `url-safety.service.dns.spec.ts` (bloqueio de IPs privados/loopback, validação de protocolo/DNS e *DNS pinning*).
- **Scans, Cancelamento & Reconciliação:** `scans.service.create.spec.ts`, `scans.service.cancel.spec.ts`, `scans.service.reconcile.spec.ts`, `scan.processor.spec.ts`, `scan-cancellation.service.spec.ts`.
- **Aplicações & Migrations:** `applications.service.spec.ts`, `1793059200000-AddEmailVerification.spec.ts`, `1793145600000-AddEmailVerificationCodes.spec.ts`.
- **Healthcheck (E2E):** `test/app.e2e-spec.ts` valida `GET /health` retornando `200` com `{"status":"ok"}`.  
  *(Nota: os testes `test:e2e` usam módulos isolados/mocks para rodar no CI sem Postgres/Redis; a integração real com Postgres + Redis ocorre no job `integration` do GitHub Actions.)*

---

## 12. Deploy

### Hospedagem e Configuração

- **Backend (`quackback`):** hospedado no **Render** via Blueprint [`render.yaml`](file:///mnt/d/repositories/quack/quackback/render.yaml), com `runtime: docker`, `plan: free`, `region: virginia`, `healthCheckPath: /health` e `autoDeployTrigger: commit`.
- **Banco de Dados:** **Supabase (PostgreSQL)** acessado via pooler IPv4 (`DATABASE_URL`) e conexão direta opcional para migrations (`DIRECT_URL`).
- **Redis:** instância Redis gerenciada externa conectada via `REDIS_URL` (`rediss://` com TLS).
- **E-mail:** **Brevo API** via HTTPS (porta 443).
- **Frontend (`quacksec`):** hospedado na **Vercel**.

### Firewall, Rede, HTTPS e Certificado

- **HTTPS e Certificados:** provisionados e renovados automaticamente pelas plataformas **Render** (`*.onrender.com`) e **Vercel** (TLS terminado no proxy de borda). O backend confia no primeiro salto de proxy via `instance.set('trust proxy', 1)` em `src/main.ts`.
- **Firewall / Restrições de Rede:** o plano gratuito do Render bloqueia conexões de saída SMTP (portas 25/465/587), por isso todo envio de e-mail trafega por HTTPS (443). No nível da aplicação, o módulo de scan bloqueia acesso a IPs internos/loopback (`ALLOW_PRIVATE_URLS=false`) e restringe o CORS às origens normalizadas em `FRONTEND_URL`.

### Segredos necessários no GitHub Actions (apenas nomes)

| Segredo | Uso no Workflow |
| :--- | :--- |
| `GITHUB_TOKEN` | Automático do GitHub Actions; autentica no `ghcr.io` para push/pull das imagens Docker |
| `RENDER_DEPLOY_HOOK_URL` | URL secreta de webhook do Render usada no job `deploy` para disparar atualização da `main` |
| `PROD_API_URL` | URL pública HTTPS da API no Render usada no job `post-deploy-test` |

*(Além dos segredos do GitHub, as credenciais de runtime marcadas com `sync: false` no `render.yaml` — como `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `BREVO_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `EMAIL_VERIFICATION_HASH_SECRET`, `FRONTEND_URL` e `GEMINI_API_KEY` — são cadastradas diretamente no painel de Environment Variables do Render.)*

---

## 13. Monitoramento

**Adaptação ao estado atual:** não há Prometheus, Grafana ou agente APM externo configurado neste repositório.

### O que é coletado atualmente

1. **Disponibilidade HTTP (`GET /health`):** retorna `200 {"status":"ok"}`; verificado continuamente pelo healthcheck do Render, pelo job `integration` e pelo job `post-deploy-test`.
2. **Logs de aplicação e workers:** emitidos pelo `Logger` do NestJS para stdout/stderr (progresso e erros dos workers, cancelamentos, entrega/falha do Brevo com mascaramento de e-mail e redação de segredos).
3. **Auditoria de segurança em banco (`AuditLog`):** tabela persistida no PostgreSQL (`src/audit-log/audit-log.entity.ts`) para rastrear ações críticas como verificação de domínios e verificação de e-mail.
4. **Reconciliação de fila (`ScanProcessor`):** detecção de jobs travados (`onJobStalled`) e reconciliação de scans órfãos na inicialização do servidor.

### Como acessar os painéis

- **Render Dashboard:** acesse o serviço `quackback` → abas **Logs** (stdout/stderr em tempo real) e **Metrics** (uso de CPU, memória e tráfego HTTP).
- **GitHub Actions:** aba **Actions** do repositório `quackback` para acompanhar os resultados dos testes de integração e smoke tests em produção.

---

## 14. Decisões Técnicas

### Por que escolhemos essas tecnologias e imagens

- **NestJS 11 + TypeScript:** entrega estrutura modular clara por domínio (`auth`, `domains`, `scans`, `vulnerabilities`, `remediation-plans`), injeção de dependência, validação declarativa com `class-validator` e documentação Swagger embutida.
- **BullMQ + Redis:** separa o ciclo rápido de requisição HTTP da execução longa de ferramentas de scan, permitindo filas assíncronas, timeouts individuais e cancelamento cooperativo.
- **PostgreSQL (Supabase) + TypeORM:** facilita modelagem relacional das entidades e controle explícito de schema por migrations (`quacksec_migrations`) em produção (`synchronize: false`).
- **Docker multi-stage com `alpine:3.20` e `node:20-alpine` + `tini`:** mantém a imagem final pequena e segura, instala apenas `dependencies` de produção (`npm ci --omit=dev`) e usa `tini` como PID 1 para evitar acúmulo de processos zumbis gerados pelos scanners em `child_process`.
- **Binários pré-compilados com SHA-256 (`ffuf`, `httpx`) e wordlist de fallback:** evita `go install` e clones pesados do SecLists durante o build Docker, garantindo builds rápidos e determinísticos.
- **Brevo via API HTTPS (porta 443):** garante entrega de e-mails mesmo sob bloqueio de portas SMTP no Render Free.
- **Gemini (`@google/genai`) com fallback heurístico:** enriquece classificações e planos de correção quando há chave configurada, sem quebrar a plataforma caso a API externa não esteja disponível.

### O que faríamos diferente

1. **Separar API HTTP e Workers de scan em serviços distintos:** hoje ambos rodam no mesmo processo/container para caber no plano gratuito, fazendo `ffuf` e `httpx` disputarem CPU/RAM com a API HTTP.
2. **Adotar rate limiting distribuído em Redis:** atualmente `ThrottleGuard` e `DomainVerifyThrottleGuard` mantêm contadores em memória por instância, o que não escala horizontalmente com múltiplas réplicas.
3. **Adicionar observabilidade dedicada e proxy/WAF na frente do backend:** integrar métricas Prometheus/OpenTelemetry, Sentry para rastreamento de exceções e um proxy reverso/WAF dedicado caso a aplicação migre para VPS/VM fora de PaaS gerenciado.
4. **Incluir `postgres` como serviço opcional (`profiles`) no `docker-compose.yml`:** eliminaria a necessidade do comando extra de `docker run` para quem sobe tudo localmente sem Supabase.

---

## 15. Problemas Encontrados (Erros Reais e Soluções)

1. **Estouro de memória (OOM) e processos zumbis no Render Free (512 MB RAM / 0.1 vCPU)**  
   - **Problema:** Durante scans reais, a execução simultânea do runtime Node.js com `httpx` (Go) e `ffuf` causava picos de memória acima do limite de 512 MB do Render Free, timeouts prematuros e processos filhos órfãos após cancelamentos.  
   - **Solução:** Adicionamos `tini` como `ENTRYPOINT` no `Dockerfile`, limitamos o heap do Node (`NODE_OPTIONS=--max-old-space-size=256`), aplicamos `GOMEMLIMIT=160MiB` e `GOGC=75` no `httpx`, truncamento de saída em 16 MB (`TOOL_MAX_OUTPUT_BYTES`), flag `TOOL_HTTPX_ENABLED` e encerramento explícito do grupo de processos (`SIGTERM` → `SIGKILL`) no `tool-runner.service.ts` (commits `859661e` e `b34e46b`).

2. **Bloqueio de portas SMTP no plano gratuito do Render**  
   - **Problema:** O envio tradicional via SMTP (portas 25, 465 e 587) era bloqueado pela rede de saída do Render Free, impedindo o envio dos códigos de verificação de conta.  
   - **Solução:** Substituímos o servidor SMTP/Mailpit pela integração direta com a API HTTPS do Brevo (`https://api.brevo.com/v3/smtp/email` na porta 443) em `src/email/email.service.ts`, com timeout configurável e validação das credenciais já no boot (commit `bd31eca`).

3. **Falha de CORS por diferenças de formatação na URL de origem**  
   - **Problema:** Requisições do frontend em produção falhavam por CORS quando `FRONTEND_URL`/`CORS_ORIGIN` continha barra final (`/`), path ou variação de maiúsculas/minúsculas em relação ao header `Origin` do navegador.  
   - **Solução:** Implementamos a função `normalizeOrigin` em `src/main.ts` usando `new URL(origin).origin` para normalizar cada origem antes de configurar `app.enableCors` (commit `1be7282`).

4. **Scripts `.sh` quebrando no Docker por CRLF e falha de `preDeployCommand` no Render Free**  
   - **Problema:** Desenvolvedores em Windows comitavam scripts com quebras de linha `CRLF`, quebrando a execução no container Alpine; além disso, o `preDeployCommand` do `render.yaml` não era suportado no plano `free`.  
   - **Solução:** Fixamos `eol=lf` para `*.sh`, `docker-entrypoint.sh` e `Dockerfile` via `.gitattributes` (commit `e5c99a0`) e movemos as migrations para o `CMD` do `Dockerfile` (`npm run db:migrate && node dist/main.js`), garantindo que o container aborte o boot caso alguma migration falhe (commit `e7237d8`).

---

## 16. Custos e Limpeza

### O que consome recursos na nuvem

- **Render (`quackback`):** plano `free` (512 MB RAM, CPU compartilhada, entra em *sleep* por inatividade; consome horas mensais da cota gratuita).
- **Supabase (PostgreSQL):** armazenamento do banco relacional (`audit_logs`, `scans`, `vulnerabilities`, etc.) e tráfego de rede na cota gratuita.
- **Redis gerenciado (Upstash / Render KV):** memória e comandos por segundo da fila BullMQ.
- **Brevo:** cota gratuita diária de envios transacionais via API HTTPS.
- **Google Gemini API (opcional):** consumo de tokens por requisição quando `GEMINI_API_KEY` está configurada (limitado por `GEMINI_RATE_LIMIT_PER_MINUTE`).
- **GitHub Actions & GHCR:** minutos de execução do runner `ubuntu-latest` e armazenamento das tags `sha-*` e `:latest`.
- **Vercel (`quacksec`):** hospedagem e largura de banda do frontend no plano gratuito/Hobby.

### Como desligar / limpar recursos

- **Ambiente local:**
  ```bash
  # Para e remove containers, rede e volume redis_data do Compose
  docker compose down -v

  # Se tiver subido o Postgres local manualmente no Passo 2:
  docker rm -f quacksec-postgres
  ```
- **Render:** no painel do Render, abra o serviço `quackback` → *Settings* → **Suspend Web Service** (interrompe o serviço sem apagar configurações) ou **Delete Web Service**.
- **Supabase / Redis / Vercel:** pausar ou excluir os respectivos projetos pelos painéis de cada provedor quando não forem mais utilizados.
- **GHCR:** em *GitHub → Packages → `quackback`*, remover versões/tags antigas da imagem para liberar espaço.

---

## 17. Contribuição de Cada Integrante

- **`p0ulofer`**
  - Arquitetura inicial e implementação do backend (`quackback`) e do frontend (`quacksec`).
  - Implementação dos módulos de scan (`api-scanner`, `dependency-analyzer`, `config-analyzer`), integração com `ffuf`/`httpx`, sanitização de evidências e correlação com Gemini (`src/ai/`).
  - Segurança de rede e acesso: proteção anti-SSRF (`UrlSafetyService`), autorização e verificação de domínios (DNS TXT / `.well-known`), verificação de e-mail por código via Brevo, bloqueio de troca de e-mail verificado, cancelamento de scans, normalização de CORS e otimizações de memória para o Render Free.
- **`JeanLucas05`**
  - Migração e configuração do banco de dados para o **Supabase** (`.env.example`, `docker-compose.yml`, `src/app.module.ts`, `user.entity.ts`).
  - Implementação de exclusão de conta com verificação de senha (backend `quackback` e integração no frontend `quacksec`) e correções de tradução `pt-BR` no frontend.
  - Suíte de testes unitários do módulo `users` (`user.service.spec.ts`, `users.controller.spec.ts` e DTO specs) e correção de tipos nullable em `remediation-plans`.
- **`Aecio09`**
  - Criação e configuração completa do pipeline de CI/CD em `.github/workflows/ci-cd.yml`: validação automática de lint, testes unitários/E2E e build em PRs/push, publicação de imagens Docker no GHCR, testes de integração com containers reais de PostgreSQL 16 e Redis 7, promoção da tag `:latest`, disparo do deploy no Render e smoke test pós-deploy em produção.
