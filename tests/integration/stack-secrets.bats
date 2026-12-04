#!/usr/bin/env bats
# Integration tests for the secrets/data layer of docker-compose.yml:
# init → vault → vault-init → postgres + redis. Uses an isolated compose project.

setup_file() {
  docker info >/dev/null 2>&1 || skip "docker not available"
  export ROOT; ROOT="$(cd "$BATS_TEST_DIRNAME/../.." && pwd)"
  export TMPD; TMPD="$(mktemp -d)"
  export P="fhtest-secrets-$$"
  cat >"$TMPD/.env" <<ENV
PUBLIC_HOST_RESOLVED=localhost
ADMIN_EMAIL=admin@test.local
ADMIN_USERNAME=admin
ADMIN_PASSWORD=BootstrapPass123
ENV
  dc up -d --wait postgres redis >"$TMPD/up.log" 2>&1 || { cat "$TMPD/up.log" >&3; return 1; }
}

teardown_file() {
  [ -n "${P:-}" ] && dc down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "${TMPD:-/nonexistent}"
}

dc() { docker compose -p "$P" --project-directory "$ROOT" --env-file "$TMPD/.env" -f "$ROOT/docker-compose.yml" "$@"; }
root_token() { dc run --rm --no-deps --entrypoint sh vault-init -c 'jq -r .root_token /vault-keys/init.json'; }
vexec() { dc exec -T -e VAULT_TOKEN="$1" vault sh -c "$2"; }
# like vexec, but inside the vault-init image (has jq), talking to vault over the network
vjq() { dc run --rm --no-deps -e VAULT_TOKEN="$1" --entrypoint sh vault-init -c "$2" 2>/dev/null; }
approle_token() { # service
  dc run --rm --no-deps --entrypoint sh vault-init -c \
    "vault write -field=token auth/approle/login role_id=\$(cat /approle/$1/role_id) secret_id=\$(cat /approle/$1/secret_id)"
}

@test "vault runs in server mode over TLS, initialized and unsealed" {
  run vexec "" 'vault status -format=json'
  [ "$status" -eq 0 ]
  [[ "$output" == *'"initialized": true'* ]]
  [[ "$output" == *'"sealed": false'* ]]
  [[ "$output" == *'"storage_type": "file"'* ]]
}

@test "plain HTTP is refused by the vault listener" {
  run dc exec -T vault sh -c 'VAULT_ADDR=http://127.0.0.1:8200 vault status'
  [ "$status" -ne 0 ]
}

@test "kv-v2 holds every generated secret plus the bootstrap admin" {
  t="$(root_token)"
  run vjq "$t" 'for p in db redis jwt flags bootstrap; do vault kv get -format=json secret/flaghub/$p | jq -r ".data.data | keys | join(\",\")"; done'
  [ "$status" -eq 0 ]
  [ "${lines[0]}" = "password" ]
  [ "${lines[1]}" = "password" ]
  [ "${lines[2]}" = "access_secret,mfa_secret,refresh_secret" ]
  [ "${lines[3]}" = "hmac_key" ]
  [ "${lines[4]}" = "admin_email,admin_password,admin_username" ]
  run vexec "$t" 'vault kv get -field=hmac_key secret/flaghub/flags'
  [ "${#output}" -eq 64 ]
}

@test "transit key totp exists and encrypts to vault:v1 ciphertext" {
  t="$(approle_token api)"
  run vexec "$t" 'vault write -field=ciphertext transit/encrypt/totp plaintext=$(printf JBSWY3DPEHPK3PXP | base64)'
  [ "$status" -eq 0 ]
  [[ "$output" == vault:v1:* ]]
  ct="$output"
  run vexec "$t" "vault write -field=plaintext transit/decrypt/totp ciphertext=$ct | base64 -d"
  [ "$output" = "JBSWY3DPEHPK3PXP" ]
}

@test "api AppRole is least-privilege" {
  t="$(approle_token api)"
  run vexec "$t" 'vault kv get -field=access_secret secret/flaghub/jwt'
  [ "$status" -eq 0 ]
  run vexec "$t" 'vault kv put secret/flaghub/jwt access_secret=x'
  [ "$status" -ne 0 ]
  run vexec "$t" 'vault read transit/keys/totp'
  [ "$status" -ne 0 ]
  run vexec "$t" 'vault token renew'
  [ "$status" -eq 0 ]
}

@test "orchestrator AppRole can read only the redis password" {
  t="$(approle_token orchestrator)"
  run vexec "$t" 'vault kv get -field=password secret/flaghub/redis'
  [ "$status" -eq 0 ]
  for p in flags jwt db bootstrap; do
    run vexec "$t" "vault kv get secret/flaghub/$p"
    [ "$status" -ne 0 ]
  done
  run vexec "$t" 'vault write transit/encrypt/totp plaintext=eA=='
  [ "$status" -ne 0 ]
}

