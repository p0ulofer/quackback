# syntax=docker/dockerfile:1

# ── Stage 1: binários das ferramentas de scan (ffuf, httpx) ───────────────
# Deve vir ANTES do COPY do código: o download só refaz se este script mudar.
FROM alpine:3.20 AS tools

RUN apk add --no-cache curl unzip

COPY scripts/download-tools.sh /usr/local/bin/download-tools.sh

ARG TARGETARCH=amd64
RUN mkdir -p /opt/tools && \
    TOOLS_ARCH=${TARGETARCH} TOOLS_DIR=/opt/tools sh /usr/local/bin/download-tools.sh

# ── Stage 2: build do NestJS ─────────────────────────────────────────────
FROM node:20-alpine AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# ── Stage 3: imagem final de runtime ─────────────────────────────────────
FROM node:20-alpine

WORKDIR /app

# tini: PID 1 que coleta os filhos (spawn das ferramentas é detached) —
# evita zumbis/órfãos após cancelamentos e timeouts.
RUN apk add --no-cache tini

# Heap do Node limitado conforme medição (heap real ~45MB, RSS ~110MB).
ENV NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=256

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY --from=tools /opt/tools/ /opt/tools/
COPY wordlist /wordlist
COPY assets/fallback-wordlist.txt /opt/wordlists/fallback.txt

# O código procura os binários pelo nome (ffuf, httpx) via PATH.
ENV PATH="/opt/tools:${PATH}" \
    SECLISTS_DIR=/wordlist \
    FALLBACK_WORDLIST=/opt/wordlists/fallback.txt

EXPOSE 3001

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh", "-c", "npm run db:migrate && node dist/main.js"]
