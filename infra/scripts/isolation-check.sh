#!/usr/bin/env bash
# Isolation verification (§B7, §14): probes a running FlagHub host and prints PASS/FAIL per check.
# It confirms the properties the challenge/attackbox sandbox depends on: no container egress, no
# path to the platform or other teams, a locked-down Docker proxy, and dropped capabilities.
#
# Usage: infra/scripts/isolation-check.sh
# Exit status: 0 when every check passes (warnings do not fail), 1 otherwise. Needs docker + bash.
set -Euo pipefail

if [[ -t 1 ]]; then G=$'\e[32m' R=$'\e[31m' Y=$'\e[33m' N=$'\e[0m'; else G='' R='' Y='' N=''; fi
pass=0 fail=0
ok()   { pass=$((pass + 1)); printf '%sPASS%s  %s\n' "$G" "$N" "$1"; }
ko()   { fail=$((fail + 1)); printf '%sFAIL%s  %s%s\n' "$R" "$N" "$1" "${2:+ ($2)}"; }
warn() { printf '%sWARN%s  %s%s\n' "$Y" "$N" "$1" "${2:+ ($2)}"; }
skip() { printf '....  %s%s\n' "$1" "${2:+ ($2)}"; }

command -v docker >/dev/null || { echo "docker not found" >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "docker daemon not reachable" >&2; exit 1; }

PROBE_IMG="${ISOLATION_PROBE_IMAGE:-alpine:3.20}"
PROBE_NET="fh-isolation-probe"
cleanup() {
  docker rm -f fh-iso-probe >/dev/null 2>&1 || true
  docker network rm "$PROBE_NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# A container on a network built exactly like the orchestrator's instance networks (internal bridge,
# IP masquerade off, ICC on). Whatever this probe can reach, a challenge container could too.
probe() { # <args to sh -c>
  docker run --rm --name fh-iso-probe --network "$PROBE_NET" \
    --cap-drop ALL --label flaghub.isolation-probe=true "$PROBE_IMG" sh -c "$1" 2>&1
}

echo "== FlagHub isolation checks =="

# 1. The Docker proxy forbids container exec (the API/orchestrator can never run commands in a box).
proxy="$(docker ps --format '{{.Names}}' | grep -E 'docker-proxy' | head -n1 || true)"
if [[ -z "$proxy" ]]; then
  skip "1. docker-proxy EXEC disabled" "docker-proxy not running"
else
  execv="$(docker inspect "$proxy" --format '{{range .Config.Env}}{{println .}}{{end}}' \
    | grep -E '^EXEC=' | cut -d= -f2 | tr -d '[:space:]')"
  if [[ "$execv" == "0" ]]; then ok "1. docker-proxy EXEC disabled (EXEC=0)"
  else ko "1. docker-proxy EXEC disabled" "EXEC=${execv:-unset}"; fi
fi

# 2. The API talks to Docker only through the proxy: it must not mount the real socket.
api="$(docker ps --format '{{.Names}}' | grep -E '(^|_|-)api($|_|-)' | grep -v proxy | head -n1 || true)"
if [[ -z "$api" ]]; then
  skip "2. API has no Docker socket" "api not running"
else
  if docker inspect "$api" --format '{{range .Mounts}}{{println .Source}}{{end}}' \
      | grep -q 'docker.sock'; then
    ko "2. API has no Docker socket" "docker.sock is mounted into the api"
  else
    ok "2. API has no Docker socket"
  fi
fi

# Build the probe network like an egress-blocked instance network.
docker network create --internal --driver bridge \
  --opt com.docker.network.bridge.enable_ip_masquerade=false \
  --opt com.docker.network.bridge.enable_icc=true \
  --label flaghub.isolation-probe=true "$PROBE_NET" >/dev/null 2>&1 \
  || { echo "could not create probe network" >&2; exit 1; }
docker pull -q "$PROBE_IMG" >/dev/null 2>&1 || true

# 3. The network is marked internal (Docker drops all off-network traffic).
internal="$(docker network inspect "$PROBE_NET" --format '{{.Internal}}')"
if [[ "$internal" == "true" ]]; then ok "3. instance network is internal"
else ko "3. instance network is internal" "Internal=$internal"; fi

# 4. No egress to the internet by IP (routing/masquerade off).
if probe 'wget -q -T 3 -O - http://1.1.1.1/ >/dev/null 2>&1'; then
  ko "4. no internet egress (IP)" "reached 1.1.1.1"
else
  ok "4. no internet egress (IP)"
fi

# 5. No DNS resolution of external names either.
if probe 'nslookup -timeout=3 example.com >/dev/null 2>&1'; then
  ko "5. no external DNS" "resolved example.com"
else
  ok "5. no external DNS"
fi

# 6. No path to the platform: the API/edge must be unreachable from an instance network.
# shellcheck disable=SC2016  # $h is expanded by the probe's shell, not this one
if probe 'for h in api waf flaghub-api flaghub-waf; do wget -q -T 2 -O - "http://$h/" >/dev/null 2>&1 && exit 0; done; exit 1'; then
  ko "6. platform unreachable from instances" "reached a platform service"
else
  ok "6. platform unreachable from instances"
fi

# 7. Instance containers drop dangerous capabilities (no NET_ADMIN/SYS_ADMIN/SYS_PTRACE).
mapfile -t boxes < <(docker ps -q --filter label=flaghub.instance=true; docker ps -q --filter label=flaghub.attackbox=true)
if [[ ${#boxes[@]} -eq 0 ]]; then
  skip "7. instances drop NET_ADMIN/SYS_ADMIN/SYS_PTRACE" "no running instances or attackboxes"
else
  bad=""
  for id in "${boxes[@]}"; do
    caps="$(docker inspect "$id" --format '{{range .HostConfig.CapAdd}}{{println .}}{{end}}' 2>/dev/null | tr '[:lower:]' '[:upper:]')"
    for c in NET_ADMIN SYS_ADMIN SYS_PTRACE; do
      echo "$caps" | grep -qw "$c" && bad="$bad $(docker inspect "$id" --format '{{.Name}}'):$c"
    done
  done
  if [[ -z "$bad" ]]; then ok "7. instances drop NET_ADMIN/SYS_ADMIN/SYS_PTRACE"
  else ko "7. instances drop dangerous caps" "$bad"; fi
fi

# 8. gVisor (runsc) for the machine sandbox, else a warning (degraded, not a failure).
if docker info --format '{{json .Runtimes}}' 2>/dev/null | grep -q '"runsc"'; then
  ok "8. gVisor (runsc) available for machine/attackbox"
else
  warn "8. gVisor (runsc) not installed" "machine challenges and attackboxes run degraded on runc"
fi

echo
printf '%s%d passed%s, %s%d failed%s\n' "$G" "$pass" "$N" \
  "$([[ $fail -gt 0 ]] && echo "$R")" "$fail" "$N"
[[ $fail -eq 0 ]]
