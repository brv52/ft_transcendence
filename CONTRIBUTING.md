# Contributing to FlagHub

## Workflow

1. Pick a task from the project board (each card maps to a task ID such as `P3.4`).
2. Branch from `main`: `feat/p3-4-team-invites`, `fix/…`, `chore/…`.
3. Keep commits small and focused; open a PR early as a draft.
4. CI must be green (lint, format, typecheck, unit tests, shell tests, docker build) before merge.
5. Squash-free merges: every commit on `main` must satisfy the commit convention below.

## Local setup

```bash
corepack enable          # provides the pinned pnpm version
pnpm install             # also installs git hooks (husky)
pnpm lint && pnpm typecheck && pnpm test
pnpm test:shell          # bats tests for shell scripts (+ shellcheck if installed)
```

## Commit convention

[Conventional Commits](https://www.conventionalcommits.org/) plus a mandatory `Contributor:` trailer.
Both are enforced by `commitlint` (git hook and CI).

```
feat(teams): add direct invites with 7-day expiry

Captains can invite a user by username. Invites expire after 7 days and
create a TEAM_INVITE notification.

Contributor: ROLE_PM
```

- **type**: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, `style`, `revert`
- **scope** (kebab-case): `repo`, `shared`, `api`, `web`, `orchestrator`, `infra`, `waf`, `vault`, `auth`, `teams`, `challenges`, …
- **Contributor trailer**: the team role that owns the work, as a placeholder:

| Placeholder | Role                               | Track (see the spec, §17.2)                   |
| ----------- | ---------------------------------- | --------------------------------------------- |
| `ROLE_TL`   | Tech Lead / Infra                  | A: wrapper, compose, WAF, orchestrator        |
| `ROLE_PM`   | Project Manager / Backend          | B: auth, teams, permissions, real-time        |
| `ROLE_PO`   | Product Owner / Backend + Frontend | C: challenges, scoring, gamification, content |
| `ROLE_FE`   | Frontend developer                 | D: SPA, design system                         |
| `ROLE_SEC`  | Security / QA                      | E: Vault, 2FA, tests, hardening, legal pages  |

### Replacing placeholders with real logins

Placeholders are mapped to 42 logins with `scripts/contributors.sh`:

```bash
cp scripts/contributors.map.example scripts/contributors.map   # git-ignored
$EDITOR scripts/contributors.map                                # ROLE_TL=jdoe <jdoe@student.42.fr>
scripts/contributors.sh list                                    # commits per placeholder
scripts/contributors.sh apply scripts/contributors.map          # rewrite trailers only
scripts/contributors.sh apply scripts/contributors.map --authors  # also set git author/committer
git push --force-with-lease                                     # after the whole team agrees
```

For new commits once logins are known, simply write `Contributor: <login>`.

## Code standards

- TypeScript strict mode everywhere; shared validation lives in `packages/shared` (zod).
- No `console.*` in application code (ESLint `no-console: error`); use the logger.
- Every module ships with tests: happy path, validation failures and edge cases.
  Pure logic → unit tests (Vitest/Jest); HTTP → supertest; UI flows → Playwright.
- Never commit secrets, `.env`, generated certificates or Vault keys.

## Architecture decisions

Record significant decisions as ADRs in `docs/adr/` (copy `0000-template.md`).
