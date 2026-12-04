# syntax=docker/dockerfile:1.7
# Runs the full static + unit test suite in a clean container: ./flaghub test
FROM node:20-bookworm-slim AS test
RUN corepack enable && apt-get update -qq && apt-get install -y -qq --no-install-recommends git shellcheck openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts
COPY . .
RUN git init -q 2>/dev/null || true; \
    pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm test:shell
