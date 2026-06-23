# syntax=docker/dockerfile:1.7
# Built from the REPO ROOT as context (see .ci/stack.yml build_context: ".").
# Stage 1 builds the Vite SPA; stage 2 serves it with non-root nginx, listening
# on $PORT and reverse-proxying /api to $API_UPSTREAM (both injected at runtime).
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm" PATH="/pnpm:$PATH" CI="1"
RUN corepack enable && corepack prepare pnpm@11.1.3 --activate
WORKDIR /repo

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm --filter @simulation/web build

# runtime — non-root nginx (uid 101). The image's entrypoint runs envsubst over
# /etc/nginx/templates/*.template at startup; the filter limits substitution to
# our two vars so nginx's own $variables are left intact.
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
# Refresh Alpine packages so the image ships current security patches. The base
# tag lags behind Alpine 3.21's patched libssl/libpng/libxml2/zlib/etc., and the
# CI Trivy gate fails the build on any HIGH/CRITICAL OS-package CVE. Runs as root
# (apk needs it), then drops back to the non-root nginx uid the base image uses.
USER root
RUN apk upgrade --no-cache
USER 101
ENV NGINX_ENVSUBST_FILTER="^(PORT|API_UPSTREAM)$"
# Defaults; the box overrides these from the dev/simulation/web secret + injected PORT.
ENV PORT=8080
ENV API_UPSTREAM="https://simulation-api.hiddenhighlights.com"
COPY apps/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1 || exit 1
