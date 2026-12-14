# Roteiro de apresentação — QuackSec

> Projeto final — ambiente em camadas, pipeline CI/CD, deploy em nuvem com HTTPS e monitoramento.
> Base da análise: repositórios `quackback` (backend + infra + CI) e `quacksec` (frontend), em 14/12/2026.
> Formato sugerido: **15 min de slides + 4 min de demo + 5 min de perguntas**.

---

## 0. Resumo executivo

### O que está forte

1. **Backend real e não trivial**: NestJS, autenticação JWT, fila BullMQ/Redis, workers de scan, migrations TypeORM, proteção anti-SSRF.
2. **Pipeline acima da média**: lint + testes unitários + E2E + build, imagem no GHCR com tag `sha`, teste de integração com Postgres 16 e Redis 7 reais, deploy no Render e smoke test pós-deploy. O último run da `main` está verde.
3. **Histórico de problemas reais bem documentado**: OOM/processos zumbis, bloqueio de SMTP no Render Free, CORS, CRLF. Isso rende uma ótima seção de "problemas encontrados".

### O que mais pesa contra a nota

1. **Não existe um repositório único de entrega** com front + back + infra. O `quackback` tem o backend e o pipeline; o `quacksec` é outro repositório, sem Dockerfile e sem CI.
2. **A arquitetura em camadas do enunciado não está completa**: não há front em container, o Nginx atual só faz proxy para o backend, o banco em produção é Supabase (externo) e não há Compose de produção separado.
3. **Faltam itens objetivos**: `USER` e `HEALTHCHECK` no Dockerfile do backend, Dockerfile do front, `docker-compose.prod.yml`, volume do Postgres, Prometheus/Grafana, tag `v1.0`, 5 PRs com revisão cruzada e README raiz com as 17 seções.
4. **A URL `https://quacksec.com` do ADM.md não resolve** neste ambiente. Se for usar essa URL na apresentação, confirme antes o domínio real da Vercel.

### Nota estimada (pelo que está versionado hoje)

| Critério | Peso | Situação atual | Estimativa |
|---|---:|---|---:|
| R1 + R2 — camadas e Dockerfiles | 1,5 | Backend bom; front/db/Nginx incompletos; sem `USER`/`HEALTHCHECK` | 0,6 |
| R3 — Compose dev/prod e segurança | 1,5 | Só um Compose; sem ambiente de produção; sem Postgres/volume | 0,5 |
| R4 — Pipeline CI/CD | 2,0 | Forte, mas só backend; integração não sobe a stack completa | 1,7 |
| R5 — Deploy, HTTPS e pós-deploy | 1,5 | Render + Vercel com HTTPS e smoke test; sem Nginx de entrada | 1,2 |
| R6 — Monitoramento | 1,0 | Ausente | 0,0 |
| R7 — README/documentação | 1,0 | ADM.md tem 17 seções, mas o README raiz não; sem tag | 0,5 |
| R8 — Processo e revisão cruzada | 0,5 | 3 autores, 3 PRs, sem tag `v1.0` | 0,25 |
| Apresentação e domínio técnico | 1,0 | A depender da demo | 0,8 |
| **Total** | **10,0** |  | **~5,5–6,5** |

> A faixa é uma estimativa, não uma nota oficial. Os pontos mais "baratos" de recuperar são: tag `v1.0`, README raiz, 2 PRs adicionais, `USER`/`HEALTHCHECK`, Dockerfile do front e Prometheus/Grafana.

---

## 1. Plano de choque antes da apresentação

Ordem sugerida, do maior impacto para o menor esforço.

### P0 — fazer primeiro (impacto direto na nota)

| # | Ação | Onde | Esforço |
|---|---|---|---|
| 1 | Criar a tag `v1.0` no commit que será apresentado | `quackback` (e no repo único, se criar) | 5 min |
| 2 | Colocar o README com as 17 seções na raiz do repositório de entrega | raiz | 30–60 min (adaptar o `ADM.md`) |
| 3 | Corrigir a URL real do frontend no README/ADM (a `quacksec.com` não resolveu) | README/ADM | 5 min |
| 4 | Adicionar `USER` comum e `HEALTHCHECK` no Dockerfile do backend | `quackback/Dockerfile` | 20 min |
| 5 | Criar `frontend/Dockerfile` multi-stage com `USER` e `HEALTHCHECK` | `quacksec` | 40 min |
| 6 | Ajustar o Nginx para `/` → front, `/api/` → back e `/grafana/` → Grafana | `quackback/nginx/default.conf` | 30 min |
| 7 | Separar `compose.yaml` (base), `compose.dev.yaml` e `compose.prod.yaml` | raiz | 1–2 h |
| 8 | Adicionar Postgres com volume nomeado no Compose | compose | 30 min |
| 9 | Adicionar Prometheus + Grafana com senha via `.env` | compose + `monitoring/` | 1–2 h |
| 10 | Criar 2 PRs adicionais com revisão cruzada (um de cada integrante) | GitHub | 30 min |

