#!/usr/bin/env bats
# WAF hardening checks (§14.1) against the real CRS image + FlagHub config.

setup_file() {
  docker info >/dev/null 2>&1 || skip "docker not available"
  export DIR="$BATS_TEST_DIRNAME/waf"
  docker compose -f "$DIR/compose.yml" up -d --build --wait waf >/dev/null 2>&1 \
    || { docker compose -f "$DIR/compose.yml" logs >&3; return 1; }
  export HTTPS="https://localhost:$(docker compose -f "$DIR/compose.yml" port waf 8443 | cut -d: -f2)"
  export HTTP="http://localhost:$(docker compose -f "$DIR/compose.yml" port waf 8080 | cut -d: -f2)"
}

teardown_file() { docker compose -f "$DIR/compose.yml" down -v >/dev/null 2>&1 || true; }

code() { curl -sk -o /dev/null -w '%{http_code}' "$@"; }
json() { curl -sk -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -X "${3:-POST}" --data "$2" "$HTTPS$1"; }

@test "healthz answers on both listeners" {
  [ "$(code "$HTTPS/healthz")" = 200 ]
  [ "$(code "$HTTP/healthz")" = 200 ]
}

@test "HTTP redirects to HTTPS with 301 preserving the path and query" {
  run curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$HTTP/scoreboard?x=1"
  [ "$output" = "301 https://localhost:8443/scoreboard?x=1" ]
}

@test "serves the SPA with security headers and SPA fallback routing" {
  run curl -sk -D - -o /dev/null "$HTTPS/"
  [[ "$output" == *"HTTP/2 200"* ]]
  [[ "$output" == *"strict-transport-security: max-age=31536000; includeSubDomains"* ]]
  [[ "$output" == *"x-content-type-options: nosniff"* ]]
  [[ "$output" == *"x-frame-options: DENY"* ]]
  [[ "$output" == *"referrer-policy: strict-origin-when-cross-origin"* ]]
  [[ "$output" == *"permissions-policy:"* ]]
  [[ "$output" == *"content-security-policy: default-src 'self'"* ]]
  [[ "$output" == *"frame-ancestors 'none'"* ]]
  [[ "$output" == *"frame-src 'self'"* ]]
  [[ "$output" != *"nginx/"* ]]
  [ "$(code "$HTTPS/challenges/some-slug")" = 200 ]
}

@test "index.html is not cached but keeps security headers" {
  run curl -sk -D - -o /dev/null "$HTTPS/index.html"
  [[ "$output" == *"cache-control: no-cache"* ]]
  [[ "$output" == *"strict-transport-security"* ]]
}

@test "proxies /api to the backend with forwarding headers" {
  run curl -sk "$HTTPS/api/v1/health"
  [[ "$output" == *'"uri":"/api/v1/health"'* ]]
  [[ "$output" == *'"xff":"https"'* ]]
}

