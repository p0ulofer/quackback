#!/bin/sh
# Atualiza os templates do Nuclei (novas CVEs/templates são adicionados com frequência).
# Uso: npm run nuclei:update  |  cron diário no container (03:00, ver Dockerfile)
set -e

NUCLEI_BIN="${NUCLEI_BIN:-nuclei}"
# Timeout (s) para não pendurar o job em redes instáveis
UPDATE_TIMEOUT="${UPDATE_TIMEOUT:-300}"

echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Atualizando templates do Nuclei..."
timeout "$UPDATE_TIMEOUT" "$NUCLEI_BIN" -update-templates
echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Templates atualizados."