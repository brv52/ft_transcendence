#!/usr/bin/env bats
# docker-compose.dev.yml (P1.9): hot-reload overlay merged on top of the base stack.

setup() {
  docker compose version >/dev/null 2>&1 || skip "docker compose not available"
  cd "$BATS_TEST_DIRNAME/../.."
  CFG="$(HTTPS_PORT=9443 docker compose --env-file /dev/null -f docker-compose.yml -f docker-compose.dev.yml config 2>/dev/null)" \
    || skip "base compose needs a generated .env"
}

@test "adds the vite web service wired for HMR through the WAF port" {
  grep -q '^  web:' <<<"$CFG"
  grep -q 'VITE_HMR_CLIENT_PORT: "9443"' <<<"$CFG"
  grep -q 'target: dev' <<<"$CFG"
}

@test "sources are mounted read-only and the waf switches to the dev SPA mode" {
  run grep -c 'read_only: true' <<<"$CFG"
  [ "$output" -ge 3 ]
  grep -q 'flaghub/waf:dev' <<<"$CFG"
}

@test "the dev SPA snippet keeps the security headers" {
  f=infra/waf/nginx/snippets/spa-dev.conf.template
  for h in Content-Security-Policy X-Frame-Options X-Content-Type-Options Referrer-Policy Permissions-Policy; do
    grep -q "$h" "$f"
  done
  grep -q 'proxy_hide_header Content-Security-Policy' "$f"
}
