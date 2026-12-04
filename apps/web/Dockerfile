# syntax=docker/dockerfile:1.7
# FlagHub web dev server (./flaghub dev only). Production serves the build from the WAF image
# (infra/waf/Dockerfile), so this image is never deployed.
ARG NODE_IMAGE=node:20-alpine

FROM ${NODE_IMAGE} AS dev
RUN corepack enable
ENV HUSKY=0 PNPM_HOME=/pnpm CI=true
WORKDIR /repo
COPY package.json ./
RUN corepack install
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile --filter @flaghub/web...
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @flaghub/shared build && chown -R node:node /repo/apps/web
# Run as an unprivileged user; vite is started directly (no corepack/pnpm at runtime, the app
# network has no internet access). It writes its dependency cache to apps/web/node_modules/.vite.
USER node
WORKDIR /repo/apps/web
EXPOSE 5173
CMD ["./node_modules/.bin/vite", "--host", "0.0.0.0", "--strictPort"]
