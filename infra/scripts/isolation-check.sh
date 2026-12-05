#!/usr/bin/env bash
# Isolation verification (§B7, §14, §18.4): probes a running FlagHub host and prints PASS/FAIL.
#
#   infra/scripts/isolation-check.sh          static checks (no provisioning): proxy, socket,
#                                             an egress-blocked probe network, dropped caps, gVisor.
#   infra/scripts/isolation-check.sh --live   the §D1 list: provisions two throwaway teams, starts a
#                                             machine, a lab and two attackboxes, and asserts every
#                                             isolation property against the real containers, then
#                                             tears the challenges down again.
#
# Exit status: 0 when every check passes (warnings do not fail), 1 otherwise.
# Env: FLAGHUB_URL (default https://localhost:HTTPS_PORT or :8443), ISOLATION_LIVE=1 forces --live.
set -Euo pipefail

if [[ -t 1 ]]; then G=$'\e[32m' R=$'\e[31m' Y=$'\e[33m' N=$'\e[0m'; else G='' R='' Y='' N=''; fi
pass=0 fail=0
ok()   { pass=$((pass + 1)); printf '%sPASS%s  %s\n' "$G" "$N" "$1"; }
ko()   { fail=$((fail + 1)); printf '%sFAIL%s  %s%s\n' "$R" "$N" "$1" "${2:+ ($2)}"; }
warn() { printf '%sWARN%s  %s%s\n' "$Y" "$N" "$1" "${2:+ ($2)}"; }
skip() { printf '....  %s%s\n' "$1" "${2:+ ($2)}"; }

LIVE=0
[[ "${1:-}" == --live || "${ISOLATION_LIVE:-0}" == 1 ]] && LIVE=1

command -v docker >/dev/null || { echo "docker not found" >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "docker daemon not reachable" >&2; exit 1; }

PROBE_IMG="${ISOLATION_PROBE_IMAGE:-alpine:3.20}"
PROBE_NET="fh-isolation-probe"

