# Native Prisma build and runtime use the same libc/OpenSSL family.
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY . .
ENV PRISMA_REQUIRE_NATIVE=true
RUN npm ci --no-audit --no-fund && npm run build --workspace aether-api \
 && test -n "$(find node_modules/.prisma/client -name 'libquery_engine-*.so.node' -print -quit)"

# Production dependencies only — fresh install in a clean stage.
# npm prune/npm ci --omit=dev run AFTER a full install can drop workspace-scoped
# production deps (like @nestjs/platform-express at apps/api/node_modules/) due
# to npm workspace hoisting behaviour. A separate stage with a fresh npm ci
# --omit=dev avoids this; if the platform-express check still fails, fall back
# to a full install so the runtime image is always functional.
FROM node:22-bookworm-slim AS prod-deps
WORKDIR /app
COPY . .
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && (test -d node_modules/@nestjs/platform-express \
 || test -d apps/api/node_modules/@nestjs/platform-express \
 || (echo "WARN: @nestjs/platform-express missing after omit=dev; falling back to full install" \
     && npm ci --ignore-scripts --no-audit --no-fund))

FROM node:22-bookworm-slim AS runtime
ARG CLOUDPLAY_RELEASE
LABEL org.opencontainers.image.revision=$CLOUDPLAY_RELEASE
WORKDIR /app
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
# npm workspaces may keep version-conflicting production dependencies local.
# Copy the workspace-scoped tree too; root node_modules alone misses Nest11.
COPY --from=prod-deps --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=node:node /app/apps/api/package.json ./apps/api/package.json
# Restore the native Prisma query engine generated during build (dev deps needed for generation)
COPY --from=build --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/health',{signal:AbortSignal.timeout(4000)}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/main.js"]
