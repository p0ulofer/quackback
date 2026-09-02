#!/bin/sh
# Entrypoint do container do worker.
# - Baixa os templates do Nuclei no PRIMEIRO boot (com timeout), se ausentes.
#   NUNCA no build da imagem — cada build faria o download de novo
#   (lento + consumo de disco em redes instáveis, ver plano-de-implementacao3.md).
# - Inicia o cron diário de atualização dos templates (03:00).
# - Sobe o app.
set -e

# NUCLEI_BIN="${NUCLEI_BIN:-nuclei}"
# Diretório dos templates instalados pelo nuclei (v3: $HOME/nuclei-templates).
# ATENÇÃO: não usar ~/.config/nuclei/.templates-config.json como marcador —
# o próprio `nuclei -version` cria esse arquivo (vazio), mascarando a ausência.
# TEMPLATES_DIR="${NUCLEI_TEMPLATES_DIR:-$HOME/nuclei-templates}"

# if ! "$NUCLEI_BIN" -version >/dev/null 2>&1; then
#   echo "[entrypoint] Nuclei indisponível — seguindo sem templates."
# else
#   HAS_TEMPLATES="$(find "$TEMPLATES_DIR" -type f \( -name '*.yaml' -o -name '*.yml' \) 2>/dev/null | head -1)"
#   if [ -z "$HAS_TEMPLATES" ]; then
#     echo "[entrypoint] Templates do Nuclei ausentes — baixando (timeout 300s)..."
#     timeout 300 "$NUCLEI_BIN" -update-templates || \
#       echo "[entrypoint] aviso: download inicial dos templates falhou — o cron de 03:00 tentará novamente."
#   else
#     echo "[entrypoint] Templates do Nuclei já presentes."
#   fi
# fi

# crond -b -l 8

exec node dist/main.js