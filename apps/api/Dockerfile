# syntax=docker/dockerfile:1.7
# Built from the REPO ROOT as context (see .ci/stack.yml build_context: ".")
# so the pnpm workspace + the single root lockfile are visible.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm" PATH="/pnpm:$PATH" CI="1"
RUN corepack enable && corepack prepare pnpm@11.1.3 --activate
WORKDIR /repo

# deps — copy only manifests first to maximise layer cache
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# build — compile just the api to apps/api/dist
FROM deps AS build
COPY . .
RUN pnpm --filter @simulation/api build

# deploy — self-contained dir (prod deps + compiled dist) at /app.
# package-import-method=copy forces real file copies instead of pnpm's default
# store hardlinks. Otherwise byte-identical files deduped across packages (e.g.
# @anthropic-ai/sdk and openai both ship an identical resources/beta.d.mts) share
# one inode, Docker encodes the second path as a hardlink in the layer tar, and
# containerd's overlayfs snapshotter intermittently fails to materialise it on the
# target host ("failed to extract layer ... link ...: no such file or directory").
FROM build AS deploy
RUN npm_config_package_import_method=copy pnpm --filter @simulation/api deploy --prod --legacy /app

# runtime — small, non-root
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
# Refresh Debian packages so the image ships current security patches; the CI
# Trivy gate fails the build on any HIGH/CRITICAL OS-package CVE.

# Also drop npm/npx/corepack: the app runs via `node` directly, and the bundled
# npm vendors a vulnerable picomatch (CVE-2026-33671) that pnpm overrides can't
# reach. Removing them clears the finding and shrinks the runtime attack surface.
RUN apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/* \
    && rm -rf /usr/local/lib/node_modules/npm \
              /usr/local/lib/node_modules/corepack \
              /usr/local/bin/npm \
              /usr/local/bin/npx \
              /usr/local/bin/corepack
WORKDIR /app
COPY --from=deploy --chown=node:node /app ./
USER node
# PORT is injected at deploy time from the runtime secret; default matches config.ts.
ENV PORT=8787
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
