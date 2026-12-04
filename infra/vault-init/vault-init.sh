#!/bin/sh
# One-shot, idempotent Vault bootstrap:
#   init (1 share, local only) → unseal → engines → secrets → policies → AppRoles → files.
# Safe to run on every `./flaghub up`: existing secrets and AppRole secret_ids are kept.
set -eu

KEYS_DIR="${KEYS_DIR:-/vault-keys}"
KEYS="$KEYS_DIR/init.json"
POLICIES_DIR="${POLICIES_DIR:-/policies}"
BOOTSTRAP_DIR="${BOOTSTRAP_DIR:-/bootstrap}"
APPROLE_DIR="${APPROLE_DIR:-/approle}"
SERVICES="api orchestrator terminal-gateway"

log() { echo "vault-init: $*"; }
die() { echo "vault-init: ERROR: $*" >&2; exit 1; }

: "${ADMIN_PASSWORD:?ADMIN_PASSWORD is required}"
: "${ADMIN_EMAIL:?ADMIN_EMAIL is required}"
: "${ADMIN_USERNAME:?ADMIN_USERNAME is required}"

status_json() { vault status -format=json 2>/dev/null || true; }

# Wait until the API answers (status exits 0 unsealed, 2 sealed, 1 on error).
i=0
until [ -n "$(status_json)" ]; do
  i=$((i + 1)); [ "$i" -ge 60 ] && die "Vault is not reachable at $VAULT_ADDR"
  sleep 1
done

# ---- init / unseal ----------------------------------------------------------------------
if [ "$(status_json | jq -r .initialized)" != "true" ]; then
  # Local single-node: 1 share / threshold 1. Production: 5/3 Shamir or auto-unseal (README).
  umask 077
  vault operator init -key-shares=1 -key-threshold=1 -format=json >"$KEYS.tmp"
  mv "$KEYS.tmp" "$KEYS"
  log "initialized"
fi
[ -s "$KEYS" ] || die "Vault is initialized but $KEYS is missing (vault-keys volume lost?). Run ./flaghub reset."

if [ "$(status_json | jq -r .sealed)" = "true" ]; then
  vault operator unseal "$(jq -r '.unseal_keys_b64[0]' "$KEYS")" >/dev/null
  log "unsealed"
fi
VAULT_TOKEN="$(jq -r .root_token "$KEYS")"
export VAULT_TOKEN

# ---- engines ----------------------------------------------------------------------------
vault secrets list -format=json | jq -e '."secret/"' >/dev/null || vault secrets enable -path=secret kv-v2 >/dev/null
vault secrets list -format=json | jq -e '."transit/"' >/dev/null || vault secrets enable transit >/dev/null
vault read transit/keys/totp >/dev/null 2>&1 || vault write -f transit/keys/totp type=aes256-gcm96 >/dev/null
vault auth list -format=json | jq -e '."approle/"' >/dev/null || vault auth enable approle >/dev/null
vault audit list -format=json | jq -e '."file/"' >/dev/null || vault audit enable file file_path=stdout >/dev/null

# ---- secrets (generated once, never overwritten) ----------------------------------------
rnd() { openssl rand -base64 96 | tr -dc 'A-Za-z0-9' | head -c "${1:-40}"; }
has_field() { vault kv get -field="$2" "secret/flaghub/$1" >/dev/null 2>&1; }
ensure_field() { # path field value
  if ! vault kv get "secret/flaghub/$1" >/dev/null 2>&1; then
    vault kv put "secret/flaghub/$1" "$2=$3" >/dev/null
  elif ! has_field "$1" "$2"; then
    vault kv patch "secret/flaghub/$1" "$2=$3" >/dev/null
  fi
}

ensure_field db        password       "$(rnd 32)"
ensure_field redis     password       "$(rnd 32)"
ensure_field jwt       access_secret  "$(rnd 64)"
ensure_field jwt       refresh_secret "$(rnd 64)"
ensure_field jwt       mfa_secret     "$(rnd 64)"
ensure_field flags     hmac_key       "$(rnd 64)"
ensure_field terminal  ticket_secret  "$(rnd 64)"
ensure_field bootstrap admin_password "$ADMIN_PASSWORD"
ensure_field bootstrap admin_email    "$ADMIN_EMAIL"
ensure_field bootstrap admin_username "$ADMIN_USERNAME"

# Files for containers that cannot talk to Vault (postgres, redis). The volume is mounted
# only into those services, vault-init and nothing else.
umask 022
vault kv get -field=password secret/flaghub/db    >"$BOOTSTRAP_DIR/db_password"
vault kv get -field=password secret/flaghub/redis >"$BOOTSTRAP_DIR/redis_password"
chmod 644 "$BOOTSTRAP_DIR"/db_password "$BOOTSTRAP_DIR"/redis_password

# ---- policies & AppRoles ----------------------------------------------------------------
for svc in $SERVICES; do
  [ -f "$POLICIES_DIR/$svc.hcl" ] || die "missing policy $POLICIES_DIR/$svc.hcl"
  vault policy write "$svc" "$POLICIES_DIR/$svc.hcl" >/dev/null
  vault write "auth/approle/role/$svc" token_policies="$svc" \
    token_ttl=1h token_max_ttl=24h secret_id_ttl=0 token_no_default_policy=false >/dev/null
  out="$APPROLE_DIR/$svc"
  mkdir -p "$out"
  vault read -field=role_id "auth/approle/role/$svc/role-id" >"$out/role_id"
  # Keep an existing secret_id if it is still valid, otherwise issue a new one.
  if [ ! -s "$out/secret_id" ] || ! vault write -f "auth/approle/login" role_id="$(cat "$out/role_id")" \
       secret_id="$(cat "$out/secret_id")" >/dev/null 2>&1; then
    vault write -f -field=secret_id "auth/approle/role/$svc/secret-id" >"$out/secret_id"
    log "issued secret_id for $svc"
  fi
  chmod 644 "$out/role_id" "$out/secret_id"
done

log "done"
