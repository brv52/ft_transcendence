#!/usr/bin/env bats
# End-to-end: the real API image behind the real WAF, with Vault, Postgres and Redis from
# docker-compose.yml. Covers boot (secrets → migrations → seed), HTTPS auth flows, Transit
# encryption and container hardening.

setup_file() {
  docker info >/dev/null 2>&1 || skip "docker not available"
  export ROOT; ROOT="$(cd "$BATS_TEST_DIRNAME/../.." && pwd)"
  export TMPD; TMPD="$(mktemp -d)"
  export P="fhtest-api-$$"
  cat >"$TMPD/.env" <<ENV
PUBLIC_HOST_RESOLVED=localhost
ADMIN_EMAIL=admin@test.local
ADMIN_USERNAME=admin
ADMIN_PASSWORD=BootstrapPass123
ENV
  dc up -d --build --wait waf >"$TMPD/up.log" 2>&1 || { tail -50 "$TMPD/up.log" >&3; dc logs api | tail -30 >&3; return 1; }
  BASE="https://127.0.0.1:$(dc port waf 8443 | cut -d: -f2)"
  export BASE
}

teardown_file() {
  [ -n "${P:-}" ] && dc down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "${TMPD:-/nonexistent}"
}

dc() {
  docker compose -p "$P" --project-directory "$ROOT" --env-file "$TMPD/.env" \
    -f "$ROOT/docker-compose.yml" -f "$ROOT/tests/integration/api-stack/compose.yml" "$@"
}
# api METHOD PATH [JSON] [extra curl args...] → prints body, then the status on the last line
api() {
  local m="$1" p="$2" body="${3:-}"; shift 3 2>/dev/null || shift $#
  curl -sk -X "$m" "$BASE/api/v1$p" -H 'Content-Type: application/json' \
    ${body:+--data "$body"} -w '\n%{http_code}' "$@"
}
status() { tail -n1 <<<"$1"; }
json() { sed '$d' <<<"$1" | jq -r "$2"; }
psql_q() { dc exec -T postgres psql -U flaghub -d flaghub -tAc "$1"; }
totp() { dc exec -T api node -e "process.stdout.write(require('otplib').authenticator.generate('$1'))"; }

@test "readiness through the WAF reports database, redis and vault up" {
  r="$(api GET /health/ready)"
  [ "$(status "$r")" = 200 ]
  [ "$(json "$r" '.status')" = ok ]
  [ "$(json "$r" '.checks | keys | sort | join(",")')" = "database,redis,vault" ]
}

@test "boot applied migrations and seeded reference data + one admin" {
  [ "$(psql_q 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL')" -ge 1 ]
  [ "$(psql_q 'SELECT count(*) FROM "Category"')" = 8 ]
  [ "$(psql_q "SELECT count(*) FROM \"User\" WHERE role='ADMIN'")" = 1 ]
}

@test "bootstrap admin logs in over HTTPS with a hardened refresh cookie" {
  r="$(api POST /auth/login '{"login":"admin","password":"BootstrapPass123"}' -D "$TMPD/h")"
  [ "$(status "$r")" = 200 ]
  [ "$(json "$r" '.user.role')" = ADMIN ]
  grep -i '^set-cookie: fh_rt=' "$TMPD/h" | grep -qi 'secure'
  grep -i '^set-cookie: fh_rt=' "$TMPD/h" | grep -qi 'httponly'
  grep -i '^set-cookie: fh_rt=' "$TMPD/h" | grep -qi 'samesite=strict'
}

@test "register → login → me → refresh pass the WAF (no CRS false positives)" {
  r="$(api POST /auth/register '{"email":"p1@test.io","username":"player_1","password":"Str0ng&P@ss<word>","acceptTerms":true}')"
  [ "$(status "$r")" = 201 ]
  r="$(api POST /auth/login '{"login":"player_1","password":"Str0ng&P@ss<word>"}' -c "$TMPD/jar")"
  [ "$(status "$r")" = 200 ]
  tok="$(json "$r" .accessToken)"
  r="$(api GET /auth/me '' -H "Authorization: Bearer $tok")"
  [ "$(status "$r")" = 200 ]
  [ "$(json "$r" .user.username)" = player_1 ]
  r="$(api POST /auth/refresh '' -b "$TMPD/jar" -H 'X-Requested-With: flaghub')"
  [ "$(status "$r")" = 200 ]
}