### P1 — se sobrar tempo

- Job de lint/build do front no pipeline.
- Teste de integração subindo a stack completa com Compose (em vez de `docker run`).
- `depends_on: condition: service_healthy` para Postgres e backend.
- `restart: unless-stopped` nos serviços de produção.
- `docker compose config` e `docker build` do front no CI.
- Alerta de gasto na nuvem e checklist de limpeza.

> **Regra de ouro para a apresentação:** não afirmar que algo existe se não estiver no repositório. O professor pode abrir o link e conferir. É melhor dizer "esta é a arquitetura que entregamos; este ponto evoluiu de X para Y" do que ser pego em contradição.

---

## 2. Fio condutor da apresentação

Uma frase para guiar todos os slides:

> **"O QuackSec transforma uma URL em um plano de correção priorizado — e entrega isso com o mesmo ambiente do commit ao HTTPS."**

Sequência narrativa:

1. **Problema** (por que segurança chega tarde).
2. **Produto** (o que o QuackSec faz, em 30 segundos).
3. **Arquitetura** (as camadas e a rede).
4. **Empacotamento** (Docker/Compose).
5. **Entrega** (pipeline, deploy, HTTPS).
6. **Operação** (monitoramento e segurança).
7. **Aprendizado** (problemas reais, decisões, processo do trio).

### Divisão dos apresentadores

| Bloco | Slides | Quem | Tempo |
|---|---|---|---:|
| Produto e arquitetura | 1–5 | p0ulofer | 4 min |
| Dados, containers e Compose | 6–8 | JeanLucas05 | 3 min |
| Nginx, pipeline, deploy e monitoramento | 9–14 | Aecio09 | 5 min |
| Problemas, decisões, processo e fechamento | 15–18 | todos (1 min cada) | 3 min |
| Demo ao vivo | 19 | Aecio09 conduz; p0ulofer e Jean ajudam | 4 min |
| Perguntas | — | todos | 5 min |

> O enunciado pede que cada integrante explique uma parte, mas **todos precisam conseguir responder sobre o projeto inteiro**. Na seção de perguntas, combine quem responde o quê, mas esteja pronto para complementar.

---

## 3. Roteiro slide a slide

### Slide 1 — Capa

**No slide**
- QuackSec
- Segurança contínua para aplicações web e APIs
- Do commit ao HTTPS, com pipeline e observabilidade
- Nome dos 3 integrantes
- Tag `v1.0` · data

**Fala (p0ulofer, 20 s)**
> "Boa noite. Somos o trio do QuackSec. A gente construiu uma plataforma que escaneia uma aplicação web, prioriza os achados e acompanha a correção. Mas o foco da apresentação de hoje é o ambiente: como isso roda igual no desenvolvimento e na produção, e como cada commit chega ao HTTPS com teste e monitoramento."

**Visual:** logo, fundo escuro, uma linha horizontal representando o fluxo commit → build → deploy.

---

### Slide 2 — O problema

**No slide**
- Times entregam rápido; a segurança entra no fim.
- Achados espalhados em ferramentas diferentes.
- Sem priorização, tudo vira "crítico".
- Correção sem validação: o mesmo problema volta.

**Fala (p0ulofer, 45 s)**
> "Hoje qualquer time consegue colocar uma aplicação no ar em minutos. O problema é que a segurança normalmente entra depois: um scan aqui, um relatório ali, um alerta no e-mail. O time não sabe o que corrigir primeiro nem se a correção funcionou. O QuackSec nasce para fechar esse ciclo: encontrar, priorizar, corrigir e verificar de novo."

**Visual:** quatro ícones desconectados; uma seta vermelha "deploy" passando por cima de um cadeado.

---

### Slide 3 — A solução em 30 segundos

**No slide**
1. **Scan**: URL autorizada, com proteção anti-SSRF.
2. **Normalização**: achados de API, dependências e configuração.
3. **Priorização**: severidade, confiança e categoria OWASP.
4. **Remediação**: plano de correção + re-scan para validar.

**Fala (p0ulofer, 45 s)**
> "O fluxo é simples de explicar e complexo de executar. O usuário cadastra uma URL, a plataforma enfileira os scans, normaliza e deduplica os achados, classifica o risco e gera um plano de correção. Depois do fix, ele roda um novo scan e compara. É um CRUD de scans, vulnerabilidades e planos de remediação, mas com um motor assíncrono por trás."

**Visual:** diagrama de 4 etapas com ícones; destacar "assíncrono" na etapa 1.

