# syntax=docker/dockerfile:1.7
# Edge image: OWASP CRS v4 (LTS) on nginx + FlagHub config + the built SPA.

# ---- SPA build -----------------------------------------------------------------------------
FROM node:22-alpine AS web
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter @flaghub/web...
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @flaghub/shared build && pnpm --filter @flaghub/web build

# ---- WAF configuration (usable without the SPA, e.g. for tests) ------------------------------
FROM owasp/modsecurity-crs:4.25.2-nginx-alpine-202611300311-lts AS base
ENV API_UPSTREAM=api:3000 \
    WEB_UPSTREAM=web:5173 \
    TERMINAL_UPSTREAM=terminal-gateway:8080 \
    SPA_MODE=static \
    HTTPS_PORT=8443 \
    MODSEC_RULE_ENGINE=On \
    MODSEC_AUDIT_LOG=/dev/stdout \
    MODSEC_AUDIT_LOG_FORMAT=JSON \
    MODSEC_REQ_BODY_LIMIT=52428800 \
    MODSEC_REQ_BODY_NOFILES_LIMIT=1048576 \
    ALLOWED_METHODS="GET HEAD POST OPTIONS PUT PATCH DELETE" \
    BLOCKING_PARANOIA=2 \
    DETECTION_PARANOIA=2 \
    ANOMALY_INBOUND=5 \
    ANOMALY_OUTBOUND=4 \
    SERVER_TOKENS=off \
    SERVER_HEADER=""
# Audit only rule matches and 5xx (not every 401 from a failed login), and never log request
# headers/bodies or response headers: they carry passwords, bearer tokens and refresh cookies.
# A = transaction line (method, URI, client), H = rule messages, Z = end.
ENV MODSEC_AUDIT_LOG_RELEVANT_STATUS="^5" \
    MODSEC_AUDIT_LOG_PARTS=AHZ
COPY infra/waf/nginx/default.conf.template /etc/nginx/templates/conf.d/default.conf.template
COPY infra/waf/nginx/snippets/ /etc/nginx/templates/snippets/
COPY infra/waf/modsecurity/*.conf /etc/modsecurity.d/owasp-crs/rules/
COPY infra/waf/static/ /usr/share/nginx/html/
HEALTHCHECK --interval=5s --timeout=3s --retries=20 CMD curl -fsk https://127.0.0.1:8443/healthz || exit 1

# ---- Production image --------------------------------------------------------------------
FROM base AS prod
COPY --from=web /repo/apps/web/dist /usr/share/nginx/html

# ---- Development image (./flaghub dev): SPA proxied to the Vite dev server ---------------
FROM base AS dev
ENV SPA_MODE=dev
