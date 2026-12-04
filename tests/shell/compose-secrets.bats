#!/usr/bin/env bats
# Secrets reach services through Vault only (§14.2). The generated .env holds the bootstrap admin
# password, so it must never be handed to a service wholesale (env_file) and only vault-init may
# reference it. Checked on the raw compose files: `compose config` would inline the local .env.

setup() {
  python3 -c 'import yaml' 2>/dev/null || skip "python3 with PyYAML not available"
  cd "$BATS_TEST_DIRNAME/../.."
}

services_with() { # <python predicate on (name, service)> for every compose file
  python3 - "$1" docker-compose*.yml <<'PY'
import sys, yaml
pred = eval("lambda name, svc: " + sys.argv[1])
hits = set()
for path in sys.argv[2:]:
    doc = yaml.safe_load(open(path)) or {}
    for name, svc in (doc.get("services") or {}).items():
        if pred(name, svc or {}):
            hits.add(name)
print(sorted(hits))
PY
}

@test "no service uses env_file" {
  run services_with '"env_file" in svc'
  [ "$output" = "[]" ]
}

@test "only vault-init references the bootstrap admin password" {
  run services_with '"ADMIN_PASSWORD" in str(svc.get("environment"))'
  [ "$output" = "['vault-init']" ]
}