@test "terminal-gateway AppRole reads only the redis password and the terminal ticket key" {
  t="$(approle_token terminal-gateway)"
  run vexec "$t" 'vault kv get -field=password secret/flaghub/redis'
  [ "$status" -eq 0 ]
  run vexec "$t" 'vault kv get -field=ticket_secret secret/flaghub/terminal'
  [ "$status" -eq 0 ]
  [ "${#output}" -ge 32 ]
  for p in flags jwt db bootstrap; do
    run vexec "$t" "vault kv get secret/flaghub/$p"
    [ "$status" -ne 0 ]
  done
  run vexec "$t" 'vault kv put secret/flaghub/terminal ticket_secret=x'
  [ "$status" -ne 0 ]
}

@test "the api signs terminal tickets with the same key; the orchestrator cannot read it" {
  run vexec "$(approle_token api)" 'vault kv get -field=ticket_secret secret/flaghub/terminal'
  [ "$status" -eq 0 ]
  run vexec "$(approle_token orchestrator)" 'vault kv get secret/flaghub/terminal'
  [ "$status" -ne 0 ]
}

@test "audit device is enabled" {
  run vexec "$(root_token)" 'vault audit list'
  [[ "$output" == *file* ]]
}

@test "postgres and redis use the vault-generated passwords" {
  t="$(root_token)"
  db="$(vexec "$t" 'vault kv get -field=password secret/flaghub/db')"
  rd="$(vexec "$t" 'vault kv get -field=password secret/flaghub/redis')"
  # over the network, like the api does (loopback inside the container is trusted by default)
  psql_net() { dc run --rm --no-deps -T -e PGPASSWORD="$1" --entrypoint psql postgres -h postgres -U flaghub -d flaghub -tAc 'select 1' 2>&1; }
  run psql_net "$db"
  [[ "$output" == *1 ]]
  run psql_net wrong
  [ "$status" -ne 0 ]
  [[ "$output" == *"password authentication failed"* ]]
  run dc run --rm --no-deps -T -e REDISCLI_AUTH="$rd" --entrypoint redis-cli redis -h redis ping
  [[ "$output" == *PONG ]]
  run dc run --rm --no-deps -T --entrypoint redis-cli redis -h redis ping
  [[ "$output" == *NOAUTH* ]]
}

@test "no generated secret leaks into the env file" {
  t="$(root_token)"
  db="$(vexec "$t" 'vault kv get -field=password secret/flaghub/db')"
  ! grep -q "$db" "$TMPD/.env"
}

@test "re-running vault-init is a no-op for secrets and secret_ids" {
  t="$(root_token)"
  before="$(vjq "$t" 'vault kv get -format=json secret/flaghub/jwt | jq -c .data.data')"
  sid_before="$(dc run --rm --no-deps --entrypoint cat vault-init /approle/api/secret_id)"
  run dc run --rm --no-deps vault-init
  [ "$status" -eq 0 ]
  [[ "$output" != *initialized* ]]
  [[ "$output" != *"issued secret_id"* ]]
  [ "$(vjq "$t" 'vault kv get -format=json secret/flaghub/jwt | jq -c .data.data')" = "$before" ]
  [ "$(dc run --rm --no-deps --entrypoint cat vault-init /approle/api/secret_id)" = "$sid_before" ]
}

@test "a changed ADMIN_PASSWORD in .env does not overwrite the stored bootstrap secret" {
  run dc run --rm --no-deps -e ADMIN_PASSWORD=SomethingElse99 vault-init
  [ "$status" -eq 0 ]
  [ "$(vexec "$(root_token)" 'vault kv get -field=admin_password secret/flaghub/bootstrap')" = "BootstrapPass123" ]
}

@test "after a vault restart, vault-init unseals it again" {
  dc restart vault >/dev/null 2>&1
  for _ in $(seq 1 30); do dc exec -T vault sh -c 'vault status >/dev/null 2>&1; [ $? -eq 2 ]' && break; sleep 1; done
  run dc exec -T vault vault status
  [ "$status" -eq 2 ]   # sealed
  run dc run --rm --no-deps vault-init
  [ "$status" -eq 0 ]
  [[ "$output" == *unsealed* ]]
  run dc exec -T vault vault status
  [ "$status" -eq 0 ]
}

@test "vault-init fails clearly when required env is missing" {
  run dc run --rm --no-deps -e ADMIN_PASSWORD= vault-init
  [ "$status" -ne 0 ]
  [[ "$output" == *ADMIN_PASSWORD* ]]
}
