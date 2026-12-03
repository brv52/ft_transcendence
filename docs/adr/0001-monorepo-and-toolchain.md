# ADR 0001: pnpm monorepo, shared zod package and pinned toolchain

- **Status:** accepted
- **Date:** 2026-12-04
- **Deciders:** ROLE_TL

## Context

The SPA, the API and the orchestrator share DTOs, validation rules, WebSocket contracts and
domain formulas (scoring, levels). The subject requires validation on both frontend and backend.

## Options considered

1. **Separate repositories** — independent releases, but duplicated types and drift.
2. **pnpm workspaces monorepo** — one lockfile, `pnpm deploy` for slim images, workspace
   protocol for the shared package.
3. **Nx / Turborepo** — powerful caching, but an extra tool to learn for a five-person team.

## Decision

pnpm workspaces (`apps/*`, `packages/*`). `@flaghub/shared` is built with tsup to both ESM
(Vite) and CJS (NestJS). Versions are pinned to the majors named in the specification
(TypeScript 5, zod 3, NestJS 10, React 18, Prisma 5, pnpm 9) rather than the newest majors,
because nestjs-zod and the NestJS 10 ecosystem target these versions and they are well-documented.

## Consequences

- One `pnpm install` for everything; CI caches a single store.
- Shared package must be built before dependants typecheck (`pnpm typecheck` handles it).
- Upgrading majors is a deliberate, separate task (Dependabot groups only minor/patch dev updates).
