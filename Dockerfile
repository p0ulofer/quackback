# ── Stage 1: build do app NestJS ─────────────────────────────────────────
FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# ── Stage 2: runtime com ferramentas de scan ─────────────────────────────
FROM node:22-alpine

WORKDIR /app

# Dependências das ferramentas + ferramentas de script.
# Todo download de rede roda com `timeout` para falhar rápido em redes instáveis,
# em vez de ficar reconectando e consumindo GB de disco (ver plano-de-implementacao3.md).
# O SecLists NÃO é clonado aqui — fica no volume externo /wordlists (ver scripts/populate-wordlists.sh).
RUN apk add --no-cache bash coreutils git perl openssl ca-certificates procps \
      nikto dcron curl unzip \
      perl-json perl-xml-writer perl-libwww perl-http-message \
      perl-net-ssleay perl-io-socket-ssl && \
    timeout 120 git clone --depth 1 https://github.com/drwetter/testssl.sh /opt/testssl && \
    chmod +x /opt/testssl/testssl.sh

# Wordlist mínima embutida como fallback (poucos KB) — usada quando o volume /wordlist não está montado.
COPY assets/fallback-wordlist.txt /opt/wordlists/fallback.txt

# Binários versionados no repositório (backend/tools) — ver tools/README.md.
# Nada é compilado (go install) nem baixado no build: apenas COPY.
# Atualizar versão é ação manual e intencional via scripts/download-tools.sh.
# COPY tools/ffuf tools/nuclei tools/httpx /usr/local/bin/
# RUN chmod +x /usr/local/bin/ffuf /usr/local/bin/nuclei /usr/local/bin/httpx

ENV FFUF_BIN=ffuf \
    NUCLEI_BIN=nuclei \
    HTTPX_BIN=httpx \
    NIKTO_BIN=/usr/bin/nikto.pl \
    TESTSSL_BIN=/opt/testssl/testssl.sh \
    SECLISTS_DIR=/wordlist \
    FALLBACK_WORDLIST=/opt/wordlists/fallback.txt

# Templates do Nuclei NÃO são baixados no build (seria download a cada build).
# O entrypoint baixa no PRIMEIRO boot (com timeout) e o cron atualiza diariamente
# às 03:00 (novas CVEs sem rebuild). Também roda manualmente via `npm run nuclei:update`
# (scripts/update-nuclei-templates.sh).
RUN mkdir -p /var/log && \
    printf '0 3 * * * timeout 300 /usr/local/bin/nuclei -update-templates > /var/log/nuclei-update.log 2>&1\n' \
      > /etc/crontabs/root

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

COPY package*.json ./
RUN npm ci --only=production

COPY --from=builder /app/dist ./dist

ENV NODE_ENV=production PORT=3001
EXPOSE 3001

CMD ["docker-entrypoint.sh"]