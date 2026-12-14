# QuackSec

Plataforma de DevSecOps para aplicações web e APIs. O QuackSec escaneia uma URL, prioriza os riscos encontrados e conecta cada achado a um plano de correção com validação por re-scan.

> Este repositório contém a interface web. A API, os workers e a infraestrutura de scan ficam no repositório [quackback](https://github.com/p0ulofer/quackback). Detalhes visuais e de UI estão em [UI.md](UI.md).

## Stack

| Camada | Tecnologia |
|--------|------------|
| Frontend | Next.js 16, React 19, Tailwind CSS 4, shadcn/ui, Framer Motion, Recharts |
| Backend | NestJS, TypeORM, BullMQ |
| Workers | TypeScript (scanner de API, analisador de dependências, analisador de configuração) |
| Banco | PostgreSQL 16 |
| Fila | Redis 7 |
| Infra | Docker Compose |

## Como rodar

### Pré-requisitos

- Node.js 22+
- Docker + Docker Compose
- npm 10+

### 1. Subir infraestrutura (PostgreSQL + Redis)

No repositório do backend:

```bash
cd quackback
docker compose up -d postgres redis
docker compose build backend && docker compose up -d backend   # imagem com as ferramentas de scan
```

> **Nota:** O PostgreSQL local (porta 5432) pode conflitar. O Docker usa porta 5433 por padrão.

### 2. Backend

```bash
cd quackback
cp .env.example .env
npm install
npm run start:dev
```

O backend roda em `http://localhost:3001`. Swagger docs em `http://localhost:3001/api`.

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

O frontend roda em `http://localhost:3000`.

## Módulos de análise

O motor de análise possui 3 módulos que rodam de forma assíncrona via fila BullMQ:

### 1. Scanner de API

- Ausência de rate limiting (requisições sequenciais controladas + headers `X-RateLimit-*`)
- Métodos HTTP desnecessários habilitados (OPTIONS, TRACE, PUT, DELETE)
- Endpoints de desenvolvimento expostos (`/debug`, `/.git`, `/actuator`, etc)
- Documentação Swagger/OpenAPI pública (descoberta e parse da spec para enumerar endpoints)
- Falhas de validação de entrada (stack traces, XSS reflected)
- APIs antigas ou esquecidas (`/v1/` ativa junto com `/v2/`)

### 2. Analisador de Dependências (descoberta passiva)

- Manifestos públicos (`package.json`, `composer.lock`, `requirements.txt`, `.env`)
- Fingerprint de bibliotecas via headers (`X-Powered-By`, `Server`)
- Fingerprint de bibliotecas client-side (scripts e bundles JS)
- Source maps expostos
- Todo achado carrega nível de confiança explícito (alto/médio/baixo)

### 3. Analisador de Configuração

- CORS mal configurado (origem arbitrária)
- TLS/SSL (protocolo, cifra, certificado expirado/self-signed)
- Variáveis de ambiente publicamente acessíveis
- Credenciais expostas em arquivos públicos
- Security headers ausentes (HSTS, CSP, X-Frame-Options, etc)
- Portas adicionais expostas (faixa segura/comum, timeout curto, nunca varredura agressiva)
- Banners de servidor EOL + indícios de container (com nota "não verificável via URL" quando não confirmável)
- Endpoints de log públicos contendo tokens/senhas

### Ferramentas externas (Etapa 3)

Os workers chamam ferramentas de segurança via `child_process` (imagem Docker):

- **ffuf** — fuzzing de rotas com wordlist do SecLists (normal: `quickhits.txt`; modo `lab`: `raft-medium-directories.txt`)
- **httpx** — fingerprint de tecnologias e servidor (alimenta o analisador de dependências)
- **testssl.sh** — deep check de TLS/SSL (substitui/complementa o handshake manual)
- **Nikto** — scanner clássico de servidor web
- **SecLists** — wordlists base para o ffuf

#### Wordlists via volume externo (SecLists fora da imagem)

O SecLists **não** é embutido no build da imagem (repositório grande — builds travados/GB de disco em redes instáveis). Ele vive num volume montado em `/wordlists`:

```bash
# 1. Popule o volume uma única vez, fora do build:
sh quackback/scripts/populate-wordlists.sh ./wordlists

# 2. O compose monta ./wordlists em /wordlists no container (ver docker-compose.yml).
```

Resolução da wordlist do ffuf (por ordem de prioridade):

1. `FFUF_WORDLIST` / `FFUF_WORDLIST_LAB` (caminho customizado)
2. `WORDLIST_PATH` (caminho completo para uma wordlist específica)
3. `SECLISTS_DIR` + default do modo (ex: `/wordlists/Discovery/Web-Content/quickhits.txt`)
4. **Wordlist mínima embutida na imagem** (`/opt/wordlists/fallback.txt`, ~100 rotas) — o worker nunca quebra se o volume não estiver montado

Atualizar wordlists não exige rebuild da imagem, e todos os workers compartilham o mesmo volume.

#### Binários versionados no repositório

O ffuf e httpx **não** são compilados (`go install`) nem baixados no build da imagem — os binários das releases oficiais ficam versionados em `quackback/tools/` (ver `quackback/tools/README.md`) e o Dockerfile apenas faz `COPY`. Atualizar versão é ação manual e intencional:

```bash
sh quackback/scripts/download-tools.sh                   # baixa + verifica checksum (linux/amd64)
TOOLS_ARCH=arm64 sh quackback/scripts/download-tools.sh  # outra arquitetura
```

A saída bruta das ferramentas passa pela **camada de correlação com a API do Gemini** (`src/ai/`, SDK oficial `@google/genai`): a IA classifica severidade, confiança, categoria OWASP, descrição e recomendação com **grounding rígido** (nunca inventa achados) e retorno validado por schema. Sem `GEMINI_API_KEY` ou em erro, cai para classificação heurística local. Configuração: `SCAN_MODE`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_RATE_LIMIT_PER_MINUTE`, `TOOL_TIMEOUT_*`, paths das ferramentas, `WORDLIST_PATH`, `SECLISTS_DIR`, `FALLBACK_WORDLIST` (ver `quackback/.env.example`).

## Endpoints da API

| Método | Rota | Descrição |
|--------|------|-----------|
| `POST` | `/scans` | Criar novo scan (rate limit: 5/min por IP) |
| `GET` | `/scans` | Listar scans |
| `GET` | `/scans/dashboard` | Estatísticas do dashboard |
| `GET` | `/scans/:id` | Detalhes do scan |
| `GET` | `/vulnerabilities` | Listar vulnerabilidades |
| `GET` | `/vulnerabilities/:id` | Detalhes da vulnerabilidade |
| `PATCH` | `/vulnerabilities/:id/status` | Atualizar status |
| `GET` | `/dependencies/scan/:scanId` | Dependências de um scan |

### Criar scan

```bash
curl -X POST http://localhost:3001/scans \
  -H "Content-Type: application/json" \
  -d '{"targetUrl":"https://example.com"}'
```

## Estrutura do projeto

```
quacksec/
├── frontend/          # Next.js (UI)
│   └── src/
│       ├── app/       # Rotas (landing, dashboard, vulnerabilidades, scans)
│       ├── components/# Componentes UI
│       └── lib/       # API client, utilitários
└── quackback/         # NestJS (API + Workers)
    ├── src/
    │   ├── ai/            # Gemini + ReportGenerator
    │   ├── scans/         # Módulo de scans + processor BullMQ
    │   │   └── workers/   # Workers de análise (chamam ffuf/httpx/nikto/testssl)
    │   ├── vulnerabilities/# Módulo de vulnerabilidades
    │   ├── dependencies/   # Módulo de dependências
    │   └── common/         # Enums, tipos, security, tools (subprocess)
    └── docker-compose.yml
```

## Regras de segurança

- Verificação de posse do domínio antes de testes ativos (adiada — campo `domainVerified` já no modelo)
- Bloqueio de SSRF contra redes internas/IPs privados (`UrlSafetyService`; liberar via `ALLOW_PRIVATE_URLS=true` apenas em dev)
- Validação rigorosa da URL (protocolo http/https, sem credenciais embutidas, resolução DNS)
- Rate limit por IP no `POST /scans` (`SCAN_RATE_LIMIT_PER_MINUTE`)
- Workers com rate limit interno (timeouts curtos, port scan apenas em faixa comum)
- Sanitização de evidências antes de exibir no relatório (máscara de tokens/chaves/senhas)
- Testes de autorização (BOLA/IDOR) apenas com contas de teste fornecidas pelo usuário
