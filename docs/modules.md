# Module evidence

How to demonstrate each module during the evaluation (roadmap P9.8). Start the stack with
`./flaghub` and open the printed URL in Chrome. All demo accounts use the password
`FlagHub-demo-2026`; the admin password is shown by `./flaghub creds`.

The fastest end-to-end proof is the browser suite, which replays the main journey in a real Chrome:

```bash
pnpm test:browser   # register → team → instance → exploit → submit → live scoreboard
```

---

## M1: Web framework, frontend and backend (Major, 2 pts)

- **Show:** the SPA is React 18 built by Vite (`apps/web`); the API is NestJS 10 (`apps/api`).
  Both import the same zod schemas from `packages/shared`.
- **Demo:**
  1. Register with an invalid email. The form error comes from the shared schema.
  2. Send the same payload with `curl` and get the same message from the API:
     ```bash
     curl -sk https://localhost:8443/api/v1/auth/register -H 'Content-Type: application/json' \
       -d '{"email":"nope","username":"x","password":"x","acceptTerms":true}'
     ```
- **Admin extra:** the OpenAPI docs are at `/api/docs`, for admins only.

## M2: WAF/ModSecurity hardened and HashiCorp Vault (Major, 2 pts)

**WAF**

```bash
infra/scripts/waf-check.sh                      # 19 probes, each PASS/FAIL
curl -k "https://localhost:8443/api/v1/users?q=' OR 1=1--"          # 403
curl -k "https://localhost:8443/?x=<script>alert(1)</script>"        # 403
```

Then log in, open the `misc-sanity` challenge and submit `' OR 1=1` as a flag. The API answers
"wrong flag": the exclusion is scoped to the `flag` field of the submit endpoint only.

The rules, thresholds and exclusions are in `infra/waf/modsecurity/`. Blocked requests appear in
`./flaghub logs waf` as JSON audit records, without tokens or cookies.

**Vault**

```bash
docker compose exec vault vault status        # initialised, unsealed, TLS
docker compose exec api env | grep -ci pass    # 0: no secret in the API environment
docker compose exec api ls /approle            # role_id + secret_id only
```

`infra/vault/policies/` shows one AppRole policy per service (least privilege). Enable 2FA (M7)
and then show that `User.totpSecretEnc` in the database starts with `vault:v1:`: it is encrypted
with Transit.

## M3: Organisation system, teams (Major, 2 pts)

1. Log in as `neo` (captain of _Null Pointers_) and open **My team**.
2. **Edit** the description, **rotate** the invite code, **invite** a user by username.
3. In a private window, log in as that user. The invitation appears in the notification bell;
   **accept** it.
4. As `neo`: **promote** the new member, **kick** them, or **transfer** captaincy.
5. Team-scoped actions: instances, hint unlocks and solves belong to the team. A teammate sees
   the instance started by another member.

## M4: Advanced permissions (Major, 2 pts)

- **Guest:** scoreboard, teams and profiles are visible. `/challenges` redirects to the login page.
- **Player** (`neo`): no _Author_ or _Admin_ menu entries; `/admin` answers _Page not found_.
- **Author** (`author`): **Author** area: create a challenge, add hints and files, submit it for review.
- **Admin:**
  - **Admin → Challenges:** publish the submitted challenge.
  - **Admin → Users:** create, edit, ban, change roles, reset 2FA, delete. Every action is listed in
    **Admin → Audit**.
- **Server side:** every check is enforced by the API too.
  `apps/api/test/e2e/idor.e2e-spec.ts` attacks every `:id` route as the wrong user. See
  [security-review.md](security-review.md).

## M5: Real-time features with WebSockets (Major, 2 pts)

Open two windows side by side: A as `neo`, B as a guest on **Scoreboard**.

1. In A, solve `misc-sanity` (the flag is in its description). B's scoreboard and graph update
   without a reload, and a first-blood banner appears for everyone if it is the first solve.
2. A teammate of `neo` in a third window gets a toast and a notification.
3. Start an instance in A. Its status moves _Starting → Running_ live.
4. **Admin → Dashboard** shows online users; team pages show presence dots.
5. Stop the API (`docker compose restart api`). The clients show a reconnecting banner, then
   recover.

## M6: Module of choice, Dynamic Isolated Challenge Instances (Major, 2 pts)

1. As `neo`, open `web-sqli-login` and click **Start instance**. It reaches _Running_ with a URL.
2. Show the isolation:
   ```bash
   ./flaghub status                                   # running instances per team
   docker inspect $(docker ps -qf label=flaghub.instance) --format \
     '{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}} {{.HostConfig.PidsLimit}} {{.HostConfig.CapDrop}} {{.HostConfig.ReadonlyRootfs}}'
   ```