@test "blocks SQL injection in the query string (403)" {
  [ "$(code "$HTTPS/api/v1/users?q='%20OR%201=1--")" = 403 ]
}

@test "blocks reflected XSS probes (403)" {
  [ "$(code "$HTTPS/?x=%3Cscript%3Ealert(1)%3C/script%3E")" = 403 ]
}

@test "blocks path traversal and command injection" {
  [ "$(code "$HTTPS/api/v1/files/..%2f..%2f..%2fetc%2fpasswd")" = 403 ]
  [ "$(code "$HTTPS/api/v1/users?q=%3Bcat%20/etc/passwd")" = 403 ]
}

@test "flag submission containing an SQLi-looking flag passes (scoped exclusion)" {
  [ "$(json /api/v1/challenges/abc/submit '{"flag":"FLAG{'"'"' OR 1=1--}"}')" = 200 ]
  [ "$(json /api/v1/challenges/abc/submit '{"flag":"<script>alert(1)</script>"}')" = 200 ]
}

@test "the exclusion covers only the flag field of the submit endpoint" {
  [ "$(json /api/v1/challenges/abc/submit '{"flag":"x","note":"'"'"' OR 1=1--"}')" = 403 ]
  [ "$(json /api/v1/teams '{"flag":"'"'"' OR 1=1--"}')" = 403 ]
}

@test "author markdown descriptions may contain code samples, other fields may not" {
  desc='{"title":"Login","description":"Try `<script>alert(1)</script>` and `'"'"' OR 1=1--`"}'
  [ "$(json /api/v1/author/challenges "$desc")" = 200 ]
  [ "$(json /api/v1/author/challenges/abc "$desc" PATCH)" = 200 ]
  [ "$(json /api/v1/author/challenges '{"title":"<script>alert(1)</script>"}')" = 403 ]
  [ "$(json /api/v1/teams "$desc")" = 403 ]
  [ "$(json /api/v1/author/challenges "$desc" PUT)" = 403 ]
}

@test "normal API traffic is not blocked at paranoia level 2" {
  [ "$(json /api/v1/auth/login '{"login":"alice@example.com","password":"Sup3r-Secret!"}')" = 200 ]
  jwt='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwicm9sZSI6IlBMQVlFUiJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
  [ "$(code -H "Authorization: Bearer $jwt" "$HTTPS/api/v1/auth/me")" = 200 ]
  [ "$(code -H 'X-Requested-With: flaghub' -X POST "$HTTPS/api/v1/auth/refresh")" = 200 ]
  [ "$(json /api/v1/teams/abc '{"name":"Team Rocket.42","description":"We like crypto & pwn"}' PATCH)" = 200 ]
  [ "$(code -X DELETE "$HTTPS/api/v1/challenges/abc/instance")" = 200 ]
  [ "$(code "$HTTPS/api/v1/challenges?category=web&difficulty=EASY&page=1&pageSize=20")" = 200 ]
}

@test "disallowed methods are rejected" {
  run code -X TRACE "$HTTPS/"
  [[ "$output" =~ ^(403|405)$ ]]
  run code -X PROPFIND "$HTTPS/api/v1/users"
  [[ "$output" =~ ^(403|405)$ ]]
}

@test "oversized JSON bodies (> 1 MB) are rejected" {
  f="$BATS_TEST_TMPDIR/big.json"
  { printf '{"description":"'; head -c 1200000 /dev/zero | tr '\0' a; printf '"}'; } >"$f"
  run curl -sk -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' --data-binary @"$f" "$HTTPS/api/v1/teams"
  [[ "$output" =~ ^(400|403|413)$ ]]
  # a 900 KB JSON body is still accepted
  { printf '{"blob":"'; head -c 900000 /dev/zero | tr '\0' a; printf '"}'; } >"$f"
  run curl -sk -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' --data-binary @"$f" "$HTTPS/api/v1/teams"
  [ "$output" = 200 ]
}

@test "TLS 1.1 and below are refused, TLS 1.2 and 1.3 accepted" {
  run curl -sk --tls-max 1.1 "$HTTPS/healthz"
  [ "$status" -ne 0 ]
  run curl -sk --tlsv1.2 --tls-max 1.2 -o /dev/null -w '%{http_code}' "$HTTPS/healthz"
  [ "$output" = 200 ]
  run curl -sk --tlsv1.3 -o /dev/null -w '%{http_code}' "$HTTPS/healthz"
  [ "$output" = 200 ]
}

@test "blocked requests are written to the JSON audit log" {
  code "$HTTPS/?audit=%3Cscript%3Ealert(1)%3C/script%3E" >/dev/null
  sleep 1
  run docker compose -f "$DIR/compose.yml" logs waf
  [[ "$output" == *'"transaction"'* ]]
  [[ "$output" == *'audit='* ]]
}

@test "audit log never contains bearer tokens, cookies or request bodies" {
  curl -sk -o /dev/null -X POST "$HTTPS/api/v1/teams?x=%3Cscript%3Ealert(2)%3C/script%3E" \
    -H 'Authorization: Bearer AUDIT-LEAK-TOKEN' -H 'Cookie: fh_rt=AUDIT-LEAK-COOKIE' \
    -H 'Content-Type: application/json' --data '{"password":"AUDIT-LEAK-BODY"}'
  sleep 1
  run docker compose -f "$DIR/compose.yml" logs waf
  [[ "$output" == *'alert(2)'* ]] || [[ "$output" == *'/api/v1/teams'* ]]
  [[ "$output" != *AUDIT-LEAK-TOKEN* ]]
  [[ "$output" != *AUDIT-LEAK-COOKIE* ]]
  [[ "$output" != *AUDIT-LEAK-BODY* ]]
}

@test "strong passwords with < > ' & pass on credential endpoints only" {
  pw='Str0ng<word>&P@ss'"'"'1 OR 1=1'
  for path in register login password 2fa/disable; do
    [ "$(json "/api/v1/auth/$path" "{\"login\":\"bob\",\"password\":\"$pw\",\"currentPassword\":\"$pw\",\"newPassword\":\"$pw\"}")" = 200 ]
  done
  # the same value in another field, or on another endpoint, is still inspected
  [ "$(json /api/v1/auth/login "{\"login\":\"$pw\",\"password\":\"x\"}")" = 403 ]
  [ "$(json /api/v1/teams "{\"password\":\"$pw\"}")" = 403 ]
}

@test "requests without rule matches (incl. health probes) are not audited" {
  before="$(docker compose -f "$DIR/compose.yml" logs waf | grep -c '"transaction"' || true)"
  for _ in 1 2 3; do code "$HTTPS/api/v1/teams" >/dev/null; code "https://127.0.0.1:${HTTPS##*:}/healthz" >/dev/null; done
  sleep 6 # spans at least one container healthcheck
  after="$(docker compose -f "$DIR/compose.yml" logs waf | grep -c '"transaction"' || true)"
  [ "$before" = "$after" ]
}

@test "infra/scripts/waf-check.sh passes against the edge" {
  run env WAF_HTTP_BASE="$HTTP" "$BATS_TEST_DIRNAME/../../infra/scripts/waf-check.sh" "$HTTPS"
  echo "$output"
  [ "$status" -eq 0 ]
  [[ "$output" == *"0 failed"* ]]
}

@test "the web terminal is proxied, frameable by FlagHub only, and its inline page is not blocked" {
  abx=0b5b8c1e-3d0a-4f7e-9a51-6e2f8c9d1a01
  run curl -sk -D - "$HTTPS/terminal/$abx/"
  [[ "$output" == *"HTTP/2 200"* ]]
  [[ "$output" == *"ttyd /terminal/$abx/"* ]]
  [[ "$output" == *"x-frame-options: SAMEORIGIN"* ]]
  [[ "$output" != *"x-frame-options: DENY"* ]]
  [[ "$output" == *"frame-ancestors 'self'"* ]]
  [[ "$output" == *"script-src 'self' 'unsafe-inline'"* ]]
  [[ "$output" == *"cache-control: no-store"* ]]
  [[ "$output" == *"strict-transport-security"* ]]
}

@test "terminal requests are still inspected (attacks in the URL are blocked)" {
  abx=0b5b8c1e-3d0a-4f7e-9a51-6e2f8c9d1a01
  [ "$(code "$HTTPS/terminal/$abx/?x=%3Cscript%3Ealert(1)%3C/script%3E")" = 403 ]
  # nginx itself refuses a path that normalizes above the root (400) before ModSecurity (403)
  [[ "$(code "$HTTPS/terminal/$abx/..%2f..%2f..%2fetc%2fpasswd")" =~ ^(400|403)$ ]]
  [ "$(code "$HTTPS/terminal/$abx/?f=../../../etc/passwd")" = 403 ]
  # a ticket (JWT) in the query string passes
  t='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0aWQiOiIzZThlYmY0MSIsInNpZCI6ImFiYyJ9.c2lnbmF0dXJlX2hlcmVfb2s'
  [ "$(code "$HTTPS/terminal/$abx/?t=$t")" = 200 ]
}

