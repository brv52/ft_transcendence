_This project has been created as part of the 42 curriculum by ROLE_TL, ROLE_PM, ROLE_PO, ROLE_FE, ROLE_SEC._

# FlagHub

FlagHub is a self-hosted Capture-The-Flag platform: teams solve security challenges, start
isolated per-team challenge instances, and compete on a live scoreboard. All traffic passes a
hardened ModSecurity WAF and all secrets live in HashiCorp Vault.

> 🚧 Work in progress. The full README (instructions, modules, team, contributions) is completed
> as part of task P9.7.

## Quick start

```bash
git clone <repo> flaghub && cd flaghub
./flaghub            # or: make
```

Requirements: Docker ≥ 24 with Compose v2, bash, ~5 GB free disk.

## Development

```bash
corepack enable && pnpm install
pnpm lint && pnpm typecheck && pnpm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow and commit convention.

## Team Information

| Role                               | Member   | Responsibilities                                                        |
| ---------------------------------- | -------- | ----------------------------------------------------------------------- |
| Tech Lead / Infra                  | ROLE_TL  | Architecture, Docker/compose, smart wrapper, WAF, instance orchestrator |
| Project Manager / Backend          | ROLE_PM  | Planning, board, auth, teams, permissions, WebSockets                   |
| Product Owner / Backend + Frontend | ROLE_PO  | Feature scope, challenges, scoring, gamification, challenge content     |
| Frontend developer                 | ROLE_FE  | SPA, design system, pages                                               |
| Security / QA                      | ROLE_SEC | Vault, 2FA, testing, hardening, legal pages                             |

## License

[MIT](LICENSE)
