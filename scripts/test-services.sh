#!/usr/bin/env bash
# Disposable Postgres + Redis for API e2e tests and migration authoring.
#   scripts/test-services.sh up     # start (idempotent) and wait until healthy
#   scripts/test-services.sh down   # remove containers (data is not persisted)
#   scripts/test-services.sh env    # print the env vars the API tests expect
set -Eeuo pipefail

PG_PORT="${TEST_PG_PORT:-55432}"
REDIS_PORT="${TEST_REDIS_PORT:-56379}"
PG_NAME=flaghub-test-postgres
REDIS_NAME=flaghub-test-redis

print_env() {
  cat <<ENV
DATABASE_HOST=127.0.0.1
DATABASE_PORT=$PG_PORT
DATABASE_USER=flaghub
DATABASE_NAME=flaghub
DB_PASSWORD=flaghub
DATABASE_URL=postgresql://flaghub:flaghub@127.0.0.1:$PG_PORT/flaghub
REDIS_HOST=127.0.0.1
REDIS_PORT=$REDIS_PORT
ENV
}

running() { [[ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" == true ]]; }

up() {
  running "$PG_NAME" || docker run -d --rm --name "$PG_NAME" -p "127.0.0.1:$PG_PORT:5432" \
    -e POSTGRES_USER=flaghub -e POSTGRES_PASSWORD=flaghub -e POSTGRES_DB=flaghub \
    --tmpfs /var/lib/postgresql/data postgres:16-alpine -c fsync=off -c max_connections=200 >/dev/null
  running "$REDIS_NAME" || docker run -d --rm --name "$REDIS_NAME" -p "127.0.0.1:$REDIS_PORT:6379" redis:7-alpine >/dev/null
  for _ in $(seq 1 60); do
    docker exec "$PG_NAME" pg_isready -U flaghub -d flaghub -h 127.0.0.1 >/dev/null 2>&1 \
      && docker exec "$REDIS_NAME" redis-cli ping >/dev/null 2>&1 && { echo "test services ready"; return 0; }
    sleep 1
  done
  echo "test services did not become ready" >&2
  return 1
}

down() { docker rm -f "$PG_NAME" "$REDIS_NAME" >/dev/null 2>&1 || true; }

case "${1:-up}" in
  up) up ;;
  down) down ;;
  env) print_env ;;
  *) echo "usage: $0 {up|down|env}" >&2; exit 1 ;;
esac
