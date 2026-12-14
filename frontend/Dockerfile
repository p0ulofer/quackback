# syntax=docker/dockerfile:1

# ── Dependências (cache de camada) ────────────────────────────────────────
FROM node:22.19.0-alpine3.21 AS deps

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ── Desenvolvimento (hot reload, usado pelo compose.dev.yaml) ─────────────
FROM node:22.19.0-alpine3.21 AS dev

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev"]

# ── Build de produção (standalone) ────────────────────────────────────────
FROM node:22.19.0-alpine3.21 AS build

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# A URL é pública (vai para o browser). "/api" usa o proxy same-origin.
ARG NEXT_PUBLIC_API_URL=/api
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}

RUN npm run build

# ── Runtime enxuto ────────────────────────────────────────────────────────
FROM node:22.19.0-alpine3.21 AS runner

WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN addgroup -S -g 1001 nodejs && adduser -S -u 1001 -G nodejs nextjs

COPY --from=build /app/public ./public
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/ >/dev/null 2>&1 || exit 1

CMD ["node", "server.js"]
