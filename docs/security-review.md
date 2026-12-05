# Security review

Review of the FlagHub attack surface before evaluation (roadmap P9.5). Every item points to the
automated test that keeps it true, so a regression fails CI instead of waiting for the next review.

**Scope:** API (`apps/api`), WAF edge (`infra/waf`), instance orchestrator (`apps/orchestrator`), SPA (`apps/web`).
**Date:** 2026-12-04.
**Result:** no open findings. Two issues found and fixed during the review (see [Findings](#findings)).

How to re-run everything:

```bash
pnpm --filter @flaghub/api test:e2e        # authorization, IDOR, rate limits, files, auth
bats tests/integration/waf.bats             # WAF rules against the real CRS image
infra/scripts/waf-check.sh                  # probes a running stack (./flaghub up first)
```

## 1. Authorization on every `:id` route (IDOR)

Ownership is always checked server-side against the authenticated user; ids in the URL are never
trusted. Responses follow one rule: **403** when the resource is publicly known to exist (a team page),
**404** when its existence is private (someone else's session, invitation, notification, draft or file),
so the API is not an existence oracle. Every id is validated (`ParseUUIDPipe`) before any lookup.

Evidence: `apps/api/test/e2e/idor.e2e-spec.ts` calls each route below as the wrong actor and then
asserts that nothing changed in the database.

| Route(s)                                                                                                                                | Who may call                                                                | Wrong actor gets                         | Test                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------- |
| `PATCH/DELETE /teams/:id`, `…/invite-code/rotate`, `…/invites`, `…/invites/:inviteId`, `PATCH/DELETE …/members/:userId`                 | captain of that team (admin for some)                                       | 403 (another captain, a teamless player) | idor › teams                                                |
| `GET /teams/:id/invite-code`                                                                                                            | members of that team                                                        | 403                                      | idor › teams                                                |
| `PUT/DELETE /teams/:id/avatar`                                                                                                          | captain                                                                     | 403                                      | idor › team avatars                                         |
| `POST /invites/:id/accept\|decline`                                                                                                     | the invitee                                                                 | 404                                      | idor › per-user resources                                   |
| `POST /notifications/:id/read`                                                                                                          | the recipient                                                               | 404                                      | idor › per-user resources                                   |
| `DELETE /auth/sessions/:id`                                                                                                             | the session owner                                                           | 404                                      | idor › per-user resources                                   |
| `GET/PATCH/DELETE /author/challenges/:id`, `…/submit-review`, `…/hints`, `…/files`, `…/files/:fileId`, `PATCH/DELETE /author/hints/:id` | the challenge's author, admins                                              | 404 (other author), 403 (player)         | idor › author challenges                                    |
| `GET /challenges/:id`, `…/solves`, `…/submit`, `POST /hints/:id/unlock`, `…/instance`                                                   | anyone logged in, **published challenges only**                             | 404 for drafts                           | idor › unpublished content                                  |
| `GET /files/:id`, `…/meta`                                                                                                              | avatars: public; attachments: published challenge, or uploader/author/admin | 404 (guests included)                    | idor › attachment; files.e2e                                |
| `DELETE /files/:id`                                                                                                                     | uploader, admin                                                             | 404                                      | idor › attachment; files.e2e                                |
| `/admin/**` (users, 2FA reset, alerts, instances, challenge state, announcements, categories)                                           | `ADMIN`                                                                     | 403 (player, author), 401 (guest)        | idor › admin API                                            |
| `instance:*` WebSocket events                                                                                                           | the owning team; admins                                                     | not delivered                            | realtime.e2e › instance status reaches only the owning team |

Team-scoped data (instances, solves, unlocked hints) is looked up by the caller's **current**
membership from the database. It is never read from the access-token claim, which can be up to
15 minutes stale.

## 2. Authentication and sessions

| Control             | Implementation                                                                                                                            | Test                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Password storage    | argon2id, m = 19 MiB (OWASP 2024 baseline)                                                                                                | `password.service.spec.ts`          |
| Brute force         | 5 failures per (login, IP) → 15 min lockout; plus 10 req/min/IP on credential routes                                                      | auth.e2e, rate-limit.e2e            |
| Access token        | JWT, 15 min, in memory only (never in storage)                                                                                            | auth.e2e                            |
| Refresh token       | opaque, rotated on every use, `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`                                                      | auth.e2e                            |
| Refresh reuse       | reuse of a rotated token revokes the whole token family                                                                                   | auth.e2e › detects reuse            |
| CSRF                | refresh/logout require `X-Requested-With: flaghub` (not sendable cross-site without CORS preflight) plus SameSite=Strict                  | auth.e2e › requires the CSRF header |
| Bans and revocation | session-version check on every request; banned users get `401 BANNED`, sockets are disconnected                                           | auth.e2e, realtime.e2e              |
| 2FA                 | TOTP (RFC 6238) with a separate 5 min MFA token, 5 attempts max, 10 single-use hashed recovery codes; secret encrypted with Vault transit | two-factor.e2e                      |
| Account deletion    | anonymises the row, revokes all sessions                                                                                                  | users.e2e                           |

## 3. Rate limits

Counters live in Redis (fixed window, atomic `MULTI`), so they hold across API replicas. Exceeding
a limit answers `429 RATE_LIMITED` with `Retry-After`.

| Limit                                        | Budget                | Keyed by                                     | Test                                        |
| -------------------------------------------- | --------------------- | -------------------------------------------- | ------------------------------------------- |
| Global                                       | 300 / min             | IP                                           | rate-limit.e2e › global                     |
| Credentials (login, register, 2FA, password) | 10 / min              | IP                                           | rate-limit.e2e › credential endpoints       |
| Token refresh                                | 30 / min              | IP                                           | rate-limit.spec                             |
| Flag submission                              | 10 / min              | **team** + challenge (shared by all members) | rate-limit.e2e › flag submissions           |
| Instance start / restart                     | 5 / min               | team                                         | instances.e2e                               |
| Instances running                            | 3 per team, 50 global | team / global                                | instances.e2e                               |
| WebSocket messages                           | 30 / 10 s             | socket                                       | realtime.e2e                                |
| Health probes                                | unlimited             | n/a                                          | rate-limit.e2e › never limits health probes |

## 4. Flags and scoring integrity

- Static flags are stored only as HMAC-SHA256, keyed by Vault. Dynamic flags are derived per team
  from the same key, and comparison is constant-time (`timingSafeEqual`).
- Every submission is stored as an HMAC, never as plaintext (submit.e2e).
- A solve is a unique (team, challenge) row: 20 parallel correct submissions produce exactly one
  solve and one XP award (submit.e2e).
- A correct flag that belongs to another team raises a flag-sharing alert for admins (submit.e2e).
- The WAF exclusion for flags is scoped to the `flag` field of `POST /challenges/:id/submit` only
  (waf.bats › the exclusion covers only the flag field).

## 5. File uploads

| Control | Implementation                                                                                                 | Test                                     |
| ------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Size    | streamed limit per kind (avatars 2 MB, attachments 50 MB) → 413                                                | files.e2e                                |
| Type    | magic-byte sniffing, never the client MIME or extension; a renamed `.exe` is refused                           | file-detect.spec, files.e2e              |
| Images  | re-encoded to 256×256 WebP; EXIF/GPS stripped                                                                  | files.e2e › re-encodes                   |
| Storage | random UUID names outside the web root; the original name is sanitised and used only for `Content-Disposition` | files.e2e › sanitizes hostile file names |
| Serving | `X-Content-Type-Options: nosniff`; attachments are served as `attachment` except safe text                     | files.e2e                                |
| Access  | see §1 (404 for anything not visible)                                                                          | idor.e2e, files.e2e                      |

## 6. Edge (WAF) and transport

ModSecurity + OWASP CRS v4, blocking mode at paranoia level 2, anomaly thresholds 5 inbound and
4 outbound. TLS 1.2+ only, HTTP → HTTPS 301, HSTS, CSP (`script-src 'self'`), `X-Frame-Options`,
`nosniff`, `Referrer-Policy` and `Permissions-Policy`. The JSON audit log never contains tokens,
cookies or bodies.

Evidence: `tests/integration/waf.bats` (20 tests against the real image). `infra/scripts/waf-check.sh`
runs the evaluation demo (`' OR 1=1--` → 403, `<script>` → 403, SQL-looking flag → passes) against any
running stack and prints PASS/FAIL per probe.

In `./flaghub dev` the SPA is proxied to Vite without inspection (Vite's module and HMR traffic trip CRS rules). The API keeps the full rule set. The dev stack is never deployed.

## 7. Secrets and infrastructure

- Secrets (DB password, JWT keys, flag HMAC key, TOTP transit key) come from Vault via AppRole.
  `.env` holds only bootstrap values and is git-ignored; `./flaghub` generates it.
  No service receives `.env` wholesale: only `vault-init` sees the bootstrap admin password
  (`tests/shell/compose-secrets.bats`).
- Containers run as non-root with `no-new-privileges`. The API reaches Docker only through
  `docker-socket-proxy`, which has `EXEC`, `VOLUMES`, `BUILD`, `SECRETS` and `SWARM` disabled and a
  read-only socket.
- Challenge instances: `CapDrop: ALL`, `no-new-privileges`, memory, CPU and PID limits, an optional
  read-only rootfs, a `noexec` tmpfs, never privileged, one isolated network per instance (egress
  optionally blocked), host ports drawn at random (`SPOP`), and a TTL reaper (instances.e2e,
  orchestrator tests). The looser `machine` profile and the attackbox/terminal are reviewed in §9.

## 8. Front end

- No `dangerouslySetInnerHTML` anywhere. Challenge markdown goes through `react-markdown`, which
  never parses raw HTML, then `rehype-sanitize`; links get `rel="noopener noreferrer nofollow"`.
  CSP is a third layer.
- The access token is kept in memory; `localStorage` holds only the theme preference.
- Every server error is mapped to text; stack traces are never rendered.

## 9. Machines, labs, attackbox and the web terminal

The machines/labs module (§B) runs richer targets — multi-host labs, `machine`-profile boxes that
need SUID/SSH, and a per-team **attackbox** with a browser terminal. Its threat model:

- **Two sandbox profiles.** `strict` (v1 default) drops all capabilities, forbids privilege
  escalation and mounts a `noexec` /tmp. `machine` is deliberately looser (a real box the player
  roots): it keeps `DAC_OVERRIDE`, `FOWNER`, `KILL`, `AUDIT_WRITE` and `SYS_CHROOT` (so `sshd`'s
  privilege-separation sandbox runs) and allows SUID. It still never grants `NET_ADMIN`,
  `SYS_ADMIN` or `SYS_PTRACE`, stays non-privileged, and is memory/CPU/PID-capped
  (`apps/orchestrator/src/profiles.ts`, `profiles.spec.ts`).
- **gVisor (auto-detected).** When the host has the `runsc` runtime, `machine` challenge containers
  run under it for a second kernel boundary; otherwise they fall back to `runc` and the platform
  reports **sandbox degraded** (admin dashboard, `GET /meta`). The fallback is a documented, accepted
  risk, not a silent one. The **attackbox deliberately stays on `runc`** even when gVisor is present:
  labs attach their networks to the already-running box, and gVisor's netstack is fixed at sandbox
  start, so a hot-plugged interface would never get a route. The attackbox is instead isolated by its
  dropped caps, internal-only networks and blocked egress (below) — it holds no flags and runs the
  authenticated player's own commands.
- **No egress, no platform, no cross-team.** Every instance/lab network is an internal bridge with
  IP masquerade off; the attackbox joins only its own team's networks. A container therefore cannot
  reach the internet, the platform (API/DB/Vault), or another team's instances. `infra/scripts/isolation-check.sh`
  probes the platform invariants, and `--live` provisions two teams and asserts the full §18.4 list
  against real containers (egress, cross-team, platform, ticket single-use and cross-team refusal,
  profile settings, no flag in process environments, the instance cap) — 17 checks, all PASS.
- **Flags never sit in a process environment.** Dynamic flags are injected as build/run env only
  long enough for each image's entrypoint to write them to files with correct owners/modes, then the
  services start under `env -i` (see both seed challenges' entrypoints). `/proc/<pid>/environ`
  carries no flag.
- **The API still never talks to Docker**, and `EXEC` stays `0` on the proxy — labs, checks and
  attackboxes are all driven by the orchestrator, not the API.
- **Web terminal.** The attackbox's `ttyd` is reachable only from the team terminal network via the
  terminal gateway. A terminal session needs a single-use, 60 s, team-scoped JWT ticket (issued by
  the API, rate-limited and audited), exchanged for an HttpOnly/Secure/SameSite=Strict cookie scoped
  to `/terminal/<box>/`. The gateway injects the box's Basic-auth credential and strips the client's
  cookies; WebSocket upgrades require an `Origin` from the configured allow-list (the hosts the stack
  is served under) and are session-capped. The WAF
  proxies `/terminal/` with its own headers (`X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`,
  `no-store`) and still inspects requests (`tests/integration/waf.bats`).
- **Checks.** Solvability checks run the author's `solve.py` inside the attackbox image against a
  throwaway deployment on the checker team; the solver gets only `TARGET_*`/`EXPECTED_FLAGS`, never a
  path back to the platform.

**Recommended hardening (not enabled by default):** run the Docker daemon with a **user namespace
remap** (`userns-remap`) so a container `root` maps to an unprivileged host UID. This is the main
residual risk for `machine` boxes on the `runc` fallback; it is left to the operator because it
changes volume ownership for the whole host daemon. With gVisor present, the `runsc` boundary covers
the same risk.

## Findings

| #   | Severity | Finding                                                                                                                                                                                                           | Status                                                                                                                                                                                        |
| --- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Medium   | Team-scoped rate limits keyed on the access token's `tid`. A player who joined a team kept a separate per-user budget until their token refreshed (≤ 15 min), letting a team exceed 10 submissions/min/challenge. | **Fixed** in `fix(api): share the team submit budget with fresh teammates`: the route guard reads the current membership. Regression test: rate-limit.e2e › flag submissions.                 |
| 2   | Medium   | `api` and `orchestrator` loaded the whole `.env` (`env_file`), so the plaintext bootstrap admin password was visible in their environment (`docker compose exec api env`), bypassing Vault.                       | **Fixed** in `fix(infra): keep the generated secrets out of service environments`: services get an explicit list of non-secret settings. Regression test: `tests/shell/compose-secrets.bats`. |

## Accepted risks

- **Self-signed certificate** in the default setup: browsers warn once. Production puts a real certificate
  in the `certs` volume (generated by `infra/init`).
- **Instance ports are reachable by anyone who knows them.** Ports are random and per-team, and
  dynamic flags make a leaked flag attributable to its team.
- **Rate limits fail open** if Redis is unreachable. This is logged; availability is preferred over
  locking every player out.
- **Machine sandbox runs on `runc` when gVisor is absent** (degraded mode, surfaced in the admin
  dashboard and `GET /meta`). A kernel-level escape from a `machine` box would then reach the host;
  `userns-remap` (§9) is the recommended mitigation. `strict` challenges are unaffected.
- **The attackbox's `ttyd` credential is visible to the box's own team.** The box is unreachable
  from outside the team's networks and from the internet, so this only lets teammates share one box.
