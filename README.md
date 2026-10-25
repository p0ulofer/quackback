# 🦆 QuackSec — Backend Core API (`quackback`)

[![NestJS](https://img.shields.io/badge/NestJS-10.0-E0234E?style=for-the-badge&logo=nestjs)](https://nestjs.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue?style=for-the-badge&logo=typescript)](https://www.typescriptlang.org/)
[![Prisma](https://img.shields.io/badge/Prisma_ORM-5.0-2D3748?style=for-the-badge&logo=prisma)](https://www.prisma.io/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15-4169E1?style=for-the-badge&logo=postgresql)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-BullMQ-DC382D?style=for-the-badge&logo=redis)](https://redis.io/)

O **Quackback** é o motor central de API e orquestração de segurança do **QuackSec** (plataforma ASPM & DevSecOps). Construído em **NestJS** com arquitetura modular, é responsável pelo gerenciamento de aplicações, orquestração assíncrona de ferramentas de análise (SAST, DAST, SCA, Secrets, Container), normalização e deduplicação de vulnerabilidades, cálculo de risco, autenticação RBAC e remediação assistida por Inteligência Artificial.

---

## ⚡ Módulos & Funcionalidades Principais

- **🔒 Autenticação & Autorização (RBAC)**:
  - Tokens de acesso JWT e Refresh Tokens.
  - Hashing seguro de senhas com `bcrypt`.
  - Controle fino de permissões (`Admin`, `Security Officer`, `Developer`, `Viewer`).
- **🎯 Gestão de Aplicações & Projetos (`ApplicationsModule`)**:
  - Cadastro de repositórios, linguagens principais e tags de contexto.
  - Classificação de criticidade para o negócio (Crítica, Alta, Média, Baixa).
- **⚙️ Motor de Varredura Assíncrona (`ScansModule`)**:
  - Orquestração distribuída via **BullMQ + Redis** para processamento sem bloqueio.
  - Suporte a múltiplos scanners:
    - **SAST**: Semgrep, ESLint Security, Bandit, etc.
    - **SCA**: Trivy, OWASP Dependency-Check.
    - **Secrets**: Gitleaks, Secretlint.
    - **Container**: Trivy, Grype.
    - **DAST**: OWASP ZAP, Nuclei.
  - Streaming de status e logs via Server-Sent Events (SSE) e WebSockets.
- **🛡️ Triagem & Deduplicação de Vulnerabilidades (`VulnerabilitiesModule`)**:
  - Normalização de relatórios heterogêneos (JSON/SARIF).
  - Assinatura hash única para desduplicação automática.
  - Ciclo de vida completo: *Open*, *In Progress*, *Resolved*, *False Positive*, *Risk Accepted*.
  - Auditoria e histórico imutável de alterações (`VulnerabilityHistory`).
- **🤖 Inteligência Artificial para Remediação (`AiModule`)**:
  - Integração com LLMs para explicação técnica didática e geração automatizada de patches de correção (*Auto-Fix Snippets*).
- **📦 Análise de Composição / Dependências (`DependenciesModule`)**:
  - Mapeamento da árvore de bibliotecas e vinculação com CVEs conhecidos.
- **🔔 Notificações e Webhooks (`NotificationsModule`)**:
  - Disparo de alertas configuráveis para Slack, Discord, Microsoft Teams e Webhooks genéricos.

---

## 🛠️ Stack Tecnológica

- **Framework**: [NestJS](https://nestjs.com/) (Node.js)
- **Linguagem**: [TypeScript](https://www.typescriptlang.org/)
- **ORM**: [Prisma ORM](https://www.prisma.io/)
- **Banco de Dados**: [PostgreSQL](https://www.postgresql.org/)
- **Fila & Cache**: [Redis](https://redis.io/) com [BullMQ](https://docs.bullmq.io/)
- **Autenticação**: Passport.js & `@nestjs/jwt`
- **Validação**: `class-validator` & `class-transformer`

---

## 📁 Estrutura do Projeto

```
quackback/
├── src/
│   ├── ai/                 # Módulo de integração com IA (Remediação e sugestão de patches)
│   ├── applications/       # Módulo de gestão de aplicações e projetos
│   ├── auth/               # Autenticação JWT, guards de RBAC e estratégias Passport
│   ├── dependencies/       # Módulo de análise de composição de software (SCA)
│   ├── notifications/      # Disparo de webhooks e alertas para Slack/Discord
│   ├── scans/              # Engine de orquestração de scans, filas BullMQ e workers
│   ├── users/              # Gestão de usuários, perfis e permissões
│   ├── vulnerabilities/    # Triagem, deduplicação e ciclo de vida das vulnerabilidades
│   ├── common/             # DTOs compartilhados, enums, interceptores e erros customizados
│   ├── app.module.ts       # Módulo raiz do NestJS
│   └── main.ts             # Ponto de entrada (Bootstrap do NestJS e Swagger)
├── prisma/
│   └── schema.prisma       # Modelagem de entidades do PostgreSQL
├── scripts/
│   └── download-tools.sh   # Script de download automatizado dos binários das ferramentas
├── tools/                  # Diretório contendo os executáveis locais dos scanners
├── Dockerfile              # Imagem Docker do backend
└── package.json
```

---

## 📦 Configuração Inicial de Ferramentas de Análise

O backend utiliza utilitários de segurança diretamente no ambiente ou contêiner. Para baixar os binários das ferramentas suportadas (Semgrep, Trivy, Gitleaks, etc.) localmente:

```bash
sh scripts/download-tools.sh
```

---

## 🚀 Como Executar Localmente

### Pré-requisitos
- **Node.js**: v18.0.0 ou superior
- **PostgreSQL**: Rodando na porta `5432`
- **Redis**: Rodando na porta `6379`
  - Em produção, mantenha `maxmemory-policy noeviction` (padrão do Redis): o
    BullMQ depende de que as chaves da fila não sejam descartadas por evicção
    sob pressão de memória. Com `allkeys-lru`/`volatile-*` jobs podem sumir.

### Step-by-Step

1. **Instale as dependências**:
   ```bash
   npm install
   ```

2. **Configure as Variáveis de Ambiente**:
   Crie um arquivo `.env` na raiz do diretório `quackback`:
   ```env
   PORT=3001
   DATABASE_URL="postgresql://user:password@localhost:5432/quacksec?schema=public"
   REDIS_HOST="localhost"
   REDIS_PORT=6379
   JWT_SECRET="sua_chave_secreta_super_segura"
   OPENAI_API_KEY="sk-..."
   ```

3. **Execute as Migrações do Banco de Dados (Prisma)**:
   ```bash
   npx prisma migrate dev
   ```

4. **Inicie o servidor de desenvolvimento**:
   ```bash
   npm run start:dev
   ```

5. **Acesse a API**:
   - API Base: [http://localhost:3001](http://localhost:3001)

---

## 📜 Scripts Disponíveis

| Comando | Descrição |
| :--- | :--- |
| `npm run start:dev` | Inicia a aplicação NestJS em modo watch com reload automático |
| `npm run build` | Compila o código TypeScript para JavaScript na pasta `/dist` |
| `npm run start:prod` | Inicia o servidor compilado em modo de produção |
| `npx prisma studio` | Abre o painel visual do Prisma no navegador para gerenciar o banco de dados |
| `sh scripts/download-tools.sh` | Baixa e atualiza os binários das ferramentas de scan |

---

## ⚠️ Limitações conhecidas da verificação de domínio

1. **DNS prova o controle do domínio, não do IP:** A verificação por DNS comprova apenas o controle sobre o hostname ou zona DNS, e não a titularidade da infraestrutura/IP de destino. Quem controla o DNS pode apontá-lo para um IP público de terceiros. As mitigações atuais são: limite de domínios por usuário (`MAX_DOMAINS_PER_USER`), rate limiting de tentativas de verificação, logs de auditoria estruturados e expiração periódica com reverificação automática (`VERIFICATION_TTL_DAYS`). Além disso, o tráfego HTTP/TLS feito diretamente pelo Node reutiliza o IP validado (`pinnedLookup`), prevenindo DNS rebinding interno.
2. **Binários externos resolvem DNS por conta própria:** Ferramentas externas como `ffuf` (e `httpx`, quando reativado) realizam resolução DNS independente do runtime do Node.js, de modo que o `pinnedLookup` protege estritamente as requisições feitas pelo backend em Node. A mitigação aplicada é revalidar o DNS imediatamente antes do acionamento de cada módulo do scan e restringir redirecionamentos (`ffuf` sem `-r`; `httpx` configurado com `-fhr` para seguir redirects apenas no mesmo host).
3. **Rate limit em memória:** O rate limit de tentativas de verificação de domínio (`DomainVerifyThrottleGuard`) opera em memória e por instância da aplicação. Em cenários de múltiplas instâncias sem afinidade ou sem store distribuído, cada réplica possui seu próprio contador.
4. **Instruções de uso (DNS TXT vs. Arquivo):**
   - **DNS TXT:** Criação de registro TXT no host `_quacksec-challenge.<host>` com o token gerado. A verificação do ápice registrável (ex.: `exemplo.com`) cobre automaticamente subdomínios (ex.: `api.exemplo.com`).
   - **Arquivo (.well-known):** Disponibilização do token em `http(s)://<host>/.well-known/quacksec-verification.txt`.
   - **Sufixos públicos / plataformas compartilhadas:** Em domínios sob sufixos públicos ou privados de terceiros (como `vercel.app`, `onrender.com`, `github.io`), a verificação do apex não é permitida para proteger outros locatários; nesses domínios, **apenas a verificação por arquivo no subdomínio específico** é aceita.

---

## 📄 Licença
Este repositório faz parte da suíte **QuackSec**. Uso interno e comercial sujeito aos termos de licença da plataforma.
