_This project has been created as part of the 42 curriculum by ROLE_TL, ROLE_PM, ROLE_PO, ROLE_FE, ROLE_SEC._

# FlagHub

FlagHub is a self-hosted **Capture-The-Flag platform**. Teams register, solve security challenges
(web, crypto, pwn, reversing, forensics, misc), start **their own isolated instance** of a vulnerable
service, submit flags and race for first blood on a **live scoreboard**. Authors write challenges and
admins run the event.

Every request passes a hardened **ModSecurity WAF** (OWASP CRS v4, paranoia level 2, blocking), and
every secret lives in **HashiCorp Vault**.

**Key features**

- Teams as organisations: invitations, invite codes, captains, kicks and transfers.
- Roles: guest, player, author and admin, with role-specific views.
- Per-team challenge instances: Docker containers with resource limits, no egress, TTL and extension,
  and per-team HMAC flags (a leaked flag points to the team that leaked it).
- Dynamic scoring, first blood, hints, flag-sharing detection, and a scoreboard freeze.
- Real time over WebSockets: scoreboard, first-blood banner, instance status, notifications, presence.
- XP, levels, achievements and an individual leaderboard.
- TOTP 2FA with recovery codes; avatars and challenge attachments with strict validation.
- Challenges as code: one `challenge.yml` per folder, imported at boot. Six seed challenges are included.

---

## Instructions

### Prerequisites

- Docker ≥ 24 with Compose v2 (rootless Docker works).
- bash.
- About 5 GB of free disk.
- Free ports: 8443 (HTTPS), 8080 (HTTP → HTTPS redirect) and 40000–40199 (challenge instances).
  All of them can be changed in `.env`.

### Start

```bash
git clone <repo> flaghub && cd flaghub
./flaghub          # or: make
```

`./flaghub` runs, in order:

1. **doctor:** checks Docker, Compose, ports, disk and cgroup v2.
2. **`.env`:** generated on first run from `.env.example`. Every `__GENERATE__` value (admin
   password, database password, …) is replaced by a random secret. The public host is detected
   automatically.
3. **Challenge images:** built from `challenges/*/Dockerfile`.
4. **Stack start-up:** init creates the CA and TLS certificates; Vault is initialised and unsealed;
   migrations and the seed run; then the WAF opens.

From a clean clone to a working HTTPS app took **2 min 20 s** with zero manual steps (measured
2026-12-04 on a 6-core laptop with a warm Docker build cache; the first run on a new machine also
downloads the base images). At the end it prints the URL and the admin credentials:

```
FlagHub is up: https://<your-ip>:8443
  admin: admin@flaghub.local / <generated>
```

Demo accounts are seeded (`SEED_DEMO_DATA=true`): `neo`, `trinity`, `ada`, `grace`, … and `author`,
all with the password `FlagHub-demo-2026`.

### Trust the certificate

The stack uses its own CA. To remove the browser warning, import the CA into Chrome
(Settings → Privacy and security → Security → Manage certificates → Authorities):

```bash
docker compose cp waf:/certs/ca.crt ./flaghub-ca.crt
```

`./flaghub creds` prints the admin credentials and these instructions again.

### Commands

| Command                      | What it does                                              |
| ---------------------------- | --------------------------------------------------------- |
| `./flaghub` / `./flaghub up` | doctor → `.env` → challenge images → start the stack      |
| `./flaghub down`             | stop the stack (data kept) and remove challenge instances |
| `./flaghub restart`          | down + up                                                 |
| `./flaghub logs [svc]`       | follow logs                                               |
| `./flaghub status`           | containers, health and running instances                  |
| `./flaghub dev`              | development stack with hot reload (see below)             |
| `./flaghub test`             | lint, typecheck and tests inside a container              |
| `./flaghub challenges`       | rebuild challenge images only                             |
| `./flaghub doctor`           | environment checks                                        |
| `./flaghub creds`            | admin credentials and CA instructions                     |
| `./flaghub reset`            | **destructive**: delete all data (asks for confirmation)  |

### Development

