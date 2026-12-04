#!/usr/bin/env bats
# Unit tests for the ./flaghub wrapper helpers (sourced, main is not executed).

setup() {
  ROOT="$BATS_TEST_DIRNAME/../.."
  TMP="$(mktemp -d)"
  export ENV_FILE="$TMP/.env" ENV_EXAMPLE="$TMP/.env.example"
  cp "$ROOT/.env.example" "$ENV_EXAMPLE"
  # shellcheck source=../../flaghub
  source "$ROOT/flaghub"
  set +e +u   # bats manages errors itself
}

teardown() { rm -rf "$TMP"; }

@test "sourcing does not run main" {
  run bash -c "source '$ROOT/flaghub'; echo sourced"
  [ "$status" -eq 0 ]
  [ "$output" = "sourced" ]
}

@test "env_get strips inline comments and quotes" {
  cp "$ENV_EXAMPLE" "$ENV_FILE"
  [ "$(env_get PUBLIC_HOST)" = "auto" ]
  [ "$(env_get CTF_NAME)" = "FlagHub CTF" ]
  [ "$(env_get HTTPS_PORT)" = "8443" ]
  [ "$(env_get SEED_DEMO_DATA)" = "true" ]
}

@test "env_get: missing key or file prints nothing" {
  [ -z "$(env_get NOPE)" ]
  cp "$ENV_EXAMPLE" "$ENV_FILE"
  [ -z "$(env_get NOPE)" ]
}

@test "env_get: last occurrence wins, values may contain '=' and '#'" {
  printf 'A=1\nA=2\nB=x=y\nC=pa#ss\nD='"'"'single # q'"'"'\n' >"$ENV_FILE"
  [ "$(env_get A)" = "2" ]
  [ "$(env_get B)" = "x=y" ]
  [ "$(env_get C)" = "pa#ss" ]
  [ "$(env_get D)" = "single # q" ]
}

@test "env_get does not match key prefixes" {
  printf 'HTTPS_PORT_X=1\nHTTPS_PORT=2\n' >"$ENV_FILE"
  [ "$(env_get HTTPS_PORT)" = "2" ]
}

@test "env_set replaces in place, appends when missing, keeps other lines" {
  printf '# c\nA=1\nB=2' >"$ENV_FILE"     # no trailing newline
  env_set A 9
  env_set C 'with spaces & slashes/\\'
  run cat "$ENV_FILE"
  [ "${lines[0]}" = "# c" ]
  [ "${lines[1]}" = "A=9" ]
  [ "${lines[2]}" = "B=2" ]
  [ "${lines[3]}" = 'C=with spaces & slashes/\\' ]
  [ "$(stat -c %a "$ENV_FILE")" = "600" ]
}

@test "env_set does not touch keys sharing a prefix" {
  printf 'AB=1\nA=2\n' >"$ENV_FILE"
  env_set A 3
  [ "$(env_get AB)" = "1" ]
  [ "$(env_get A)" = "3" ]
}

@test "gen_secret returns alphanumeric strings of the requested length" {
  s="$(gen_secret 24)"
  [ "${#s}" -eq 24 ]
  [[ "$s" =~ ^[A-Za-z0-9]+$ ]]
  [ "$(gen_secret 24)" != "$s" ]
  d="$(gen_secret)"
  [ "${#d}" -eq 32 ]
}

@test "ensure_env creates .env, generates secrets and resolves auto values" {
  detect_host() { echo 10.1.2.3; }
  detect_sock() { echo /run/user/1000/docker.sock; }
  ensure_env >/dev/null
  [ -f "$ENV_FILE" ]
  ! grep -q __GENERATE__ "$ENV_FILE"
  pw="$(env_get ADMIN_PASSWORD)"
  [ "${#pw}" -eq 24 ]
  [ "$(env_get PUBLIC_HOST_RESOLVED)" = "10.1.2.3" ]
  [ "$(env_get DOCKER_SOCK_RESOLVED)" = "/run/user/1000/docker.sock" ]
  [ "$(stat -c %a "$ENV_FILE")" = "600" ]
}