---

### Slide 4 — O produto na prática

**No slide**
- Screenshot do dashboard (ou GIF curto).
- Fluxo: cadastro/login → verificação de domínio → scan → vulnerabilidades → plano de remediação.
- Entidades: `users`, `applications`, `scans`, `vulnerabilities`, `remediation_plans`, `audit_logs`.

**Fala (p0ulofer, 60 s)**
> "Esta é a tela real. O usuário vê o risco por aplicação, abre um achado e encontra evidência, severidade e recomendação. O plano de remediação tem dono, prazo e status. Tudo isso é multi-tenant e protegido por JWT. A camada de IA é opcional: se a chave do Gemini não estiver configurada, o sistema usa heurística local e continua funcionando."

**Dica:** se a demo ao vivo for curta, este é o slide que "vende" o produto. Não gaste mais de 1 minuto.

---

### Slide 5 — Arquitetura

**No slide (Mermaid ou imagem)**

```mermaid
flowchart LR
    U[Navegador HTTPS] --> N[Nginx :80/:443]
    N -->|/| F[Front Next.js]
    N -->|/api| B[Back NestJS]
    N -->|/grafana| G[Grafana]
    B --> D[(Postgres + volume)]
    B --> R[(Redis / BullMQ)]
    P[Prometheus] --> B
    P --> N
    G --> P
```

**Tabela**
| Camada | Serviço | Função |
|---|---|---|
| Entrada | Nginx | única porta pública, TLS, roteamento |
| Aplicação | Front | UI Next.js |
| Aplicação | Back | API REST + workers |
| Dados | Postgres | persistência com volume |
| Fila | Redis | BullMQ |
| Observabilidade | Prometheus/Grafana | métricas e painéis |

**Fala (p0ulofer, 60 s)**
> "A arquitetura tem uma única porta pública: o Nginx. Ele termina o TLS e decide para onde vai cada requisição: `/` para o front, `/api` para o back e `/grafana` para o painel. O back conversa com o Postgres e o Redis pela rede interna do Compose; nenhum desses serviços expõe porta para fora. Prometheus coleta métricas e o Grafana lê esse dado."

**Se a produção for PaaS:** acrescentar uma nota honesta:
> "Em produção, a terminação TLS é feita pelo proxy gerenciado do Render e da Vercel. O Nginx é a entrada do ambiente containerizado; a lógica de roteamento é a mesma."

---

### Slide 6 — Containers e Dockerfiles

**No slide**
| Serviço | Imagem base (fixa) | Usuário | Healthcheck |
|---|---|---|---|
| Front | `node:22-alpine` | `nextjs` | `GET /` |
| Back | `node:20-alpine` | `node` | `GET /api/health` |
| Nginx | `nginx:1.27-alpine` | `nginx` | `nginx -t` |
| Postgres | `postgres:16-alpine` | `postgres` | `pg_isready` |
| Redis | `redis:7-alpine` | `redis` | `redis-cli ping` |

**Boas práticas**
- Multi-stage: build separado do runtime.
- `npm ci --omit=dev` no estágio final.
- `.dockerignore` com `node_modules`, `.git`, `.env`, `dist`.
- Nada de `latest`.
- `USER` comum e `HEALTHCHECK` no container.

**Fala (JeanLucas05, 60 s)**
> "Cada serviço tem uma imagem enxuta e uma versão fixa. O backend usa três estágios: tools, build e runtime. O runtime leva só o `dist`, as dependências de produção e os binários necessários. O front também é multi-stage: o build do Next gera o standalone, e a imagem final não carrega o código-fonte. Todos rodam com usuário comum e têm healthcheck."

**Dica:** mostre 8–10 linhas do Dockerfile na tela; não leia o arquivo inteiro.

---

### Slide 7 — Compose: desenvolvimento vs. produção

**No slide**
| | Desenvolvimento | Produção |
|---|---|---|
| Imagem | `build: .` | `image: ghcr.io/...:sha` |
| Código | bind mount (hot reload) | dentro da imagem |
| Portas | `127.0.0.1:3000/3001/5432` | só Nginx `80/443` |
| Banco | Postgres com seed | Postgres com volume |
| Nginx | porta 80 local | 80 → 301 → 443 |
| Restart | não | `unless-stopped` |
| Segredos | `.env` local | `.env` no servidor / Secrets |

**Fala (JeanLucas05, 75 s)**
> "O mesmo Compose tem dois arquivos de override. Em desenvolvimento, o código é montado em volume: eu salvo o arquivo e o container recarrega sem rebuild. As portas de depuração ficam presas no `localhost`, e o banco sobe com dados de exemplo. Em produção, o Compose não tem `build`: ele puxa a imagem exata do GHCR pelo SHA do commit. Só o Nginx expõe porta, e todos os serviços têm `restart: unless-stopped`."