3. Exploit it (`challenges/web-sqli-login/SOLUTION.md`). The page shows **this team's** flag.
4. Log in as `ada` (_Segfault Squad_), start the same challenge: a different container, port and
   flag.
5. Submit neo's flag as `ada`. It is rejected and **Admin → Alerts** shows a flag-sharing alert
   naming both teams.
6. **Extend** near expiry, **Restart**, **Stop**. Expired instances are reaped automatically.
7. **Admin → Instances:** list and kill any instance.
8. Code: `apps/orchestrator` (dockerode + BullMQ), the socket proxy in `docker-compose.yml`.
   [README](../README.md#custom-major-module-dynamic-isolated-challenge-instances-m6) gives the
   justification.

### Machines, labs & attackbox (§B extension)

9. **Machine:** open `machine-lighthouse`. It shows two flags (`user`, `root`) and two endpoints
   (HTTP + SSH). Start it, launch the **attackbox**, open its terminal, and follow
   `challenges/machine-lighthouse/SOLUTION.md` (command injection → keeper → `sudo find`). Each flag
   submits and scores independently; the card shows `2/2 flags` once both are in.
10. **Lab:** open `lab-corp-breach` (three hosts on `dmz`/`internal`). The dialog draws the topology
    (which hosts your attackbox reaches vs. the internal ones). The attackbox sits on `dmz` only, so
    you pivot through `web` (LFI → SSTI → `psql` → `ssh ops@admin` → cron). Three flags.
11. **Isolation & sandbox:** `infra/scripts/isolation-check.sh` prints the static PASS/FAIL checks
    (no egress, no platform, dropped caps, proxy `EXEC=0`); `infra/scripts/isolation-check.sh --live`
    adds the full §18.4 list against two throwaway teams (17 checks: egress, cross-team, platform,
    ticket single-use + cross-team refusal, `docker inspect` of the machine/strict profiles, no flag
    in process environments, the instance cap). Instances run on `runc` (gVisor would break SUID
    privesc and lab DNS); **Admin → Dashboard** shows the runtime on the attackbox tile.
12. **Authoring:** as an author, open a challenge's editor — **Flags**, **Deployment** (validated
    `deploy` spec) and **Solvability checks** (runs `solve.py`) sit beside hints and files.
13. **Admin → Attackboxes:** list and kill any team's attackbox.
14. Code: `apps/terminal-gateway` (ticket → cookie → ttyd proxy), `apps/orchestrator` profiles,
    `labs`, `attackboxes` and `checks`; the attackbox image in `infra/attackbox`.

## M7: Two-factor authentication (Minor, 1 pt)

1. **Settings → Security → Enable 2FA**: scan the QR code with any TOTP app and confirm a code.
2. Download the 10 recovery codes.
3. Log out, log in again: a code is asked after the password.
4. Log in once with a recovery code. It cannot be used twice.
5. **Admin → Users → Reset 2FA** for a user who lost their device.

## M8: Gamification (Minor, 1 pt)

1. Solve a challenge: a toast shows the XP gained and the level bar in the navbar moves.
2. The first solve of a challenge gives the _First Blood_ bonus and achievement.
3. **Profile** (`/users/neo`): level, XP and the badges grid with locked and unlocked achievements.
4. **Leaderboard:** players ranked by XP, with search and pagination. Everything is persistent:
   reload or log in elsewhere.

## M9: File upload and management (Minor, 1 pt)

1. **Settings → Profile → Avatar:** pick a JPEG. There is a progress bar, then it is shown
   re-encoded to 256×256 WebP; EXIF is stripped.
2. Try a `.exe` renamed to `.png`: refused by the client and by the server (magic bytes).
3. Try a file over 2 MB: refused before upload.
4. As `author`, edit a challenge and attach a file. Players can download it once the challenge is
   published; before that it answers 404.
5. Delete the avatar or the attachment: the file disappears from disk too.

## M10: ORM (Minor, 1 pt)

- `apps/api/prisma/schema.prisma` holds every model, relation and constraint. The ER diagram is in
  the [README](../README.md#database-schema).
- Migrations live in `apps/api/prisma/migrations/` and are applied automatically when the API
  starts. The database URL is built from Vault secrets at runtime, so check them in Postgres:
  ```bash
  docker compose exec postgres psql -U flaghub -d flaghub \
    -c 'select migration_name, finished_at from _prisma_migrations'
  ```
- Constraints carry the business rules. Example: the unique `(challengeId, teamId)` on `Solve`
  makes double scoring impossible, even with 100 parallel submissions
  (`apps/api/test/e2e/submit.e2e-spec.ts`).
