#!/usr/bin/env bats
# Tests for scripts/contributors.sh

setup() {
  SCRIPT="$BATS_TEST_DIRNAME/../../scripts/contributors.sh"
  REPO="$(mktemp -d)"
  cd "$REPO"
  git init -q -b main
  git config user.name tester
  git config user.email tester@example.com
  git config commit.gpgsign false
  commit() { echo "$RANDOM" >>f; git add f; git commit -q -m "$1" -m "body" -m "Contributor: $2"; }
  commit "feat: one" ROLE_TL
  commit "fix: two" ROLE_PM
  commit "chore: three" ROLE_TL
  printf '# comment\nROLE_TL=alice <alice@42.fr>\n\nROLE_PM=bob   # trailing comment\n' >map
}

teardown() { rm -rf "$REPO"; }

@test "list counts commits per trailer value" {
  run "$SCRIPT" list
  [ "$status" -eq 0 ]
  [[ "$output" == *"2 ROLE_TL"* ]]
  [[ "$output" == *"1 ROLE_PM"* ]]
}

@test "apply rewrites trailers and keeps subjects and bodies" {
  run "$SCRIPT" apply map
  [ "$status" -eq 0 ]
  run git log --format='%s|%(trailers:key=Contributor,valueonly)' --reverse
  [[ "${lines[0]}" == "feat: one|alice" ]]
  [[ "${lines[1]}" == "fix: two|bob" ]]
  [[ "${lines[2]}" == "chore: three|alice" ]]
  run git log -1 --format=%b
  [[ "$output" == *body* ]]
  run git for-each-ref refs/original/
  [ -z "$output" ]
}

@test "apply --authors sets author and committer from the map" {
  printf 'ROLE_TL=alice <alice@42.fr>\nROLE_PM=bob <bob@42.fr>\n' >"$BATS_TMPDIR/m"
  rm -f map
  run "$SCRIPT" apply "$BATS_TMPDIR/m" --authors
  [ "$status" -eq 0 ]
  run git log --format='%an <%ae>|%cn' --reverse
  [ "${lines[0]}" = "alice <alice@42.fr>|alice" ]
  [ "${lines[1]}" = "bob <bob@42.fr>|bob" ]
}

@test "unmapped roles are left untouched" {
  printf 'ROLE_PM=bob\n' >"$BATS_TMPDIR/m2"
  rm -f map
  run "$SCRIPT" apply "$BATS_TMPDIR/m2"
  [ "$status" -eq 0 ]
  run git log --format='%(trailers:key=Contributor,valueonly)' --reverse
  [[ "$output" == *ROLE_TL* ]]
  [[ "$output" == *bob* ]]
}

@test "refuses a dirty working tree (tracked changes)" {
  echo change >>f
  run "$SCRIPT" apply map
  [ "$status" -ne 0 ]
  [[ "$output" == *dirty* ]]
}

@test "--authors without email fails" {
  printf 'ROLE_TL=alice\n' >"$BATS_TMPDIR/m3"; rm -f map
  run "$SCRIPT" apply "$BATS_TMPDIR/m3" --authors
  [ "$status" -ne 0 ]
  [[ "$output" == *email* ]]
}

@test "rejects malformed map lines" {
  rm -f map
  for bad in 'TL=alice' 'ROLE_TL alice' 'ROLE_TL=al ice' 'ROLE_TL=$(rm -rf /)'; do
    printf '%s\n' "$bad" >"$BATS_TMPDIR/bad"
    run "$SCRIPT" apply "$BATS_TMPDIR/bad"
    [ "$status" -ne 0 ]
  done
}

@test "missing map file and unknown command fail with usage" {
  rm -f map
  run "$SCRIPT" apply /nonexistent
  [ "$status" -ne 0 ]
  run "$SCRIPT" bogus
  [ "$status" -ne 0 ]
  [[ "$output" == *usage* ]]
}