**Se ainda não implementou:** não invente. Diga "a versão atual usa um Compose de desenvolvimento; a separação de produção é o próximo passo" e mostre o que já existe. Mas isso custa ponto; o ideal é implementar antes.

---

### Slide 8 — Banco, volume e migrations

**No slide**
- Postgres 16 com volume nomeado `postgres_data`.
- Migrations rodam no boot: `npm run db:migrate && node dist/main.js`.
- `synchronize: false` em produção.
- Redis com `redis_data` para a fila.
- Backup/restore: `pg_dump` / `pg_restore` (ou snapshot do provedor).

**Fala (JeanLucas05, 45 s)**
> "O banco é um serviço separado, com volume nomeado. Isso significa que derrubar o container não apaga os dados. As migrations rodam antes do `node dist/main.js`; se uma migration falhar, o container não sobe. Em produção, o schema não é sincronizado automaticamente: quem manda é a migration versionada. O Redis também tem volume, mas ele é fila, não fonte da verdade."

**Se produção usa Supabase:** explique a diferença:
> "No deploy atual, o Postgres é gerenciado pelo Supabase; no Compose, o mesmo schema sobe em `postgres:16-alpine`. O código é o mesmo, muda o provedor."

---

### Slide 9 — Nginx e HTTPS

**No slide**
```nginx
server {
  listen 80;
  return 301 https://$host$request_uri;
}

server {
  listen 443 ssl;
  ssl_certificate     /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;

  location /      { proxy_pass http://front:3000; }
  location /api/  { proxy_pass http://back:3001/; }
  location /grafana/ { proxy_pass http://grafana:3000/; }
}
```

**Fala (Aecio09, 60 s)**
> "O Nginx é a única porta pública. Ele recebe HTTP na 80 e devolve 301 para HTTPS. Na 443, termina o TLS e roteia por path. Os serviços de aplicação não têm `ports`: eles só existem na rede interna. Isso reduz a superfície de ataque e centraliza headers de segurança, limite de corpo e logs de acesso. O certificado é Let's Encrypt no servidor, ou gerenciado pelo PaaS quando usamos Render/Vercel."

**Pontos para citar:** HSTS, `server_tokens off`, `client_max_body_size`, timeouts de proxy, `X-Forwarded-Proto`.

---

### Slide 10 — Pipeline CI/CD

**No slide**

```mermaid
flowchart LR
    PR[Pull request] --> T[Testes + lint + build]
    T --> B[Build da imagem]
    B -->|main| P[Push GHCR :sha]
    P --> I[Integração Postgres + Redis]
    I --> D[Deploy Render]
    D --> S[Smoke test HTTPS]
```

- Dispara em `push` na `main` e em PR.
- PR: valida, não publica.
- `main`: publica `sha-<commit>`, testa integração, promove `:latest`, faz deploy e smoke test.
- Segredos: `GITHUB_TOKEN`, `RENDER_DEPLOY_HOOK_URL`, `PROD_API_URL`.
- Concorrência: cancela runs antigos em PRs.

**Fala (Aecio09, 75 s)**
> "O pipeline tem cinco jobs. O primeiro roda lint, testes unitários, E2E e build. O segundo constrói a imagem; em PR ele só valida, na main ele publica no GHCR com a tag do SHA. O terceiro sobe Postgres 16 e Redis 7 reais, puxa a imagem publicada, roda as migrations, valida `/health`, um login inválido e uma rota protegida. O quarto promove `:latest` e dispara o deploy. O quinto espera a aplicação subir e testa a URL pública. Se qualquer etapa falhar, o pipeline para."

**Dica:** mostre um print do run verde e, se tiver, um run vermelho antigo. "O pipeline falha de verdade" é um critério explícito.

---

### Slide 11 — Testes

**No slide**
| Nível | Ferramenta | O que prova |
|---|---|---|
| Unitário | Jest | regras de auth, usuários, domínios, SSRF |
| E2E | Supertest | `/health`, fluxo HTTP, verificação de e-mail |
| Integração | Compose + Postgres/Redis | migrations, login, JWT, binários |
| Pós-deploy | `curl` | URL pública, HTTPS, health |

**Fala (Aecio09 ou JeanLucas05, 45 s)**
> "A pirâmide tem quatro níveis. O unitário cobre as regras que não podem regredir: autorização, validação de URL, SSRF, verificação de domínio. O E2E sobe o módulo HTTP e testa o contrato. A integração é a parte mais valiosa: ela usa a imagem que vai para produção e um banco real. E o pós-deploy prova que o que subiu está respondendo na URL pública. Não é só 'passou no mock'."

