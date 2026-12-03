#!/bin/sh
# One-shot: creates a local CA and a server certificate for PUBLIC_HOST, localhost and the
# internal service names. Idempotent: does nothing while the certificate matches the host.
#
# Outputs in $CERTS_DIR (default /certs):
#   ca.crt      public CA certificate (import into the browser)
#   server.crt  server certificate (nginx, vault)
#   server.key  key readable by the nginx group (gid 101)   — mode 640
#   vault.key   key owned by the vault user (uid 100)        — mode 600
#   host.txt    host the certificate was issued for
set -eu

CERTS_DIR="${CERTS_DIR:-/certs}"
PUBLIC_HOST="${PUBLIC_HOST:-localhost}"
NGINX_GID="${NGINX_GID:-101}"
VAULT_UID="${VAULT_UID:-100}"
VAULT_GID="${VAULT_GID:-1000}"

case "$PUBLIC_HOST" in
  *[!A-Za-z0-9.:-]*|'') echo "gen-certs: invalid PUBLIC_HOST '$PUBLIC_HOST'" >&2; exit 1 ;;
esac

cd "$CERTS_DIR"

if [ -f server.crt ] && [ -f server.key ] && [ -f vault.key ] && [ -f ca.crt ] \
   && [ "$(cat host.txt 2>/dev/null)" = "$PUBLIC_HOST" ] \
   && openssl x509 -checkend 2592000 -noout -in server.crt >/dev/null 2>&1; then
  echo "gen-certs: certificate for $PUBLIC_HOST is up to date"
  exit 0
fi

if echo "$PUBLIC_HOST" | grep -Eq '^[0-9]+(\.[0-9]+){3}$|:'; then
  host_san="IP:$PUBLIC_HOST"
else
  host_san="DNS:$PUBLIC_HOST"
fi

umask 077
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

openssl req -x509 -newkey rsa:4096 -nodes -days 3650 -sha256 \
  -subj "/CN=FlagHub Local CA" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -keyout "$tmp/ca.key" -out "$tmp/ca.crt" 2>/dev/null

cat >"$tmp/ext.cnf" <<EXT
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:localhost,DNS:vault,DNS:waf,DNS:api,IP:127.0.0.1,$host_san
EXT

openssl req -newkey rsa:2048 -nodes -subj "/CN=$PUBLIC_HOST" \
  -keyout "$tmp/server.key" -out "$tmp/server.csr" 2>/dev/null
# 825 days: maximum lifetime accepted by Apple/Chrome for locally trusted certs.
openssl x509 -req -sha256 -days 825 -in "$tmp/server.csr" \
  -CA "$tmp/ca.crt" -CAkey "$tmp/ca.key" -CAcreateserial \
  -extfile "$tmp/ext.cnf" -out "$tmp/server.crt" 2>/dev/null

cp "$tmp/server.key" "$tmp/vault.key"
mv "$tmp/ca.crt" "$tmp/server.crt" "$tmp/server.key" "$tmp/vault.key" .
echo "$PUBLIC_HOST" > host.txt

chmod 644 ca.crt server.crt host.txt
chmod 640 server.key
chmod 600 vault.key
chown "0:$NGINX_GID" server.key 2>/dev/null || true
chown "$VAULT_UID:$VAULT_GID" vault.key 2>/dev/null || true
# The CA private key is discarded: nobody can mint further certificates with this CA.
echo "gen-certs: issued certificate for $PUBLIC_HOST"