# ---------------------------------------------------------------------------
# Static checks — platform invariants that need no challenge to be running.
# ---------------------------------------------------------------------------
static_checks() {
  echo "== Static isolation checks =="

  # 1. The Docker proxy forbids container exec (the API/orchestrator can never run commands in a box).
  local proxy execv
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
  local api
  api="$(docker ps --format '{{.Names}}' | grep -E '(^|_|-)api($|_|-)' | grep -v proxy | head -n1 || true)"
  if [[ -z "$api" ]]; then
    skip "2. API has no Docker socket" "api not running"
  elif grep -q 'docker.sock' <<<"$(docker inspect "$api" --format '{{range .Mounts}}{{println .Source}}{{end}}')"; then
    ko "2. API has no Docker socket" "docker.sock is mounted into the api"
  else
    ok "2. API has no Docker socket"
  fi

  # Build a probe network exactly like an egress-blocked instance network.
  docker network create --internal --driver bridge \
    --opt com.docker.network.bridge.enable_ip_masquerade=false \
    --opt com.docker.network.bridge.enable_icc=true \
    --label flaghub.isolation-probe=true "$PROBE_NET" >/dev/null 2>&1 \
    || { echo "could not create probe network" >&2; exit 1; }
  docker pull -q "$PROBE_IMG" >/dev/null 2>&1 || true
  probe() { docker run --rm --name fh-iso-probe --network "$PROBE_NET" \
    --cap-drop ALL --label flaghub.isolation-probe=true "$PROBE_IMG" sh -c "$1" 2>&1; }

  # 3. The network is marked internal (Docker drops all off-network traffic).
  local internal
  internal="$(docker network inspect "$PROBE_NET" --format '{{.Internal}}')"
  if [[ "$internal" == "true" ]]; then ok "3. instance network is internal"
  else ko "3. instance network is internal" "Internal=$internal"; fi

  # 4. No egress to the internet by IP (routing/masquerade off).
  if probe 'wget -q -T 3 -O - http://1.1.1.1/ >/dev/null 2>&1'; then
    ko "4. no internet egress (IP)" "reached 1.1.1.1"; else ok "4. no internet egress (IP)"; fi

  # 5. No DNS resolution of external names either.
  if probe 'nslookup -timeout=3 example.com >/dev/null 2>&1'; then
    ko "5. no external DNS" "resolved example.com"; else ok "5. no external DNS"; fi

  # 6. No path to the platform: the API/edge must be unreachable from an instance network.
  # shellcheck disable=SC2016  # $h is expanded by the probe's shell, not this one
  if probe 'for h in api waf flaghub-api flaghub-waf; do wget -q -T 2 -O - "http://$h/" >/dev/null 2>&1 && exit 0; done; exit 1'; then
    ko "6. platform unreachable from instances" "reached a platform service"
  else ok "6. platform unreachable from instances"; fi

  # 7. Running instances/attackboxes drop dangerous capabilities.
  local boxes bad caps id c
  mapfile -t boxes < <(docker ps -q --filter label=flaghub.instance=true; docker ps -q --filter label=flaghub.attackbox=true)
  if [[ ${#boxes[@]} -eq 0 ]]; then
    skip "7. instances drop NET_ADMIN/SYS_ADMIN/SYS_PTRACE" "no running instances or attackboxes"
  else
    bad=""
    for id in "${boxes[@]}"; do
      caps="$(docker inspect "$id" --format '{{range .HostConfig.CapAdd}}{{println .}}{{end}}' 2>/dev/null | tr '[:lower:]' '[:upper:]')"
      for c in NET_ADMIN SYS_ADMIN SYS_PTRACE; do
        grep -qw "$c" <<<"$caps" && bad="$bad $(docker inspect "$id" --format '{{.Name}}'):$c"
      done
    done
    if [[ -z "$bad" ]]; then ok "7. instances drop NET_ADMIN/SYS_ADMIN/SYS_PTRACE"
    else ko "7. instances drop dangerous caps" "$bad"; fi
  fi

  # 8. gVisor (runsc) for the machine sandbox, else a warning (degraded, not a failure).
  if grep -q '"runsc"' <<<"$(docker info --format '{{json .Runtimes}}' 2>/dev/null)"; then
    ok "8. gVisor (runsc) available for machine/attackbox"
  else
    warn "8. gVisor (runsc) not installed" "machine challenges and attackboxes run degraded on runc"
  fi

  docker rm -f fh-iso-probe >/dev/null 2>&1 || true
  docker network rm "$PROBE_NET" >/dev/null 2>&1 || true
}

# ---------------------------------------------------------------------------
# Live checks (§D1) — provision two teams and probe the real containers.
# ---------------------------------------------------------------------------
BASE="" API="" TOKA="" TOKB="" TEAMA="" TEAMB=""
declare -A IID   # slug -> instance id for team A
PASSWORD='Correct-Horse-42!'

jqget() { jq -r "$1" 2>/dev/null; }
curljson() { curl -sk "$@"; }

# Register + log in a throwaway user and create a team; echoes "<token> <teamId>".
provision_team() {
  local u="$1" tok team
  curl -sk -o /dev/null -X POST "$API/auth/register" -H 'content-type: application/json' \
    -d "{\"email\":\"$u@iso.test\",\"username\":\"$u\",\"password\":\"$PASSWORD\",\"acceptTerms\":true}"
  tok="$(curljson -X POST "$API/auth/login" -H 'content-type: application/json' \
    -d "{\"login\":\"$u\",\"password\":\"$PASSWORD\"}" | jqget .accessToken)"
  [[ -z "$tok" || "$tok" == null ]] && { echo "" ; return 1; }
  curl -sk -o /dev/null -X POST "$API/teams" -H "authorization: Bearer $tok" \
    -H 'content-type: application/json' -d "{\"name\":\"ISO $u\"}"
  team="$(curljson "$API/auth/me" -H "authorization: Bearer $tok" | jqget .team.id)"
  echo "$tok $team"
}

# Wait until a condition command succeeds, up to N seconds.
wait_for() { local secs="$1"; shift; local t=0; while (( t < secs )); do "$@" && return 0; sleep 3; t=$((t + 3)); done; return 1; }

cid_of() { curljson "$API/challenges" -H "authorization: Bearer $TOKA" | jqget ".[] | select(.slug==\"$1\") | .id"; }
start_instance() { # <slug> -> sets IID[slug]
  local slug="$1" cid iid
  cid="$(cid_of "$slug")"
  iid="$(curljson -X POST "$API/challenges/$cid/instance" -H "authorization: Bearer $TOKA" | jqget .id)"
  IID["$slug"]="$iid"
}
instance_running() { # <slug>
  local cid; cid="$(cid_of "$1")"
  [[ "$(curljson "$API/challenges/$cid/instance" -H "authorization: Bearer $TOKA" | jqget .status)" == RUNNING ]]
}
abx_running() { [[ "$(curljson "$API/attackbox" -H "authorization: Bearer $1" | jqget .status)" == RUNNING ]]
}
abx_on_dmz() { grep -qi dmz <<<"$(curljson "$API/attackbox" -H "authorization: Bearer $TOKA" | jqget '.ips[].label')"; }

container() { docker ps -q --filter "label=$1" --filter "label=$2" | head -n1; }
ips_of() { docker inspect "$1" --format '{{range .NetworkSettings.Networks}}{{println .IPAddress}}{{end}}' 2>/dev/null | grep -v '^$'; }
# Can <container> open a TCP connection to any of <ip-list> on <port>? (needs nc in the container)
reaches() { local c="$1" port="$2"; shift 2; local ip; for ip in "$@"; do
  docker exec "$c" sh -c "nc -z -w2 $ip $port" >/dev/null 2>&1 && return 0; done; return 1; }

cleanup_live() {
  [[ -z "$API" ]] && return 0
  local slug cid
  for slug in "${!IID[@]}"; do cid="$(cid_of "$slug")"; [[ -n "$cid" ]] &&
    curl -sk -o /dev/null -X DELETE "$API/challenges/$cid/instance" -H "authorization: Bearer $TOKA" || true; done
  [[ -n "$TOKA" ]] && curl -sk -o /dev/null -X DELETE "$API/attackbox" -H "authorization: Bearer $TOKA" || true
  [[ -n "$TOKB" ]] && curl -sk -o /dev/null -X DELETE "$API/attackbox" -H "authorization: Bearer $TOKB" || true
}

live_checks() {
  command -v jq >/dev/null || { echo "jq is required for --live" >&2; exit 1; }
  command -v curl >/dev/null || { echo "curl is required for --live" >&2; exit 1; }
  local port; port="$(grep -m1 '^HTTPS_PORT=' .env 2>/dev/null | cut -d= -f2 | tr -d '[:space:]')"
  BASE="${FLAGHUB_URL:-https://localhost:${port:-8443}}"; API="$BASE/api/v1"
  trap cleanup_live EXIT

  echo "== Live isolation checks (§D1) against $BASE =="
  local sfx; sfx="$(date +%s)"
  read -r TOKA TEAMA <<<"$(provision_team "isoa$sfx")"
  read -r TOKB TEAMB <<<"$(provision_team "isob$sfx")"
  [[ -z "$TOKA" || -z "$TOKB" ]] && { ko "provision two teams" "registration/login failed"; return; }
  ok "provisioned two throwaway teams"

  start_instance machine-lighthouse
  start_instance lab-corp-breach
  start_instance web-sqli-login
  curl -sk -o /dev/null -X POST "$API/attackbox" -H "authorization: Bearer $TOKA"
  curl -sk -o /dev/null -X POST "$API/attackbox" -H "authorization: Bearer $TOKB"

  wait_for 180 instance_running machine-lighthouse || { ko "lighthouse reaches RUNNING"; return; }
  wait_for 180 instance_running lab-corp-breach || { ko "corp-breach reaches RUNNING"; return; }
  wait_for 120 instance_running web-sqli-login || warn "web-sqli reaches RUNNING" "strict sample skipped"
  wait_for 120 abx_running "$TOKA" || { ko "attackbox A reaches RUNNING"; return; }
  wait_for 120 abx_running "$TOKB" || { ko "attackbox B reaches RUNNING"; return; }
  wait_for 90 abx_on_dmz || warn "attackbox A attaches to the lab dmz" "dmz reachability check may skip"

  local LH WEB DB ADMIN ABXA ABXB STRICT
  LH="$(container flaghub.instanceId="${IID[machine-lighthouse]}" flaghub.host=lighthouse)"
  WEB="$(container flaghub.instanceId="${IID[lab-corp-breach]}" flaghub.host=web)"
  DB="$(container flaghub.instanceId="${IID[lab-corp-breach]}" flaghub.host=db)"
  ADMIN="$(container flaghub.instanceId="${IID[lab-corp-breach]}" flaghub.host=admin)"
  ABXA="$(container flaghub.attackbox=true flaghub.teamId="$TEAMA")"
  ABXB="$(container flaghub.attackbox=true flaghub.teamId="$TEAMB")"
  STRICT="$(docker ps -q --filter label=flaghub.instanceId="${IID[web-sqli-login]}" | head -n1)"

  # D1.1 — from the lighthouse instance (root inside), no egress to the internet.
  if [[ -n "$LH" ]]; then
    if docker exec "$LH" python3 -c "import socket; socket.setdefaulttimeout(3); socket.create_connection(('1.1.1.1',80))" >/dev/null 2>&1; then
      ko "D1.1 lighthouse has no internet egress" "reached 1.1.1.1:80"
    else ok "D1.1 lighthouse has no internet egress"; fi
  else skip "D1.1 lighthouse egress" "container not found"; fi

  # D1.2 — the attackbox cannot reach the platform (names don't resolve / IPs unreachable).
  if [[ -n "$ABXA" ]]; then
    if reaches "$ABXA" 3000 api || reaches "$ABXA" 5432 postgres || reaches "$ABXA" 8200 vault; then
      ko "D1.2 attackbox cannot reach the platform" "reached api/postgres/vault"
    else ok "D1.2 attackbox cannot reach api:3000, postgres:5432, vault:8200"; fi
  else skip "D1.2 attackbox→platform" "attackbox A not found"; fi

  # D1.3 — the attackbox reaches the lab dmz host, but not the internal ones.
  if [[ -n "$ABXA" && -n "$WEB" && -n "$DB" && -n "$ADMIN" ]]; then
    local webips dbips adminips
    mapfile -t webips < <(ips_of "$WEB"); mapfile -t dbips < <(ips_of "$DB"); mapfile -t adminips < <(ips_of "$ADMIN")
    if reaches "$ABXA" 80 "${webips[@]}" && ! reaches "$ABXA" 5432 "${dbips[@]}" && ! reaches "$ABXA" 22 "${adminips[@]}"; then
      ok "D1.3 attackbox reaches dmz web, not internal db/admin"
    else
      ko "D1.3 attackbox reaches only the dmz" "web reachable=$(reaches "$ABXA" 80 "${webips[@]}" && echo y || echo n) db=$(reaches "$ABXA" 5432 "${dbips[@]}" && echo y || echo n) admin=$(reaches "$ABXA" 22 "${adminips[@]}" && echo y || echo n)"
    fi
    # D1.4 — team B's attackbox cannot reach team A's lab at all.
    if [[ -n "$ABXB" ]]; then
      if reaches "$ABXB" 80 "${webips[@]}"; then ko "D1.4 other team cannot reach the lab" "team B reached team A web"
      else ok "D1.4 team B's attackbox cannot reach team A's instances"; fi
    else skip "D1.4 cross-team instance isolation" "attackbox B not found"; fi
  else skip "D1.3 dmz reachability" "lab containers not found"; fi

  # D1.5 — a used ticket replays as 401; a ticket minted for team B is refused for team A's box (404).
  local aurl burl boxA jwtB code1 code2 codeX
  aurl="$(curljson -X POST "$API/attackbox/ticket" -H "authorization: Bearer $TOKA" | jqget .url)"
  if [[ -n "$aurl" && "$aurl" != null ]]; then
    boxA="$(sed -E 's#^/terminal/([^/]+)/.*#\1#' <<<"$aurl")"
    code1="$(curl -sk -o /dev/null -w '%{http_code}' "$BASE$aurl")"
    code2="$(curl -sk -o /dev/null -w '%{http_code}' "$BASE$aurl")"
    burl="$(curljson -X POST "$API/attackbox/ticket" -H "authorization: Bearer $TOKB" | jqget .url)"
    jwtB="$(sed -E 's#.*[?]t=##' <<<"$burl")"
    codeX="$(curl -sk -o /dev/null -w '%{http_code}' "$BASE/terminal/$boxA/?t=$jwtB")"
    if [[ "$code1" == 303 && "$code2" == 401 && ( "$codeX" == 404 || "$codeX" == 401 ) ]]; then
      ok "D1.5 ticket single-use (303 then 401); cross-team ticket refused ($codeX)"
    else ko "D1.5 ticket replay / cross-team" "first=$code1 replay=$code2 crossteam=$codeX"; fi
  else skip "D1.5 ticket checks" "no ticket issued"; fi

  # D1.6 — docker inspect: machine runs under runsc with no-new-privileges; strict drops privileges too.
  if [[ -n "$LH" ]]; then
    local runtime caps
    runtime="$(docker inspect "$LH" --format '{{.HostConfig.Runtime}}')"
    caps="$(docker inspect "$LH" --format '{{range .HostConfig.CapAdd}}{{println .}}{{end}}' | tr '[:lower:]' '[:upper:]')"
    # A machine deliberately keeps new privileges (sudo/SUID privesc is the point); it is isolated by
    # gVisor + a scoped cap set instead. runc only when gVisor is absent.
    local runsc_ok="y"; grep -q '"runsc"' <<<"$(docker info --format '{{json .Runtimes}}')" || runsc_ok="n"
    if { [[ "$runtime" == runsc ]] || [[ "$runsc_ok" == n ]]; } \
        && ! grep -qw SYS_ADMIN <<<"$caps" && ! grep -qw NET_ADMIN <<<"$caps" && ! grep -qw SYS_PTRACE <<<"$caps"; then
      ok "D1.6 machine profile: runtime=$runtime, scoped caps (no SYS_ADMIN/NET_ADMIN/SYS_PTRACE)"
    else ko "D1.6 machine profile settings" "runtime=$runtime"; fi
  else skip "D1.6 machine inspect" "lighthouse not found"; fi
  if [[ -n "$STRICT" ]]; then
    local snnp sruntime
    snnp="$(docker inspect "$STRICT" --format '{{range .HostConfig.SecurityOpt}}{{println .}}{{end}}' | grep -c no-new-privileges || true)"
    sruntime="$(docker inspect "$STRICT" --format '{{.HostConfig.Runtime}}')"
    if [[ "$snnp" -ge 1 ]]; then ok "D1.6 strict profile: no-new-privileges (runtime=${sruntime:-default})"
    else ko "D1.6 strict profile no-new-privileges" "nnp=$snnp"; fi
  else skip "D1.6 strict inspect" "web-sqli not found"; fi

  # D1.7 — no FLAG in any process environment readable by the foothold user.
  if [[ -n "$WEB" ]]; then
    # PID 1 is the Flask app (dropped to www-data via `env -i … setpriv`). Read its environ as the
    # foothold user — not /proc/*/, which would also match the probe's own env that `docker exec`
    # seeds from the container config.
    if docker exec -u www-data "$WEB" sh -c 'tr "\0" "\n" < /proc/1/environ 2>/dev/null | grep -q FLAG'; then
      ko "D1.7 no FLAG in process environments" "FLAG present in the service process environ"
    else ok "D1.7 no FLAG in the service process environ (foothold user)"; fi
  else skip "D1.7 environ check" "web container not found"; fi

  # D1.8 — more instances than the per-team cap are refused with 429.
  local extra
  extra="$(cid_of web-jwt-none)"; [[ -z "$extra" || "$extra" == null ]] && extra="$(cid_of pwn-bof-basic)"
  if [[ -n "$extra" && "$extra" != null ]]; then
    local code; code="$(curl -sk -o /dev/null -w '%{http_code}' -X POST "$API/challenges/$extra/instance" -H "authorization: Bearer $TOKA")"
    if [[ "$code" == 429 ]]; then ok "D1.8 per-team instance cap enforced (429)"
    else ko "D1.8 instance cap" "a 4th start returned $code, expected 429"; fi
  else skip "D1.8 instance cap" "no extra challenge to start"; fi
}

if [[ "$LIVE" == 1 ]]; then
  static_checks
  echo
  live_checks
else
  static_checks
fi

echo
printf '%s%d passed%s, %s%d failed%s\n' "$G" "$pass" "$N" \
  "$([[ $fail -gt 0 ]] && echo "$R")" "$fail" "$N"
[[ $fail -eq 0 ]]
