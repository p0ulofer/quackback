#!/bin/sh
# Baixa os binários compilados (ffuf, httpx) das releases oficiais no GitHub
# para <repo>/tools — usados pelo estágio `tools` do Dockerfile.
# Os binários NÃO são versionados (tools/* está no .gitignore): este script
# roda dentro do build da imagem e baixa tudo do zero.
#
# Versões pinadas de propósito: atualizar ferramenta é ação manual e intencional
# (alterar a versão abaixo e fazer push — o próximo build da imagem usa a nova).
#
# Uso:
#   sh scripts/download-tools.sh                    # linux/amd64 (produção/CI)
#   TOOLS_ARCH=arm64 sh scripts/download-tools.sh   # máquina Apple Silicon
#
# Binários verificados por checksum SHA-256 da própria release antes de extrair.
set -e

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
TOOLS_DIR="${TOOLS_DIR:-$SCRIPT_DIR/../tools}"
ARCH="${TOOLS_ARCH:-amd64}"
OS="${TOOLS_OS:-linux}"

# ── Versões pinadas (atualizar manualmente) ────────────────────────────────
FFUF_VERSION="${FFUF_VERSION:-2.2.1}"
HTTPX_VERSION="${HTTPX_VERSION:-1.10.0}"

DOWNLOAD_TIMEOUT="${DOWNLOAD_TIMEOUT:-300}"

mkdir -p "$TOOLS_DIR"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

fetch_verify() {
  name="$1"; url="$2"; checksums_url="$3"; remote_file="$4"; local_file="$5"
  echo "[download-tools] Baixando $name ($OS/$ARCH)..."
  timeout "$DOWNLOAD_TIMEOUT" curl -sL -o "$TMP/$local_file" "$url"
  echo "[download-tools] Verificando checksum SHA-256..."
  expected="$(timeout "$DOWNLOAD_TIMEOUT" curl -sL "$checksums_url" | awk -v f="$remote_file" '$2 == f { print $1 }')"
  if [ -z "$expected" ]; then
    echo "[download-tools] ERRO: checksum não encontrado para $remote_file" >&2
    exit 1
  fi
  actual="$(sha256sum "$TMP/$local_file" | awk '{ print $1 }')"
  if [ "$actual" != "$expected" ]; then
    echo "[download-tools] ERRO: checksum inválido para $remote_file (esperado $expected, obtido $actual)" >&2
    exit 1
  fi
}

# ffuf (tar.gz)
fetch_verify "ffuf v$FFUF_VERSION" \
  "https://github.com/ffuf/ffuf/releases/download/v${FFUF_VERSION}/ffuf_${FFUF_VERSION}_${OS}_${ARCH}.tar.gz" \
  "https://github.com/ffuf/ffuf/releases/download/v${FFUF_VERSION}/ffuf_${FFUF_VERSION}_checksums.txt" \
  "ffuf_${FFUF_VERSION}_${OS}_${ARCH}.tar.gz" \
  "ffuf.tar.gz"
tar -xzf "$TMP/ffuf.tar.gz" -C "$TMP" ffuf

# httpx (zip)
fetch_verify "httpx v$HTTPX_VERSION" \
  "https://github.com/projectdiscovery/httpx/releases/download/v${HTTPX_VERSION}/httpx_${HTTPX_VERSION}_${OS}_${ARCH}.zip" \
  "https://github.com/projectdiscovery/httpx/releases/download/v${HTTPX_VERSION}/httpx_${HTTPX_VERSION}_checksums.txt" \
  "httpx_${HTTPX_VERSION}_${OS}_${ARCH}.zip" \
  "httpx.zip"
unzip -o -q "$TMP/httpx.zip" -d "$TMP" httpx

chmod +x "$TMP/ffuf" "$TMP/httpx"
cp "$TMP/ffuf" "$TMP/httpx" "$TOOLS_DIR/"

echo "[download-tools] Pronto. Binários em $TOOLS_DIR (${OS}/${ARCH}):"
ls -lh "$TOOLS_DIR" | grep -E "ffuf|httpx"
echo "[download-tools] Não commitar estes binários — eles são ignorados pelo git."
