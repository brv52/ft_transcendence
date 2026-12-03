#!/usr/bin/env bash
# Map the role placeholders used in commit trailers (Contributor: ROLE_XX) to real team members.
#
# Usage:
#   scripts/contributors.sh list                       # commits per Contributor trailer value
#   scripts/contributors.sh apply <map> [--authors] [<rev-range>]
#
# Map file format (one per line, '#' comments allowed):
#   ROLE_TL=jdoe <jdoe@student.42.fr>
#   ROLE_PM=asmith
#
# `apply` rewrites the trailer value ("Contributor: ROLE_TL" -> "Contributor: jdoe").
# With --authors it also sets the git author/committer of those commits (email required).
# History is rewritten: run on a fresh clone, then force-push after team agreement.
set -Eeuo pipefail

die() { printf 'contributors: %s\n' "$*" >&2; exit 1; }

ROLE_RE='^ROLE_[A-Z0-9_]+$'

parse_map() { # prints "ROLE<TAB>login<TAB>email" lines
  local file="$1" line role rhs login email
  [[ -f "$file" ]] || die "map file not found: $file"
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%%#*}"
    line="$(printf '%s' "$line" | sed -E 's/^[[:space:]]+|[[:space:]]+$//g')"
    [[ -z "$line" ]] && continue
    [[ "$line" == *=* ]] || die "invalid line (expected ROLE=login [<email>]): $line"
    role="${line%%=*}"; rhs="${line#*=}"
    [[ "$role" =~ $ROLE_RE ]] || die "invalid role placeholder: $role"
    login="$(printf '%s' "$rhs" | sed -E 's/[[:space:]]*<.*$//')"
    [[ "$login" =~ ^[A-Za-z0-9._-]+$ ]] || die "invalid login for $role: '$login'"
    email=""
    if [[ "$rhs" =~ \<([^\>]+)\> ]]; then email="${BASH_REMATCH[1]}"; fi
    printf '%s\t%s\t%s\n' "$role" "$login" "$email"
  done <"$file"
}

cmd_list() {
  git log --format='%(trailers:key=Contributor,valueonly)' "${1:-HEAD}" \
    | sed '/^$/d' | sort | uniq -c | sort -rn
}

cmd_apply() {
  local map="" authors=0 range="HEAD" arg
  for arg in "$@"; do
    case "$arg" in
      --authors) authors=1 ;;
      -*) die "unknown option: $arg" ;;
      *) if [[ -z "$map" ]]; then map="$arg"; else range="$arg"; fi ;;
    esac
  done
  [[ -n "$map" ]] || die "usage: contributors.sh apply <map> [--authors] [<rev-range>]"
  if ! git diff --quiet || ! git diff --cached --quiet; then die "working tree is dirty; commit or stash first"; fi

  local entries sed_expr="" env_cases="" role login email
  entries="$(parse_map "$map")"
  [[ -n "$entries" ]] || die "map file is empty"
  while IFS=$'\t' read -r role login email; do
    sed_expr+="s/^Contributor:[[:space:]]*${role}[[:space:]]*\$/Contributor: ${login}/;"
    if (( authors )); then
      [[ -n "$email" ]] || die "--authors needs an email for $role"
      env_cases+="${role}) export GIT_AUTHOR_NAME='${login}' GIT_AUTHOR_EMAIL='${email}' GIT_COMMITTER_NAME='${login}' GIT_COMMITTER_EMAIL='${email}' ;; "
    fi
  done <<<"$entries"

  local env_filter=":"
  if (( authors )); then
    env_filter="r=\$(git log -1 --format='%(trailers:key=Contributor,valueonly)' \"\$GIT_COMMIT\" | head -n1 | tr -d '[:space:]'); case \"\$r\" in ${env_cases} esac"
  fi

  FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f \
    --env-filter "$env_filter" \
    --msg-filter "sed -E '${sed_expr}'" \
    -- "$range" >/dev/null
  git for-each-ref --format='%(refname)' refs/original/ | xargs -r -n1 git update-ref -d
  printf 'contributors: rewrote %s\n' "$range"
}

case "${1:-}" in
  list) shift; cmd_list "$@" ;;
  apply) shift; cmd_apply "$@" ;;
  *) die "usage: contributors.sh {list|apply <map> [--authors] [<rev-range>]}" ;;
esac