@test "ensure_env is idempotent and never regenerates existing secrets" {
  detect_host() { echo 10.1.2.3; }
  detect_sock() { echo /var/run/docker.sock; }
  ensure_env >/dev/null
  first="$(env_get ADMIN_PASSWORD)"
  ensure_env >/dev/null
  [ "$(env_get ADMIN_PASSWORD)" = "$first" ]
  [ "$(grep -c '^PUBLIC_HOST_RESOLVED=' "$ENV_FILE")" -eq 1 ]
}

@test "ensure_env honours explicit PUBLIC_HOST and DOCKER_SOCK" {
  sed -e 's/^PUBLIC_HOST=.*/PUBLIC_HOST=ctf.example.org/' -e 's|^DOCKER_SOCK=.*|DOCKER_SOCK=/custom.sock|' \
    "$ENV_EXAMPLE" >"$ENV_FILE"
  detect_host() { echo SHOULD-NOT-BE-USED; }
  detect_sock() { echo SHOULD-NOT-BE-USED; }
  ensure_env >/dev/null
  [ "$(env_get PUBLIC_HOST_RESOLVED)" = "ctf.example.org" ]
  [ "$(env_get DOCKER_SOCK_RESOLVED)" = "/custom.sock" ]
}

@test "ensure_env fails clearly without .env.example" {
  rm -f "$ENV_EXAMPLE"
  run ensure_env
  [ "$status" -ne 0 ]
  [[ "$output" == *".env.example"* ]]
}

@test "valid_port_range" {
  valid_port_range 40000-40199
  valid_port_range 1024-1024
  ! valid_port_range 80-90
  ! valid_port_range 40199-40000
  ! valid_port_range 40000-70000
  ! valid_port_range abc
  ! valid_port_range 40000
}

@test "detect_sock prefers the docker context unix socket" {
  docker() { echo "unix:///run/user/42/docker.sock"; }
  [ "$(detect_sock)" = "/run/user/42/docker.sock" ]
}

@test "detect_sock falls back to XDG_RUNTIME_DIR then /var/run" {
  docker() { echo "tcp://1.2.3.4:2375"; }
  XDG_RUNTIME_DIR="$TMP"
  [ "$(detect_sock)" = "/var/run/docker.sock" ]
  python3 -c "import socket,sys; s=socket.socket(socket.AF_UNIX); s.bind(sys.argv[1])" "$TMP/docker.sock"
  [ "$(detect_sock)" = "$TMP/docker.sock" ]
}

@test "detect_host returns an address or localhost" {
  ip() { echo "1.1.1.1 via 172.17.0.1 dev eth0 src 172.17.0.5 uid 1000"; }
  [ "$(detect_host)" = "172.17.0.5" ]
  ip() { return 1; }
  ipconfig() { return 1; }
  [ "$(detect_host)" = "localhost" ]
}

@test "help lists every command; unknown command fails" {
  run "$ROOT/flaghub" help
  [ "$status" -eq 0 ]
  for c in up down restart logs status dev test challenges doctor creds reset; do
    [[ "$output" == *"./flaghub $c"* ]] || [[ "$output" == *"./flaghub [$c]"* ]]
  done
  run "$ROOT/flaghub" frobnicate
  [ "$status" -ne 0 ]
  [[ "$output" == *"Unknown command: frobnicate"* ]]
}

@test "reset aborts unless the user types yes" {
  run bash -c "echo no | '$ROOT/flaghub' reset"
  [ "$status" -ne 0 ]
  [[ "$output" == *Aborted* ]]
}

@test "creds prints admin credentials from .env" {
  printf 'ADMIN_EMAIL=a@b.c\nADMIN_PASSWORD=s3cret\n' >"$ENV_FILE"
  run creds
  [[ "$output" == *"a@b.c / s3cret"* ]]
}

