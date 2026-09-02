#!/bin/sh
# Atualiza as wordlists em backend/wordlist/ a partir do SecLists.
# Os arquivos usados pelo projeto ficam committed em backend/wordlist/
# (quickhits.txt, raft-medium-directories.txt).
#
# Uso:
#   sh backend/scripts/populate-wordlists.sh          # atualiza em backend/wordlist/
#   sh backend/scripts/populate-wordlists.sh /tmp/wl  # atualiza em diretório customizado
set -e

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
DEST="${1:-$SCRIPT_DIR/../wordlist}"
DEST="$(CDPATH= cd -- "$DEST" 2>/dev/null && pwd || echo "$DEST")"

SECLISTS_REPO="${SECLISTS_REPO:-https://github.com/danielmiessler/SecLists}"
CLONE_TIMEOUT="${CLONE_TIMEOUT:-300}"

echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Clonando SecLists temporariamente (timeout ${CLONE_TIMEOUT}s)..."
TMP_CLONE="$(mktemp -d)"
trap 'rm -rf "$TMP_CLONE"' EXIT
timeout "$CLONE_TIMEOUT" git clone --depth 1 "$SECLISTS_REPO" "$TMP_CLONE/seclists"

# Copia apenas os arquivos usados pelo projeto
for f in "Discovery/Web-Content/quickhits.txt" "Discovery/Web-Content/raft-medium-directories.txt"; do
  BASENAME="$(basename "$f")"
  if [ -f "$TMP_CLONE/seclists/$f" ]; then
    cp "$TMP_CLONE/seclists/$f" "$DEST/$BASENAME"
    echo "  copiado: $BASENAME"
  else
    echo "  [aviso] $f não encontrado no SecLists"
  fi
done

rm -rf "$TMP_CLONE"
echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Wordlists atualizadas em $DEST."