**Números:** se tiver cobertura, cite; se não, diga "a suíte cobre os módulos críticos" e não invente percentual.

---

### Slide 12 — Deploy na nuvem

**No slide**
- Backend: Render (Docker, `healthCheckPath: /health`, região Virginia).
- Front: Vercel (HTTPS gerenciado).
- Banco: Supabase (Postgres gerenciado).
- Fila: Redis gerenciado.
- HTTPS: certificado automático do provedor; HTTP → HTTPS.
- Rollback: redeploy da tag `sha` anterior; Render mantém histórico.

**Fala (Aecio09, 45 s)**
> "A escolha foi PaaS para não gastar o tempo do projeto administrando servidor. O Render constrói a imagem, roda o healthcheck e faz o deploy; a Vercel faz o mesmo para o front. O HTTPS é automático, com renovação de certificado. O custo disso é menos controle: não temos SSH na máquina. Se fosse uma VM, o pipeline entraria por SSH e rodaria `docker compose pull && up -d`, com firewall liberando só 22, 80 e 443."

**Segredos (apenas nomes):** `RENDER_DEPLOY_HOOK_URL`, `PROD_API_URL`, `GITHUB_TOKEN`; no Render: `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `BREVO_API_KEY`, etc.

---

### Slide 13 — Monitoramento

**No slide**
- Prometheus coleta `/metrics` do back e métricas dos containers.
- Grafana com dashboard: requisições/s, latência p95, erros 5xx, CPU, memória, fila.
- Alertas: healthcheck falhando, 5xx acima de X%, fila crescendo.
- Acesso ao Grafana via `/grafana` no Nginx, com senha em variável de ambiente.
- Logs: stdout/stderr no Render; `audit_logs` no banco.

**Fala (Aecio09, 60 s)**
> "Monitoramento não é só 'tem um Grafana bonito'. O Prometheus coleta métricas da aplicação e dos containers; o Grafana mostra a saúde em tempo real. O painel que mais importa tem quatro sinais: disponibilidade, latência, taxa de erro e fila. Se a fila cresce e a latência sobe, o problema não é o front. O acesso é protegido: o Grafana não fica aberto sem senha, e a senha vem do `.env`, fora do Git."

**Se não implementou:** este é o ponto que limita a nota a 9,0. Se não der tempo de implementar, seja honesto e mostre o que existe (métricas do Render, logs, healthcheck) como "observabilidade atual"; mas não chame isso de Prometheus/Grafana.

---

### Slide 14 — Segurança da aplicação e da entrega

**No slide**
- JWT + refresh token; bcrypt para senha.
- CORS por allowlist, com normalização de origem.
- Anti-SSRF: bloqueio de IP privado/loopback, validação de protocolo e DNS.
- Rate limit por IP no `POST /scans`.
- Sanitização de evidências (tokens/senhas mascarados).
- Segredos fora do Git; `.env.example` sem valores reais.
- Imagens com versão fixa e usuário comum.
- `trust proxy` para IP real atrás do proxy.

**Fala (p0ulofer, 60 s)**
> "Três controles merecem destaque. Primeiro, o anti-SSRF: o usuário não pode mandar o scanner para `localhost` ou para a rede interna; a URL é validada e o DNS é resolvido com pinning. Segundo, o CORS: a origem é normalizada com `new URL`, então barra final, path e caixa não burlam a allowlist. Terceiro, os segredos: nada de `.env` no Git; o `.env.example` é só template, e o pipeline usa GitHub Secrets. A imagem roda com usuário comum, então um comprometimento do processo não é root no container."

---

### Slide 15 — Problemas reais (o slide que mais rende)

**No slide**
| Problema | Sintoma | Solução |
|---|---|---|
| OOM e processos zumbis no Render Free | scan derrubava o container; `ffuf`/`httpx` ficavam órfãos | `tini` como PID 1, `--max-old-space-size=256`, `GOMEMLIMIT`, `SIGTERM` → `SIGKILL` |
| SMTP bloqueado no Render Free | e-mail de verificação não saía | troca para API HTTPS do Brevo na 443 |
| CORS intermitente | front em produção recebia erro de origem | `normalizeOrigin` com `new URL().origin` |
| CRLF em scripts | entrypoint quebrava no Alpine | `.gitattributes` com `eol=lf` |

**Fala (cada integrante conta um caso, 90 s no total)**
> "Nem tudo funcionou de primeira. O caso mais caro foi o OOM: o scan rodava `ffuf` e `httpx` junto com o Node e estourava os 512 MB do plano free. A gente colocou `tini`, limitou o heap, limitou o Go e passou a matar o grupo de processos no cancelamento. O segundo foi o SMTP: o Render bloqueia as portas 25/465/587, então trocamos por API HTTPS do Brevo. O terceiro foi CORS: a URL tinha barra final e o navegador mandava sem; a normalização resolveu. Esses três estão documentados no ADM.md com os commits."

**Dica:** mostre o hash do commit e o trecho do código. Isso prova que foi real.

---

### Slide 16 — Decisões e trade-offs

**No slide**
- **NestJS**: modularidade, DI, validação, Swagger.
- **Next.js**: SSR/SEO na landing, app router, i18n.
- **Postgres**: relacional, migrations, integridade.
- **Redis/BullMQ**: scan assíncrono, retry, cancelamento.
- **Docker/Compose**: paridade dev/prod.
- **PaaS**: velocidade e HTTPS; menos controle.
- **O que faríamos diferente**: separar API e workers; Prometheus/OpenTelemetry; rate limit distribuído; WAF.

**Fala (JeanLucas05, 60 s)**
> "As escolhas foram guiadas pelo problema. Scan é uma tarefa longa e falha; por isso a fila. O domínio é relacional e tem histórico; por isso Postgres e migrations. O front precisa de SEO e i18n; por isso Next. O maior trade-off foi rodar API e workers no mesmo container para caber no plano free: economiza dinheiro, mas compete por CPU e memória. Se o projeto crescesse, a primeira mudança seria separar os workers."

---

### Slide 17 — Processo do trio

**No slide**
- 3 donos de camada:
  - p0ulofer: produto, front/back, segurança.
  - JeanLucas05: banco, usuários, testes.
  - Aecio09: CI/CD, containers, deploy.
- PRs com revisão cruzada (mínimo 5).
- Commits dos 3 integrantes.
- Tag `v1.0` no commit entregue.
- Issues/ADRs documentando decisões.

**Fala (todos, 45 s)**
> "A divisão foi por camada, mas o fluxo foi compartilhado: branch, PR, revisão de outra pessoa, merge na main. O pipeline é o mesmo para todos. A tag `v1.0` marca exatamente o que estamos apresentando."

**Atenção:** hoje o repositório tem 3 PRs e 3 autores. Para atender ao R8, crie mais 2 PRs com revisão cruzada antes da entrega. Um PR por integrante que ainda não tem PR é o caminho mais natural.

---

### Slide 18 — Fechamento

**No slide**
- Aplicação: `https://<URL-real-em-HTTPS>`
- Monitoramento: `https://<URL-real>/grafana`
- Repositório: `https://github.com/<org>/<repo>`
- Tag: `v1.0`
- Obrigado! Perguntas?

