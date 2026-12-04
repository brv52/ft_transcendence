# syntax=docker/dockerfile:1.7
# FlagHub API. Targets: prod (default in compose), dev (watch mode, docker-compose.dev.yml).
ARG NODE_IMAGE=node:20-alpine

FROM ${NODE_IMAGE} AS base
RUN apk add --no-cache openssl && corepack enable
ENV HUSKY=0 PNPM_HOME=/pnpm CI=true
WORKDIR /repo
COPY package.json ./
# Downloads the pinned pnpm (packageManager field) once, in its own layer.
RUN corepack install

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY packages/vault/package.json packages/vault/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile --filter @flaghub/api...

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/api apps/api
# Builds every workspace package the API depends on, then the API.
RUN pnpm --filter "@flaghub/api^..." build && pnpm --filter @flaghub/api build
# Self-contained production tree: prod deps only, workspace deps copied in, Prisma client generated
# for this platform.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm --filter @flaghub/api deploy --prod /out && \
    rm -rf /out/src /out/test /out/dist /out/Dockerfile /out/jest*.js /out/nest-cli.json /out/tsconfig*.json && \
    cp -r apps/api/dist /out/dist && \
    cd /out && ./node_modules/.bin/prisma generate

FROM ${NODE_IMAGE} AS prod
RUN apk add --no-cache openssl tini wget && addgroup -S app && adduser -S -G app app \
    && mkdir -p /uploads && chown app:app /uploads
WORKDIR /app
COPY --from=build --chown=root:root /out ./
USER app
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
# seed.js loads secrets from Vault, applies migrations and runs the idempotent seed; then the API.
CMD ["sh", "-c", "node dist/seed.js && exec node dist/main.js"]

FROM deps AS dev
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter "@flaghub/api^..." build && pnpm --filter @flaghub/api exec prisma generate
ENV NODE_ENV=development
EXPOSE 3000
WORKDIR /repo/apps/api
CMD ["sh", "-c", "pnpm exec nest build && node dist/seed.js && exec pnpm exec nest start --watch --preserveWatchOutput"]
