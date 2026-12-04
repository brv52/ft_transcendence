#!/usr/bin/env bash
# WAF verification (§14.1, P9.2): probes a running FlagHub edge and prints PASS/FAIL per check.
# Usage: infra/scripts/waf-check.sh [https://host:port]   (default: https://localhost:$HTTPS_PORT)
# Exit status: 0 when every probe passes, 1 otherwise. Needs only bash and curl.
set -Euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
port_from_env() {
  local v=""
  [[ -f "$ROOT/.env" ]] && v="$(grep -E '^HTTPS_PORT=' "$ROOT/.env" | tail -n1 | cut -d= -f2)"
  echo "${v:-8443}"
}
BASE="${1:-https://localhost:$(port_from_env)}"
BASE="${BASE%/}"
HTTP_BASE="${WAF_HTTP_BASE:-}"
if [[ -z "$HTTP_BASE" ]]; then
  # Same host, the HTTP listener (HTTP_PORT, default 8080).
  hp="$(grep -E '^HTTP_PORT=' "$ROOT/.env" 2>/dev/null | tail -n1 | cut -d= -f2 || true)"
  HTTP_BASE="$(sed -E "s#^https://([^:/]+)(:[0-9]+)?#http://\1:${hp:-8080}#" <<<"$BASE")"
fi

pass=0 fail=0
if [[ -t 1 ]]; then G=$'\e[32m' R=$'\e[31m' N=$'\e[0m'; else G='' R='' N=''; fi
ok()  { pass=$((pass + 1)); printf '%sPASS%s  %s\n' "$G" "$N" "$1"; }
ko()  { fail=$((fail + 1)); printf '%sFAIL%s  %s (%s)\n' "$R" "$N" "$1" "$2"; }

code() { curl -sk -o /dev/null -w '%{http_code}' --max-time 10 "$@" || true; }
expect() { # name expected-regex actual
  if [[ "$3" =~ ^($2)$ ]]; then ok "$1 → $3"; else ko "$1" "got $3, want $2"; fi
}

echo "FlagHub WAF check against $BASE"

expect "edge is up (/healthz)" 200 "$(code "$BASE/healthz")"
expect "HTTP redirects to HTTPS" '301|308' "$(code "$HTTP_BASE/scoreboard")"

if curl -sk -o /dev/null --max-time 10 --tlsv1.2 --tls-max 1.2 "$BASE/healthz"; then ok "TLS 1.2 accepted"; else ko "TLS 1.2 accepted" "handshake failed"; fi
if curl -sk -o /dev/null --max-time 10 --tlsv1.1 --tls-max 1.1 "$BASE/healthz" 2>/dev/null; then
  ko "TLS 1.1 rejected" "handshake succeeded"
else
  ok "TLS 1.1 rejected"
fi

headers="$(curl -sk -D - -o /dev/null --max-time 10 "$BASE/" || true)"
for h in Strict-Transport-Security Content-Security-Policy X-Frame-Options X-Content-Type-Options Referrer-Policy Permissions-Policy; do
  if grep -qi "^$h:" <<<"$headers"; then ok "header $h"; else ko "header $h" "missing"; fi
done
if grep -qi '^server: .*[0-9]' <<<"$headers"; then ko "server version hidden" "version leaked"; else ok "server version hidden"; fi

# In ./flaghub dev the SPA is proxied to Vite without inspection (the API keeps the full WAF), so
# the probes that target the SPA use an API path there.
SPA="$BASE/"
if curl -sk --max-time 10 "$BASE/" | grep -q '/@vite/client'; then
  echo "NOTE  dev stack detected: SPA probes run against /api/v1/ctf"
  SPA="$BASE/api/v1/ctf"
fi

expect "SQL injection in query blocked" 403 "$(code -G "$BASE/api/v1/users" --data-urlencode "q=' OR 1=1--")"
expect "XSS in query blocked" 403 "$(code -G "$SPA" --data-urlencode 'x=<script>alert(1)</script>')"
expect "path traversal blocked" '403|400' "$(code --path-as-is "$BASE/api/v1/files/../../../../etc/passwd")"
expect "command injection blocked" 403 "$(code -G "$BASE/api/v1/users" --data-urlencode 'q=;cat /etc/passwd')"
expect "scanner user agent blocked" 403 "$(code -A 'Nikto/2.5.0' "$SPA")"
expect "TRACE method refused" '403|405' "$(code -X TRACE "$BASE/api/v1/health/ready")"

big="$(mktemp)"
trap 'rm -f "$big"' EXIT
{ printf '{"description":"'; head -c 1200000 /dev/zero | tr '\0' a; printf '"}'; } >"$big"
expect "JSON body over 1 MB refused" '400|403|413' "$(code -H 'Content-Type: application/json' --data-binary @"$big" "$BASE/api/v1/teams")"

# A flag that looks like SQL must reach the API (documented exclusion): any status but 403.
fid="00000000-0000-4000-8000-000000000000"
st="$(code -H 'Content-Type: application/json' --data "{\"flag\":\"FLAG{' OR 1=1--}\"}" "$BASE/api/v1/challenges/$fid/submit")"
if [[ "$st" != 403 && "$st" != 000 ]]; then ok "flag submission with SQL-like text passes the WAF → $st"; else ko "flag submission passes the WAF" "got $st"; fi

echo
echo "$pass passed, $fail failed"
[[ $fail -eq 0 ]]
