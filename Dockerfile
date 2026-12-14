# syntax=docker/dockerfile:1

# ── Stage 1: binários das ferramentas de scan (ffuf, httpx) ───────────────
# Deve vir ANTES do COPY do código: o download só refaz se este script mudar.
FROM alpine:3.20 AS tools

RUN apk add --no-cache curl unzip

COPY scripts/download-tools.sh /usr/local/bin/download-tools.sh

ARG TARGETARCH=amd64
RUN mkdir -p /opt/tools && \
    TOOLS_ARCH=${TARGETARCH} TOOLS_DIR=/opt/tools sh /usr/local/bin/download-tools.sh

# ── Stage 2: build do NestJS (com devDependencies) ───────────────────────
FROM node:20.19.0-alpine3.21 AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# ── Stage 3: desenvolvimento (hot reload, usado pelo compose.dev.yaml) ───
FROM build AS dev

ENV NODE_ENV=development
EXPOSE 3001
CMD ["npm", "run", "start:dev"]

# ── Stage 4: imagem final de runtime ─────────────────────────────────────
FROM node:20.19.0-alpine3.21 AS runtime

WORKDIR /app

# tini: PID 1 que coleta os filhos (spawn das ferramentas é detached) —
# evita zumbis/órfãos após cancelamentos e timeouts.
RUN apk add --no-cache tini

# Heap do Node limitado conforme medição (heap real ~45MB, RSS ~110MB).
ENV NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=256

COPY --chown=node:node package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=node:node --from=build /app/dist ./dist
COPY --chown=node:node --from=tools /opt/tools/ /opt/tools/
COPY --chown=node:node wordlist /wordlist
COPY --chown=node:node assets/fallback-wordlist.txt /opt/wordlists/fallback.txt

# O código procura os binários pelo nome (ffuf, httpx) via PATH.
ENV PATH="/opt/tools:${PATH}" \
    SECLISTS_DIR=/wordlist \
    FALLBACK_WORDLIST=/opt/wordlists/fallback.txt

EXPOSE 3001

# Roda como usuário comum (nunca root em produção).
USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3001/health >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh", "-c", "npm run db:migrate && node dist/main.js"]
