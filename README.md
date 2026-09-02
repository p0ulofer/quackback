# CyberLens — Backend (NestJS)

API + motor de análise de segurança (Etapas 2 e 3). Recebe uma URL e roda os módulos de scan em workers BullMQ, usando ferramentas de segurança externas (ffuf, Nuclei, httpx, testssl.sh, Nikto, SecLists) dentro do próprio container, e uma camada de correlação opcional com a API do Gemini para estruturar os achados.

## Stack

- NestJS 11 + BullMQ + TypeORM
- PostgreSQL 16 (porta 5433 local), Redis 7
- Ferramentas de scan embarcadas na imagem Docker (`backend/Dockerfile`)

## Como rodar

```bash
cp .env.example .env   # preencha GEMINI_API_KEY (opcional)
npm install
npm run start:dev
```

Swagger em `http://localhost:3001/api`.

> Localmente (fora do Docker) as ferramentas externas não existem — os workers detectam a ausência via `ToolRunnerService` e seguem com as checagens HTTP/TLS nativas. Para usar as ferramentas, rode pelo Docker.

## Ferramentas de scan (Etapa 3)

| Ferramenta | Uso | Módulo |
|---|---|---|
| **ffuf** | Fuzzing de rotas com wordlist do SecLists (`Discovery/Web-Content/quickhits.txt` no modo normal; `raft-medium-directories.txt` no modo `lab`) | Scanner de API |
| **Nuclei** | Motor de templates (`-tags exposure,misconfiguration,headers,cve`; modo `lab` adiciona `default-login,tech`) | Scanner de API |
| **httpx** | Probing: fingerprint de tecnologias (campo `tech`) e servidor | Analisador de dependências |
| **testssl.sh** | Deep check TLS (protocolos, vulnerabilidades, headers) | Analisador de configuração |
| **Nikto** | Scanner clássico de servidor web (`-Tuning 123` no normal; completo no `lab`) | Scanner de API |
| **SecLists** | Wordlists para o ffuf | — |

Configuração via env: `FFUF_BIN`, `NUCLEI_BIN`, `HTTPX_BIN`, `NIKTO_BIN`, `TESTSSL_BIN`, `SECLISTS_DIR`, `FFUF_WORDLIST`, `FFUF_WORDLIST_LAB`, `TOOL_TIMEOUT_*`, `SCAN_MODE` (normal/lab).

Regras de segurança mantidas: execução das ferramentas serializada com delay entre execuções (`ToolRunnerService`), wordlist/templates controlados por padrão, timeouts por ferramenta, evidências sanitizadas antes de persistir, e nunca payloads destrutivos.

## Atualização dos templates do Nuclei

Novas CVEs são adicionadas com frequência. Mecanismos:

- **No container**: cron diário às 03:00 rodando `nuclei -update-templates` (ver `backend/Dockerfile`).
- **Manual**: `npm run nuclei:update` (roda `scripts/update-nuclei-templates.sh`).

## Camada de correlação com Gemini (Etapa 3)

`src/ai/` — `GeminiService` + `ReportGeneratorService`:

1. Cada worker coleta a saída bruta das ferramentas (JSON quando suportado: `nuclei -jsonl`, `ffuf -of json`, `testssl --jsonfile`, `nikto -Format json`).
2. A saída bruta é enviada à API do Gemini com **grounding rígido**: o prompt proíbe inventar achados — a IA apenas classifica severidade, confiança, categoria OWASP, descrição e recomendação, e estrutura no formato da tabela `vulnerabilities`.
3. Resposta validada por `responseSchema` (saída estruturada JSON), sem parsing frágil de texto livre.
4. Se o Gemini estiver indisponível (sem `GEMINI_API_KEY`, rate limit, erro), cai para **classificação heurística local** — o scan nunca quebra.

Controle de custo: `GEMINI_RATE_LIMIT_PER_MINUTE` (token bucket), cache em memória (TTL 10 min, máx. 100 entradas), e truncamento das evidências no prompt.

## Estrutura

```
src/
├── ai/                  # GeminiService + ReportGeneratorService (Etapa 3)
├── common/
│   ├── guards/          # ThrottleGuard (rate limit por IP)
│   ├── security/        # UrlSafetyService (anti-SSRF), EvidenceSanitizerService
│   ├── tools/           # ToolRunnerService (subprocess das ferramentas)
│   └── types/ enums/    # Tipos e enums compartilhados
├── cve/                 # NVD API + CISA KEV
├── scans/               # Scans + processor BullMQ + workers
│   └── workers/         # api-scanner, dependency-analyzer, config-analyzer
├── vulnerabilities/     # CRUD vulnerabilidades
└── dependencies/        # CRUD dependências
```

## Testes

```bash
npm run test        # unit
npm run test:e2e    # e2e
npm run build && npm run lint
```
