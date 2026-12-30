# syntax=docker/dockerfile:1
# One build, five images (targets): api, worker, web, migrate, backup.
#   docker compose -f deploy/compose.prod.yml build
# The images hold no settings or secrets: everything comes from the environment at run time.

ARG NODE_IMAGE=node:24-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NEXT_TELEMETRY_DISABLED=1
# pnpm comes from corepack at the version pinned in package.json ("packageManager").
# OpenSSL: Prisma's migration engine needs it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable
WORKDIR /repo

# ---------------------------------------------------------------- build everything once
FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile
# The web server's /api/v1 rewrite is fixed at build time. In production the reverse proxy
# sends /api/v1 to the API itself (deploy/Caddyfile), so this is only a fallback.
ARG API_URL=http://api:4000
ENV API_URL=${API_URL} \
    NEXT_OUTPUT=standalone
# One package at a time keeps the build machine's memory use moderate.
RUN NODE_OPTIONS=--max-old-space-size=3072 pnpm -r --workspace-concurrency=1 build
# Self-contained folders with production dependencies only (workspace packages copied in).
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @itp/api deploy --legacy --prod /out/api \
 && pnpm --filter @itp/worker deploy --legacy --prod /out/worker \
 && pnpm --filter @itp/backup deploy --legacy --prod /out/backup \
 && pnpm --filter @itp/db deploy --legacy /out/db

# ---------------------------------------------------------------- run-time base
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Files belong to root and the process runs as "node": the code cannot change itself.
USER node

FROM runtime AS api
COPY --from=build /out/api /app
EXPOSE 4000
CMD ["node", "dist/main.js"]

FROM runtime AS worker
COPY --from=build /out/worker /app
CMD ["node", "dist/main.js"]

FROM runtime AS web
COPY --from=build /repo/apps/web/.next/standalone /app
COPY --from=build /repo/apps/web/.next/static /app/apps/web/.next/static
ENV PORT=3000 \
    HOSTNAME=0.0.0.0
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

# ---------------------------------------------------------------- migrations (one-shot)
# The database package with its development dependencies: the Prisma CLI, the schema and the
# migrations, nothing else. OpenSSL: Prisma's migration engine needs it.
FROM ${NODE_IMAGE} AS migrate
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /out/db /app
WORKDIR /app
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

# ---------------------------------------------------------------- database backups
# The PostgreSQL image brings pg_dump and pg_restore of the server's own major version; Node.js
# comes from the Node image; age encrypts the dumps.
FROM ${NODE_IMAGE} AS node-binary
FROM postgres:18 AS backup
RUN apt-get update \
 && apt-get install -y --no-install-recommends age \
 && rm -rf /var/lib/apt/lists/*
COPY --from=node-binary /usr/local/bin/node /usr/local/bin/node
COPY --from=build /out/backup /app
# Work folder for one dump at a time (a volume in compose), writable by the backup user only.
RUN install -d -o postgres -g postgres -m 700 /work
WORKDIR /app
USER postgres
ENTRYPOINT []
CMD ["node", "dist/main.js", "schedule"]