**Fala (p0ulofer, 20 s)**
> "Está tudo no repositório, com a tag v1.0. A aplicação está no ar em HTTPS e o painel de monitoramento está disponível. Obrigado; estamos à disposição para as perguntas."

**Visual:** QR code para o repositório e para a aplicação.

---

### Slide 19 — Demo ao vivo (divisor)

**No slide**
1. Ambiente de desenvolvimento: alteração instantânea.
2. Commit + pipeline: testes, imagem, integração, deploy.
3. URL pública em HTTPS atualizada.
4. Painel de monitoramento.

**Fala (Aecio09, 10 s)**
> "Agora vamos mostrar o fluxo completo, do arquivo local até a URL pública."

---

## 4. Roteiro da demo ao vivo

### Preparação (5 minutos antes)

- [ ] `docker compose ps` com todos os serviços `healthy`.
- [ ] Backend de produção acordado: `curl https://<api>/health` (Render free dorme; faça isso 2 min antes).
- [ ] Abas abertas: aplicação, GitHub Actions, Grafana, terminal.
- [ ] Alteração pequena já preparada (ex.: texto do rodapé ou badge de versão).
- [ ] Plano B: gravação de tela de 60 s e prints do pipeline, caso a internet falhe.
- [ ] Fonte do terminal aumentada; histórico limpo; sem `.env` visível.

### Passo 1 — Desenvolvimento com alteração instantânea (60 s)

```bash
docker compose -f compose.yaml -f compose.dev.yaml up -d
docker compose ps
curl -s http://localhost/api/health
```

- Abra `http://localhost:3000`.
- Edite um texto visível no front e salve.
- Mostre o navegador atualizando sem rebuild.
- Se possível, edite uma resposta do back e mostre o `start:dev` recarregando.

**Fala:**
> "Em desenvolvimento, o código está montado em volume. Eu salvo e o container recarrega. Não tem `docker build` a cada alteração."

### Passo 2 — Commit e pipeline (90 s)

```bash
git switch -c demo/pipeline
git add <arquivo>
git commit -m "demo: altera texto da home para validar pipeline"
git push -u origin demo/pipeline
```