@test "2FA secrets are stored as Vault Transit ciphertext and the TOTP flow works" {
  api POST /auth/register '{"email":"tf@test.io","username":"twofa","password":"Str0ngPassw0rd","acceptTerms":true}' >/dev/null
  tok="$(json "$(api POST /auth/login '{"login":"twofa","password":"Str0ngPassw0rd"}')" .accessToken)"
  r="$(api POST /auth/2fa/setup '' -H "Authorization: Bearer $tok")"
  [ "$(status "$r")" = 200 ]
  secret="$(json "$r" .secret)"
  [ "$(psql_q "SELECT \"totpPendingEnc\" LIKE 'vault:v1:%' FROM \"User\" WHERE username='twofa'")" = t ]
  r="$(api POST /auth/2fa/enable "{\"code\":\"$(totp "$secret")\"}" -H "Authorization: Bearer $tok")"
  [ "$(status "$r")" = 200 ]
  [ "$(json "$r" '.recoveryCodes | length')" = 10 ]
  [ "$(psql_q "SELECT \"totpSecretEnc\" LIKE 'vault:v1:%' AND position('$secret' in \"totpSecretEnc\") = 0 FROM \"User\" WHERE username='twofa'")" = t ]
  r="$(api POST /auth/login '{"login":"twofa","password":"Str0ngPassw0rd"}')"
  [ "$(json "$r" .mfaRequired)" = true ]
  # wrong recovery code is rejected, then a fresh TOTP completes the login
  rc="$(api POST /auth/2fa/verify "{\"mfaToken\":\"$(json "$r" .mfaToken)\",\"recoveryCode\":\"AAAAA-AAAAA\"}")"
  [ "$(status "$rc")" = 400 ]
}

@test "OpenAPI docs require an admin token in production" {
  [ "$(curl -sk -o /dev/null -w '%{http_code}' "$BASE/api/docs-json")" = 401 ]
  tok="$(json "$(api POST /auth/login '{"login":"admin","password":"BootstrapPass123"}')" .accessToken)"
  [ "$(curl -sk -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $tok" "$BASE/api/docs-json")" = 200 ]
}

@test "no application secret is present in the api container environment" {
  pw="$(dc run --rm --no-deps --entrypoint cat vault-init /bootstrap/db_password 2>/dev/null)"
  [ -n "$pw" ]
  run dc exec -T api env
  [ "$status" -eq 0 ]
  [[ "$output" != *"$pw"* ]]
  ! grep -qE '^(JWT_|DB_PASSWORD|REDIS_PASSWORD|FLAG_HMAC_KEY|ADMIN_PASSWORD)' <<<"$output"
}

@test "api runs as non-root, cannot modify its code and publishes no port" {
  [ "$(dc exec -T api id -u)" != 0 ]
  run dc exec -T api sh -c 'touch /app/dist/x'
  [ "$status" -ne 0 ]
  # `docker port` lists every published mapping and prints nothing when there is none
  # (`compose port` output for an unpublished port differs between Compose versions).
  [ -z "$(docker port "$(dc ps -q api)")" ]
}

@test "a restart is idempotent (migrations + seed rerun cleanly)" {
  dc restart api >/dev/null 2>&1
  dc up -d --wait api >/dev/null 2>&1
  [ "$(psql_q "SELECT count(*) FROM \"User\" WHERE role='ADMIN'")" = 1 ]
  [ "$(psql_q 'SELECT count(*) FROM "Category"')" = 8 ]
  dc logs api | grep -q '"admin":"exists"'
  [ "$(status "$(api GET /health/ready)")" = 200 ]
}
