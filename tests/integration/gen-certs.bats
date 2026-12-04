#!/usr/bin/env bats
# Integration tests for infra/init (runs the init image against a throwaway directory).

setup_file() {
  docker info >/dev/null 2>&1 || skip "docker not available"
  export IMG="flaghub-test/init:bats"
  docker build -q -t "$IMG" "$BATS_TEST_DIRNAME/../../infra/init" >/dev/null
}

setup() {
  docker info >/dev/null 2>&1 || skip "docker not available"
  VOL="flaghub-test-certs-$$-$BATS_TEST_NUMBER"
  docker volume create "$VOL" >/dev/null
}

teardown() { [ -n "${VOL:-}" ] && docker volume rm -f "$VOL" >/dev/null 2>&1 || true; }

gen() { docker run --rm -e PUBLIC_HOST="$1" -v "$VOL:/certs" "$IMG"; }
inspect() { docker run --rm -v "$VOL:/certs" --entrypoint sh "$IMG" -c "$1"; }

@test "issues CA + server cert with the expected SANs for an IP host" {
  run gen 192.168.1.50
  [ "$status" -eq 0 ]
  [[ "$output" == *"issued certificate for 192.168.1.50"* ]]
  run inspect 'openssl x509 -in /certs/server.crt -noout -ext subjectAltName'
  [[ "$output" == *"IP Address:192.168.1.50"* ]]
  [[ "$output" == *"DNS:localhost"* ]]
  [[ "$output" == *"DNS:vault"* ]]
  [[ "$output" == *"IP Address:127.0.0.1"* ]]
}

@test "uses a DNS SAN for hostnames" {
  gen ctf.example.org
  run inspect 'openssl x509 -in /certs/server.crt -noout -ext subjectAltName'
  [[ "$output" == *"DNS:ctf.example.org"* ]]
}

@test "server cert verifies against the CA and is a non-CA serverAuth cert" {
  gen localhost
  run inspect 'openssl verify -CAfile /certs/ca.crt /certs/server.crt'
  [ "$status" -eq 0 ]
  run inspect 'openssl x509 -in /certs/server.crt -noout -ext extendedKeyUsage,basicConstraints'
  [[ "$output" == *"TLS Web Server Authentication"* ]]
  [[ "$output" == *"CA:FALSE"* ]]
}

@test "keys have restrictive permissions and the CA key is not kept" {
  gen localhost
  run inspect 'stat -c "%n %a %u:%g" /certs/server.key /certs/vault.key /certs/ca.crt; ls /certs'
  [[ "$output" == *"/certs/server.key 640 0:101"* ]]
  [[ "$output" == *"/certs/vault.key 600 100:1000"* ]]
  [[ "$output" == *"/certs/ca.crt 644"* ]]
  [[ "$output" != *"ca.key"* ]]
  [[ "$output" != *".csr"* ]]
}

@test "server.key and vault.key are the same key matching the certificate" {
  gen localhost
  run inspect 'a=$(openssl pkey -in /certs/server.key -pubout | sha256sum); b=$(openssl pkey -in /certs/vault.key -pubout | sha256sum); c=$(openssl x509 -in /certs/server.crt -noout -pubkey | sha256sum); [ "$a" = "$b" ] && [ "$a" = "$c" ]'
  [ "$status" -eq 0 ]
}

@test "is idempotent for the same host" {
  gen localhost
  before="$(inspect 'sha256sum /certs/server.crt')"
  run gen localhost
  [[ "$output" == *"up to date"* ]]
  [ "$(inspect 'sha256sum /certs/server.crt')" = "$before" ]
}

@test "regenerates when PUBLIC_HOST changes" {
  gen localhost
  before="$(inspect 'sha256sum /certs/server.crt')"
  run gen 10.0.0.7
  [[ "$output" == *"issued"* ]]
  [ "$(inspect 'sha256sum /certs/server.crt')" != "$before" ]
  [ "$(inspect 'cat /certs/host.txt')" = "10.0.0.7" ]
}

@test "regenerates when a key file is missing" {
  gen localhost
  inspect 'rm /certs/vault.key'
  run gen localhost
  [[ "$output" == *"issued"* ]]
}

@test "rejects hosts with shell or SAN metacharacters" {
  for h in 'evil,DNS:x' 'a b' 'x;rm -rf /' 'a/b'; do
    run gen "$h"
    [ "$status" -ne 0 ]
    [[ "$output" == *"invalid PUBLIC_HOST"* ]]
  done
}

@test "empty PUBLIC_HOST falls back to localhost" {
  run gen ''
  [ "$status" -eq 0 ]
  [ "$(inspect 'cat /certs/host.txt')" = "localhost" ]
}