@test "image_targets: single images, lab host images and the attackbox" {
  FLAGHUB_ROOT="$TMP/root"
  mkdir -p "$FLAGHUB_ROOT/challenges/web-one" "$FLAGHUB_ROOT/challenges/lab-x/hosts/web" \
    "$FLAGHUB_ROOT/challenges/lab-x/hosts/db" "$FLAGHUB_ROOT/challenges/static-only" \
    "$FLAGHUB_ROOT/challenges/lab-x/hosts/notes" "$FLAGHUB_ROOT/infra/attackbox"
  touch "$FLAGHUB_ROOT/challenges/web-one/Dockerfile" \
    "$FLAGHUB_ROOT/challenges/lab-x/hosts/web/Dockerfile" \
    "$FLAGHUB_ROOT/challenges/lab-x/hosts/db/Dockerfile" \
    "$FLAGHUB_ROOT/infra/attackbox/Dockerfile"
  run image_targets
  [ "$status" -eq 0 ]
  [ "${#lines[@]}" -eq 4 ]
  [[ "$output" == *$'flaghub/chal-lab-x-db:latest\t'"$FLAGHUB_ROOT/challenges/lab-x/hosts/db"* ]]
  [[ "$output" == *$'flaghub/chal-lab-x-web:latest\t'* ]]
  [[ "$output" == *$'flaghub/chal-web-one:latest\t'"$FLAGHUB_ROOT/challenges/web-one"* ]]
  [[ "$output" == *$'flaghub/attackbox:latest\t'"$FLAGHUB_ROOT/infra/attackbox"* ]]
  [[ "$output" != *static-only* && "$output" != *notes* ]]
}

@test "image_targets on the real repository covers every challenge Dockerfile and the attackbox" {
  FLAGHUB_ROOT="$ROOT"
  run image_targets
  expected=$(find "$ROOT/challenges" -name Dockerfile | wc -l)
  [ "${#lines[@]}" -eq $((expected + 1)) ]
  [[ "$output" == *flaghub/attackbox:latest* ]]
}

@test "sandbox_report: gVisor available or a degraded warning with an install hint" {
  docker() { echo '{"io.containerd.runc.v2":{},"runc":{},"runsc":{"path":"/usr/bin/runsc"}}'; }
  run sandbox_report
  [[ "$output" == *"gVisor (runsc) available"* ]]
  docker() { echo '{"runc":{}}'; }
  run sandbox_report
  [ "$status" -eq 0 ]
  [[ "$output" == *"sandbox degraded"* ]]
  [[ "$output" == *gvisor.dev* ]]
}

@test "kill_instances removes instances and attackboxes, disconnects networks before removing them" {
  calls="$TMP/calls"
  docker() {
    echo "$*" >>"$calls"
    case "$*" in
      "ps -aq --filter label=flaghub.instance=true") echo c1 ;;
      "ps -aq --filter label=flaghub.attackbox=true") echo abx1 ;;
      "network ls -q --filter label=flaghub.instance=true") echo n1 ;;
      "network ls -q --filter label=flaghub.terminal=true") echo term1 ;;
      "network inspect"*term1) echo "gateway1 " ;;
      "network inspect"*) echo "" ;;
    esac
  }
  run kill_instances
  [ "$status" -eq 0 ]
  grep -qx "rm -f c1 abx1" "$calls"
  grep -qx "network rm n1" "$calls"
  # the gateway is disconnected from the terminal network before the network is removed
  d=$(grep -n "network disconnect -f term1 gateway1" "$calls" | cut -d: -f1)
  r=$(grep -n "network rm term1" "$calls" | cut -d: -f1)
  [ -n "$d" ] && [ -n "$r" ] && [ "$d" -lt "$r" ]
}

@test "kill_instances is quiet when nothing runs" {
  docker() { :; }
  run kill_instances
  [ "$status" -eq 0 ]
  [ -z "$output" ]
}