- Abra o PR no GitHub.
- Mostre o job `test` rodando; depois `build`.
- Merge na `main`.
- Mostre `integration` → `deploy` → `post-deploy-test`.

**Fala:**
> "O PR valida sem publicar. Quando entra na main, a imagem ganha a tag do SHA, o teste de integração sobe Postgres e Redis reais, o deploy é disparado e o smoke test valida a URL pública. Se qualquer etapa falhar, o deploy não acontece."

**Se o deploy demorar:** narre o que está acontecendo e mostre os logs do job de integração; não fique em silêncio.

### Passo 3 — Produção em HTTPS (45 s)

```bash
curl -I http://<dominio>        # 301 Location: https://...
curl -s https://<dominio>/api/health
```

- Abra `https://<dominio>` e mostre a alteração publicada.
- Mostre o cadeado/certificado.

**Fala:**
> "O HTTP devolve 301 para HTTPS. A página que estava no commit já está no ar, com o certificado válido."

### Passo 4 — Monitoramento (45 s)

- Abra `https://<dominio>/grafana`.
- Mostre o painel: requisições, latência, erros, CPU/memória.
- Faça uma requisição e mostre o gráfico reagindo (se o dashboard for em tempo real).

**Fala:**
> "Este é o mesmo ambiente, visto por dentro. O painel mostra disponibilidade, latência e erros. O Grafana exige login; a senha está no `.env`, fora do Git."

### Se algo falhar

- Não tente consertar ao vivo por mais de 30 s.
- Diga o que falhou, mostre o log e explique como o pipeline detectou.
- Use o plano B (gravação/prints) e siga.
- Uma falha explicada com calma pode valer mais que uma demo perfeita.

---

## 5. Perguntas prováveis e respostas

### 1. "Por que Nginx se vocês usam Render/Vercel?"

**Resposta:** "O Nginx é a entrada única do ambiente containerizado: ele centraliza TLS, roteamento por path, headers e limite de corpo. Em produção PaaS, o proxy gerenciado faz a terminação TLS; a lógica de roteamento é equivalente. Se migrarmos para uma VM, o Nginx já está pronto para assumir 80/443."

> Se não houver Nginx no fluxo de produção, seja honesto: "no estado atual, o proxy do PaaS substitui o Nginx; a evolução é colocar o Nginx na frente para ter controle de headers e WAF."

### 2. "Como funciona o redirecionamento HTTP → HTTPS?"

"O Nginx tem um `server` na 80 que devolve `301 https://$host$request_uri`. No PaaS, o provedor faz o mesmo na borda e renova o certificado. O `X-Forwarded-Proto` é repassado para o backend, que confia no primeiro proxy (`trust proxy = 1`)."

### 3. "Onde estão os segredos?"

"No `.env` local, que está no `.gitignore`; no GitHub Secrets para o pipeline; e nas variáveis de ambiente do Render/Vercel. O `.env.example` não tem valor real. Nenhuma imagem é construída com segredo."

### 4. "Como o banco persiste?"

"Postgres com volume nomeado `postgres_data`. Derrubar o container não apaga o volume. As migrations rodam no boot e o `synchronize` fica desligado em produção. Em produção usamos Supabase, que tem backup e persistência gerenciados."

### 5. "O pipeline falha de verdade?"

"Sim. Os jobs usam `set -euo pipefail`, e o deploy depende de `test`, `build` e `integration`. O smoke test pós-deploy falha se `/health` não responder `ok` ou se a rota protegida não devolver 401. Já tivemos runs vermelhos por lint e por teste de integração."

### 6. "Como faz rollback?"

"Cada imagem tem tag `sha-<commit>`. Para voltar, basta apontar o deploy para a tag anterior; no Render, o histórico de deploys permite redeploy. O banco exige cuidado: migrations destrutivas precisam ser compatíveis com a versão anterior."

### 7. "O que o Prometheus coleta?"

"Depende da instrumentação: no mínimo, métricas do backend (`/metrics` com `prom-client`), dos containers (cAdvisor/node-exporter) e do Nginx. O Grafana monta painéis de requisições/s, latência p95, 5xx, CPU, memória e fila. Alertas disparam quando o healthcheck falha ou a taxa de erro passa do limite."

### 8. "Como vocês protegem contra SSRF?"

"Validamos protocolo, host e credenciais; resolvemos DNS e bloqueamos IPs privados/loopback; fazemos pinning do IP resolvido para evitar rebinding. Em produção, `ALLOW_PRIVATE_URLS=false`. A verificação de posse do domínio reduz o abuso."

### 9. "Como escala?"

"Front e back são stateless; a fila Redis permite mais workers. O banco usa pool de conexões. O rate limit atual é em memória por instância; para múltiplas réplicas, migraríamos para Redis. O próximo passo é separar API e workers em deployments distintos."

