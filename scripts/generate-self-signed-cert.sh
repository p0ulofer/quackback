#!/bin/sh
# Gera um certificado autoassinado para o Compose de produção local.
# Para um domínio real, use Let's Encrypt (certbot) e substitua os arquivos.
set -eu

DOMAIN="${DOMAIN:-localhost}"
OUT_DIR="${OUT_DIR:-nginx/certs}"

mkdir -p "$OUT_DIR"

if [ -f "$OUT_DIR/fullchain.pem" ] && [ -f "$OUT_DIR/privkey.pem" ]; then
  echo "Certificado já existe em $OUT_DIR (nada a fazer)."
  exit 0
fi

openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
  -keyout "$OUT_DIR/privkey.pem" \
  -out "$OUT_DIR/fullchain.pem" \
  -subj "/CN=${DOMAIN}" \
  -addext "subjectAltName=DNS:${DOMAIN},DNS:localhost,IP:127.0.0.1"

chmod 600 "$OUT_DIR/privkey.pem"
echo "Certificado autoassinado gerado em $OUT_DIR (CN=${DOMAIN})."