`./flaghub dev` runs Vite with hot module reload behind the WAF (HMR over `wss` on the HTTPS port)
and the API in watch mode. Sources are mounted read-only.

For work outside Docker:

```bash
corepack enable && pnpm install
pnpm lint && pnpm typecheck && pnpm test   # unit tests (web, api, orchestrator, shared)
scripts/test-services.sh up && pnpm test:e2e   # API e2e against disposable Postgres/Redis
pnpm test:browser                           # Playwright against a running ./flaghub stack
k6 run tests/load/flaghub.k6.js             # load test, see docs/load-test.md
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow and the commit convention.

---

## Resources

- OWASP Core Rule Set: <https://coreruleset.org/docs/>; ModSecurity v3 reference manual:
  <https://github.com/owasp-modsecurity/ModSecurity/wiki>
- HashiCorp Vault: AppRole, KV v2 and Transit: <https://developer.hashicorp.com/vault/docs>
- CTFd dynamic scoring (the decay formula we use): <https://docs.ctfd.io/docs/custom-challenges/dynamic-value/>
- Docker security: <https://docs.docker.com/engine/security/>; the OWASP Docker Security Cheat Sheet
- NestJS <https://docs.nestjs.com>, Prisma <https://www.prisma.io/docs>, Socket.IO
  <https://socket.io/docs/v4/>, TanStack Query <https://tanstack.com/query/latest>
- OWASP ASVS and the Authentication, Session Management and File Upload cheat sheets
- RFC 6238 (TOTP), RFC 9106 (Argon2)

### AI usage

> **To be completed by the team before submission.** List honestly which tasks AI tools were used
> for (for example: boilerplate, test scaffolding, documentation drafts, debugging help), which
> parts of the code they touched, and how the output was reviewed. Every member must be able to
> explain every part of the project during the evaluation.

---

## Team Information

| Role                      | Member   | Responsibilities                                                                     |
| ------------------------- | -------- | ------------------------------------------------------------------------------------ |
| Tech Lead / Infra         | ROLE_TL  | Architecture, Docker/compose, the `flaghub` launcher, CI, WAF, instance orchestrator |
| Project Manager / Backend | ROLE_PM  | Planning and the board, auth, teams, permissions, WebSockets, admin backend          |
| Product Owner / Backend   | ROLE_PO  | Feature scope, challenges, scoring, gamification, challenge content                  |
| Frontend developer        | ROLE_FE  | SPA, design system, all pages, real-time UI                                          |
| Security / QA             | ROLE_SEC | Vault, 2FA, file uploads, test strategy, security review, load and browser tests     |

## Project Management

> **To be completed by the team:** meeting cadence, how tasks were split, and communication
> channels (e.g. Discord).

- **Board:** GitHub Projects. Each card is a roadmap task ID (`P3.4`, …) with columns
  Backlog → In progress → Review → Done.
- **Workflow:** one branch per task, small Conventional Commits with a `Contributor:` trailer
  (enforced by commitlint), and a PR with green CI before merge.
- **Decisions:** architecture decisions are recorded as ADRs in [`docs/adr`](docs/adr).
- **CI:** commit lint, lint and format, typecheck, unit tests, API e2e, orchestrator integration,
  shell tests, Docker builds plus WAF/Vault integration, browser e2e on the full stack, CodeQL.

---

## Technical Stack

| Layer        | Choice                                                                                                                      | Why                                                                                                                                                                                 |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend     | React 18, Vite 6, TypeScript, Tailwind CSS 3, Radix UI, TanStack Query 5, React Hook Form + zod, Recharts, Socket.IO client | Component model the whole team knows. Vite gives instant HMR. Query handles caching and refetch on WebSocket events. The zod schemas are shared with the backend.                   |
| Backend      | NestJS 10 (Express), TypeScript, nestjs-zod, pino                                                                           | Modules, guards and interceptors fit role checks, rate limits and auditing. One validation source (zod) for API, docs and UI.                                                       |
| Database     | PostgreSQL 16                                                                                                               | Relational data with real constraints: unique `(team, challenge)` solves, foreign keys everywhere, and **SERIALIZABLE** transactions so concurrent submissions cannot double-score. |
| ORM          | Prisma 5                                                                                                                    | Typed queries and versioned migrations, applied automatically at start-up.                                                                                                          |
| Cache / bus  | Redis 7                                                                                                                     | Rate-limit counters, scoreboard cache, the Socket.IO adapter, BullMQ job queues, and port allocation for instances.                                                                 |
| Real time    | Socket.IO 4 + Redis adapter                                                                                                 | Rooms per team and per role, reconnection, works across API replicas.                                                                                                               |
| Orchestrator | Node service with dockerode + BullMQ                                                                                        | Isolates Docker access in its own service, which only reaches the daemon through a least-privilege socket proxy.                                                                    |
| Edge         | nginx + ModSecurity v3 + OWASP CRS 4.25                                                                                     | TLS termination, SPA hosting, API/WebSocket proxy, blocking WAF.                                                                                                                    |
| Secrets      | HashiCorp Vault 1.18 (TLS, AppRole, KV v2, Transit)                                                                         | No secret in the images or the repo: services log in with AppRole, and TOTP secrets are encrypted with Transit.                                                                     |
| Tooling      | pnpm workspaces, ESLint, Prettier, Husky, commitlint, Jest, Vitest, Playwright, bats, k6                                    | One repo, the same rules locally and in CI.                                                                                                                                         |

---

## Database Schema

```mermaid
erDiagram
  User ||--o{ RefreshToken : sessions
  User ||--o{ RecoveryCode : "2FA recovery"
  User ||--o| TeamMember : "belongs to"
  Team ||--|{ TeamMember : members
  Team ||--o{ TeamInvite : invites
  User ||--o{ TeamInvite : "invited / invited by"
  Category ||--o{ Challenge : groups
  User ||--o{ Challenge : authors
  Challenge ||--o{ Hint : has
  Hint ||--o{ HintUnlock : "unlocked by"
  Team ||--o{ HintUnlock : unlocks
  Challenge ||--o{ ChallengeFile : attachments
  File ||--o{ ChallengeFile : ""
  User ||--o| File : avatar
  Team ||--o| File : avatar
  Challenge ||--o{ Submission : receives
  Team ||--o{ Submission : sends
  Challenge ||--o{ Solve : "solved in"
  Team ||--o{ Solve : solves
  Challenge ||--o{ Instance : "runs as"
  Team ||--o{ Instance : owns
  Submission ||--o| FlagShareAlert : raises
  Achievement ||--o{ UserAchievement : "earned as"
  User ||--o{ UserAchievement : earns
  User ||--o{ XpEvent : gains
  User ||--o{ Notification : receives
  User ||--o{ AuditLog : acts
```

| Table                                                   | Key fields                                                                                      | Notes                                                                                       |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `User`                                                  | `email` UK, `username` UK, `role` (PLAYER/AUTHOR/ADMIN), `xp`, `totpEnabled`                    | argon2id password; TOTP secret encrypted with Vault Transit; soft anonymisation on deletion |
| `RefreshToken`                                          | `tokenHash` UK, `familyId`, `expiresAt`, `revokedAt`                                            | rotation with reuse detection per family                                                    |
| `Team` / `TeamMember`                                   | `name` UK, `slug` UK, `inviteCode` UK; `userId` UK (one team per user), `role` (CAPTAIN/MEMBER) |                                                                                             |
| `TeamInvite`                                            | `status` (PENDING/ACCEPTED/DECLINED/REVOKED/EXPIRED), `expiresAt`                               |                                                                                             |
| `Challenge`                                             | `slug` UK, `state` (DRAFT → REVIEW → PUBLISHED → ARCHIVED), scoring and flag type, `flagHash`   | static flags are stored only as HMAC                                                        |
| `Submission`                                            | `valueHash`, `correct`                                                                          | every attempt; the value is stored as an HMAC                                               |
| `Solve`                                                 | UK `(challengeId, teamId)`, `firstBlood`                                                        | the uniqueness that makes double-scoring impossible                                         |
| `Instance`                                              | `status` (STARTING → RUNNING → STOPPING → STOPPED, or FAILED), `hostPort`, `expiresAt`          | expired instances are stopped by the reaper                                                 |
| `FlagShareAlert`                                        | `ownerTeamId`, `submitterTeamId`                                                                | raised when a team submits another team's dynamic flag                                      |
| `Achievement` / `UserAchievement` / `XpEvent`           | `code` UK                                                                                       | gamification ledger                                                                         |
| `File`                                                  | `kind`, `mime`, `sha256`, `storageKey` UK                                                       | bytes on disk, never in the database                                                        |
| `AuditLog`, `Notification`, `Announcement`, `CtfConfig` |                                                                                                 | admin trail, inbox, broadcasts, event window and freeze                                     |

---

## Features List

| Feature                              | Owner    | Description                                                                                                                                   |
| ------------------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `flaghub` launcher and compose stack | ROLE_TL  | One-command start, doctor, generated `.env`, isolated networks, health checks, dev mode with HMR                                              |
| WAF edge                             | ROLE_TL  | TLS 1.2+, HTTP → HTTPS, CRS v4 PL2 blocking, scoped exclusions, security headers, JSON audit log                                              |
| Instance orchestrator                | ROLE_TL  | Per-team containers, limits, no egress, port pool, TTL reaper, reconciliation                                                                 |
| Machines, labs & attackbox           | ROLE_TL  | Multi-host labs, `machine` profile (SUID/SSH, optional gVisor), per-team browser attackbox + terminal, multi-flag scoring, solvability checks |
| Auth and sessions                    | ROLE_PM  | Register/login, JWT + rotating refresh cookie, lockout, bans, sessions list                                                                   |
| Teams                                | ROLE_PM  | Create/edit/delete, invites and codes, captain transfer, kicks                                                                                |
| Real time                            | ROLE_PM  | Socket.IO gateway, rooms, presence, scoreboard broadcasts                                                                                     |
| Admin backend                        | ROLE_PM  | User management, audit log, announcements, dashboard stats                                                                                    |
| Challenges and scoring               | ROLE_PO  | Authoring workflow, flag types (static/regex/dynamic), dynamic scoring, first blood, hints, freeze                                            |
| Challenge importer and content       | ROLE_PO  | `challenge.yml` as code; six seed challenges with write-ups                                                                                   |
| Gamification                         | ROLE_PO  | XP, levels, 15 achievements, leaderboard                                                                                                      |
| SPA                                  | ROLE_FE  | All pages, design system, dark/light theme, responsive layout, live UI, author and admin areas                                                |
| Vault                                | ROLE_SEC | Server mode with TLS, AppRole per service, KV v2, Transit                                                                                     |
| 2FA                                  | ROLE_SEC | TOTP with QR code, recovery codes, MFA login step                                                                                             |
| Files                                | ROLE_SEC | Avatars (re-encoded WebP) and attachments, magic-byte validation, access control                                                              |
| Quality and security                 | ROLE_SEC | Test strategy, IDOR suite, security review, WAF check, browser and load tests                                                                 |

---

## Modules

| #   | Module                                                 | Type  | Pts                    | How it is implemented                                                                                                                                                                                           | Who               |
| --- | ------------------------------------------------------ | ----- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| M1  | Web: frontend and backend framework                    | Major | 2                      | React 18 (Vite) SPA and NestJS 10 API in a pnpm monorepo with shared zod contracts                                                                                                                              | All               |
| M2  | Cybersecurity: WAF/ModSecurity (hardened) and Vault    | Major | 2                      | CRS v4, paranoia 2, blocking, minimal scoped exclusions; Vault with TLS, AppRole, KV v2 and Transit                                                                                                             | ROLE_TL, ROLE_SEC |
| M3  | User Management: organisation system                   | Major | 2                      | Teams: create, edit, delete, invite, add, remove; instances, hints and submissions are team-scoped                                                                                                              | ROLE_PM           |
| M4  | User Management: advanced permissions                  | Major | 2                      | Guest, player, author, admin; route guards and server-side ownership checks; admin user CRUD                                                                                                                    | ROLE_PM, ROLE_FE  |
| M5  | Web: real-time features                                | Major | 2                      | Socket.IO + Redis adapter: scoreboard, first blood, instance status, notifications, presence                                                                                                                    | ROLE_PM, ROLE_FE  |
| M6  | Module of choice: Dynamic Isolated Challenge Instances | Major | 2                      | Orchestrator service, per-team containers, limits, egress blocking, TTL, HMAC flags, flag-sharing alerts; extended with multi-host labs, a `machine` profile (optional gVisor) and a per-team browser attackbox | ROLE_TL           |
| M7  | User Management: 2FA                                   | Minor | 1                      | TOTP, QR code, 10 recovery codes, secrets encrypted with Transit                                                                                                                                                | ROLE_SEC          |
| M8  | Gaming/UX: gamification                                | Minor | 1                      | XP and levels, achievements as badges, leaderboard, toasts and progress bars                                                                                                                                    | ROLE_PO, ROLE_FE  |
| M9  | Web: file upload and management                        | Minor | 1                      | Avatars and attachments; client and server validation (magic bytes); access control; progress; delete                                                                                                           | ROLE_SEC, ROLE_FE |
| M10 | Web: ORM                                               | Minor | 1                      | Prisma with migrations applied at start-up                                                                                                                                                                      | ROLE_PM           |
|     | **Total**                                              |       | **6 × 2 + 4 × 1 = 16** |                                                                                                                                                                                                                 |                   |

How to demo each module: [`docs/modules.md`](docs/modules.md).

### Why these modules

- **M1** is the foundation; one language end to end lets the API contracts be shared code.
- **M2** fits the product: a CTF platform is itself a target, so the WAF and secret management protect it.
- **M3 and M4**: a CTF is played in teams by people with different powers (authors, admins).
- **M5**: a scoreboard that updates live is what makes a CTF feel like a competition.
- **M7, M8, M9, M10** are natural for accounts (2FA), engagement (XP), challenge files (uploads)
  and data integrity (ORM).

### Custom Major module: Dynamic Isolated Challenge Instances (M6)

- **Why:** this is the defining feature of a modern CTF platform. A shared target gets broken or
  tampered with by other teams; per-team instances make the competition fair.
- **Technical challenges:**
  - least-privilege control of the Docker daemon, through a socket proxy without exec, volumes or build;
  - resource isolation: CPU, memory, PIDs, all capabilities dropped, read-only rootfs, `noexec` tmpfs;
  - network isolation: a bridge per instance with egress blocked;
  - race-free port allocation (Redis `SPOP`);
  - the lifecycle: TTL, extension, reaping, and reconciliation after restarts;
  - cryptographically unique flags per team (HMAC with a Vault key);
  - detecting flag sharing.
- **Value:** fairness, anti-cheat and realistic attack surfaces (HTTP and raw TCP).
- **Why it is a Major module:**
  - a separate microservice with a job queue;
  - work against an OS-level API, with a security-sensitive design;
  - an asynchronous state machine reflected live in the UI.
- **Extended for machines & labs (§B):** besides single HTTP/TCP instances the orchestrator now runs
  multi-host **labs** (named per-instance networks, one entry host, hosts resolve each other by name)
  and `machine`-profile boxes that keep just enough capability to be rooted (SUID, SSH), optionally
  under **gVisor** (`runsc`, auto-detected, with a documented runc fallback). Each team gets a browser
  **attackbox** with recon tools, reachable from its running targets but never the internet or the
  platform, driven through a web terminal gateway behind a single-use ticket. Challenges can carry
  **several flags** with independent scoring, and authors verify solvability with a `solve.py` checker
  run against a throwaway deployment. The threat model is in
  [docs/security-review.md §9](docs/security-review.md); isolation is probed by
  `infra/scripts/isolation-check.sh`.

---

## Individual Contributions

**ROLE_TL: Tech Lead / Infra**

- **Built:**
  - the monorepo and CI pipeline;
  - the `flaghub` launcher (doctor, `.env` generation, challenge builds, dev mode);
  - the compose stack with isolated networks;
  - the WAF image;
  - the orchestrator and the instance API.
- **Challenges:**
  - CRS at paranoia level 2 blocked strong passwords and markdown, solved with exclusions scoped
    by URI and argument;
  - Vite HMR had to work through the WAF: the dev SPA is proxied without inspection, and the API
    keeps the full rules.

**ROLE_PM: Project Manager / Backend**

- **Built:**
  - the NestJS skeleton, error envelope and OpenAPI;
  - auth with rotating refresh tokens;
  - teams and invites, guards, rate limiting;
  - the Socket.IO gateway, notifications and the admin backend.
- **Challenges:**
  - refresh-token reuse detection without logging out other devices (token families);
  - access tokens can be 15 minutes stale about team membership, so authorisation and team rate
    limits always re-read the membership.

**ROLE_PO: Product Owner / Backend**

- **Built:**
  - challenge authoring and review;
  - static/regex/dynamic flags, dynamic scoring, first blood and hints;
  - the challenge importer and six seed challenges;
  - the achievement engine.
- **Challenges:**
  - exactly-once scoring under concurrency (SERIALIZABLE transactions with jittered retries; a
    unique solve per team);
  - keeping the scoreboard and graph cheap under load (Redis cache with single-flight fills and
    safe invalidation).

**ROLE_FE: Frontend**

- **Built:**
  - the SPA foundation (auth flow, API client with silent refresh, live socket);
  - the challenges board and instance panel, the scoreboard with its graph;
  - teams, profiles, notifications, settings, uploads, the author and admin areas.
- **Challenges:**
  - keeping server state consistent with WebSocket invalidations;
  - auth redirects racing React Router transitions;
  - a console with zero errors or warnings on every route (checked by Playwright).

**ROLE_SEC: Security / QA**

- **Built:**
  - the local CA and certificates;
  - Vault (server config, policies, init) and the API's Vault client;
  - TOTP 2FA, validated uploads;
  - the e2e test infrastructure, the IDOR suite, the security review, the WAF check script, and
    the Playwright and k6 suites.
- **Challenges:**
  - turning "every `:id` route is safe" into an executable test;
  - load tests that measure users, not the WAF's ceiling. They found three hot paths and a
    concurrency bug, all fixed (see [docs/load-test.md](docs/load-test.md)).

---

## Known limitations and security notes

- **Challenge instances use plain HTTP/TCP on their own ports by design**: players attack them
  directly, outside the WAF. Ports are random, per team, and capped in number and lifetime.
- **The local Vault unseal key is stored in a Docker volume** so `./flaghub` can restart unattended.
  In production, use auto-unseal (cloud KMS or HSM) or manual unsealing.
- **Machine challenges use gVisor (`runsc`) when the host has it, else `runc`** (shown as "sandbox
  degraded" in the admin dashboard). `./flaghub doctor` reports which, with an install hint;
  `userns-remap` is the recommended extra hardening for the runc fallback. The **attackbox always
  runs on `runc`** (labs hot-attach networks to the running box, which gVisor's netstack cannot
  follow); it stays isolated by dropped caps, internal-only networks and blocked egress.
- **Self-signed certificates** from the stack's own CA (generated by `infra/init` into the `certs`
  volume): import `ca.crt` once, or put a real certificate in that volume for production.
- Rate limits are per IP. Behind one NAT, all players share the same budget; tune
  `apps/api/src/rate-limit` for large on-site events.
- The full security review, with accepted risks, is in [docs/security-review.md](docs/security-review.md).

## License and credits

[MIT](LICENSE). The challenge write-ups in `challenges/*/SOLUTION.md` are part of the project.
Built on OWASP CRS, HashiCorp Vault, NestJS, React, Prisma, Socket.IO and the other open-source
projects listed in the `package.json` files.
