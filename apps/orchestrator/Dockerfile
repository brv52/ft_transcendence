# syntax=docker/dockerfile:1.7
# FlagHub orchestrator: talks to Docker only through the socket proxy (DOCKER_HOST=tcp://docker-proxy:2375).
ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS base
RUN corepack enable
ENV HUSKY=0 PNPM_HOME=/pnpm CI=true
WORKDIR /repo
COPY package.json ./
RUN corepack install

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY packages/vault/package.json packages/vault/
COPY apps/orchestrator/package.json apps/orchestrator/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile --filter @flaghub/orchestrator...

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/orchestrator apps/orchestrator
RUN pnpm --filter "@flaghub/orchestrator^..." build && pnpm --filter @flaghub/orchestrator build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm --filter @flaghub/orchestrator deploy --prod /out && \
    rm -rf /out/src /out/test /out/dist /out/Dockerfile /out/jest*.js /out/tsconfig*.json && \
    cp -r apps/orchestrator/dist /out/dist

FROM ${NODE_IMAGE} AS prod
RUN apk add --no-cache tini wget && addgroup -S app && adduser -S -G app app
WORKDIR /app
COPY --from=build --chown=root:root /out ./
USER app
ENV NODE_ENV=production HEALTH_PORT=8081
EXPOSE 8081
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:8081/healthz >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
