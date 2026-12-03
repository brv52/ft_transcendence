#!/usr/bin/env bash
# Runs shellcheck (when installed) and the bats suites in tests/shell.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
mapfile -t files < <(find . \( -path '*/node_modules' -o -path ./.husky/_ -o -path ./.git \) -prune -o \
  -type f \( -name '*.sh' -o -name flaghub \) -print | sort)
if command -v shellcheck >/dev/null; then
  shellcheck -x "${files[@]}"
  echo "shellcheck: ${#files[@]} files OK"
elif docker info >/dev/null 2>&1; then
  docker run --rm -v "$PWD":/mnt -w /mnt koalaman/shellcheck:v0.10.0 -x "${files[@]}"
  echo "shellcheck (docker): ${#files[@]} files OK"
else
  echo "shellcheck not available; skipping lint" >&2
fi
exec pnpm exec bats --print-output-on-failure "${@:-tests/shell}"
