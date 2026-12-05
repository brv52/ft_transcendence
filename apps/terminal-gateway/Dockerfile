# syntax=docker/dockerfile:1.7
# FlagHub terminal gateway: tickets → scoped cookie → proxy to the team attackbox (ttyd).
# It joins the app network (WAF) and, through the orchestrator, every fh-term-<team> network.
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
COPY apps/terminal-gateway/package.json apps/terminal-gateway/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile --filter @flaghub/terminal-gateway...

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/terminal-gateway apps/terminal-gateway
RUN pnpm --filter "@flaghub/terminal-gateway^..." build && pnpm --filter @flaghub/terminal-gateway build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm --filter @flaghub/terminal-gateway deploy --prod /out && \
    rm -rf /out/src /out/test /out/dist /out/Dockerfile /out/jest*.js /out/tsconfig*.json && \
    cp -r apps/terminal-gateway/dist /out/dist

FROM ${NODE_IMAGE} AS prod
RUN apk add --no-cache tini wget && addgroup -S app && adduser -S -G app app
WORKDIR /app
COPY --from=build --chown=root:root /out ./
USER app
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