### 10. "Por que TypeORM e não Prisma?"

"O projeto já tinha TypeORM com migrations e entidades; a troca não trazia ganho proporcional. O importante é o schema ser versionado e o `synchronize` estar desligado em produção."

### 11. "Por que Redis?"

"O scan é uma tarefa longa, com timeout e cancelamento. O BullMQ dá fila, retry, concorrência e estado. Sem Redis, a requisição HTTP ficaria presa esperando o scanner."

### 12. "A imagem é enxuta? Quanto pesa?"

"O runtime é `node:20-alpine`, sem devDependencies, com `npm ci --omit=dev`. O build fica em um estágio separado. O backend leva os binários de scan, então não é a menor imagem possível; a alternativa seria uma imagem separada para os workers."

### 13. "Como testam o front?"

"Hoje o front tem lint e build; o pipeline principal é do backend. O próximo passo é um job de lint/build do front e um E2E com Playwright. O build já quebra se o TypeScript ou o Next falhar."

> Se implementar o job do front, cite. Se não, seja honesto.

### 14. "O que fariam diferente?"

"Separar API e workers; adicionar Prometheus/OpenTelemetry e alertas; rate limit distribuído; um proxy/WAF dedicado; e um monorepo único com o Compose de produção. O maior aprendizado foi que observabilidade e separação de ambientes não são 'extras': são o que permite dormir depois do deploy."

### 15. "Quanto custa e como limpa?"

"Render free, Supabase free, Redis free, Vercel Hobby, Brevo free e GHCR. O que consome cota é o tempo de runner, o armazenamento de imagens e o banco. Para limpar: `docker compose down -v` local; suspender ou deletar os serviços no Render/Supabase/Vercel; remover tags antigas no GHCR."

---

## 6. Checklist da véspera

### Repositório e entrega

- [ ] Um único repositório (ou link claro para os dois) com front, back, infra e workflows.
- [ ] README raiz com as 17 seções, na ordem do guia.
- [ ] `README` com a URL real de HTTPS e a URL do monitoramento.
- [ ] `.env` fora do Git; `.env.example` sem valores reais.
- [ ] Tag `v1.0` criada e publicada (`git push origin v1.0`).
- [ ] 5+ PRs mergeados, com pelo menos uma revisão de outro integrante em cada.
- [ ] Commits dos 3 integrantes.
- [ ] Repositório público ou professor convidado.

### Infra

- [ ] Front, back, banco e Nginx em containers separados.
- [ ] Nginx como única porta pública; `/`, `/api`, `/grafana`.
- [ ] HTTP → HTTPS com 301.
- [ ] `USER` comum e `HEALTHCHECK` em todos os Dockerfiles.
- [ ] `.dockerignore` em front e back.
- [ ] Compose dev e prod separados; prod sem `build`, com imagens do GHCR.
- [ ] Postgres com volume; Redis com volume.
- [ ] `depends_on` com `service_healthy`.
- [ ] Prometheus + Grafana com senha via `.env`.
- [ ] URLs públicas testadas de fora da rede.

### Apresentação

- [ ] Slides com fonte grande e pouco texto.
- [ ] Demo ensaiada com cronômetro.
- [ ] Plano B gravado.
- [ ] Cada integrante sabe explicar o projeto inteiro.
- [ ] Ninguém lê o slide; o slide é apoio.
- [ ] Tempo total ≤ 20 min.

---

## 7. Frases de segurança para usar na apresentação

Use quando a resposta for "ainda não temos":

- "Este é o estado atual; o próximo passo é X, e o motivo é Y."
- "A escolha foi um trade-off: ganhamos velocidade no deploy, perdemos controle de X."
- "O requisito pede A; hoje temos B, que resolve o mesmo problema por outro caminho. A diferença é Z."
- "Não vou afirmar que está pronto se não está; posso mostrar o que já funciona e o que falta."

Evite:

- "Está tudo implementado" (se não estiver).
- "O Grafana está no ar" (se não estiver).
- "Temos 5 PRs" (se o GitHub mostrar 3).
- "A URL é quacksec.com" (se o DNS não resolver).

---

## 8. Versão enxuta (se o tempo for 10 minutos)

Corte os slides 2, 8, 11 e 16 e mantenha:

1. Capa
2. O problema
3. A solução
4. Produto (screenshot)
5. Arquitetura
6. Dockerfiles
7. Compose dev/prod
8. Nginx/HTTPS
9. Pipeline
10. Deploy
11. Monitoramento
12. Problemas reais
13. Processo
14. Fechamento

Demo: apenas os passos 2 (pipeline) e 3 (URL pública). Deixe a alteração instantânea para o fim, se sobrar tempo.
