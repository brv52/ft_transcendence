#!/usr/bin/env bash
# Runs shell-script tests (bats) and shellcheck when available.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
if command -v shellcheck >/dev/null; then
  mapfile -t files < <(git ls-files '*.sh' 'flaghub' 2>/dev/null; ls scripts/*.sh 2>/dev/null)
  ((${#files[@]})) && shellcheck -x "${files[@]}"
else
  echo "shellcheck not installed; skipping lint" >&2
fi
exec pnpm exec bats --print-output-on-failure tests/shell
