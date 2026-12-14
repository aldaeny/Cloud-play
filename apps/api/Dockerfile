# Native Prisma build and runtime use the same libc/OpenSSL family.
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY . .
ENV PRISMA_REQUIRE_NATIVE=true
RUN npm ci --no-audit --no-fund && npm run build --workspace aether-api \
 && test -n "$(find node_modules/.prisma/client -name 'libquery_engine-*.so.node' -print -quit)" \
 && cp -a node_modules/.prisma /tmp/prisma-engine-backup \
 && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && rm -rf node_modules/.prisma && cp -a /tmp/prisma-engine-backup node_modules/.prisma && rm -rf /tmp/prisma-engine-backup \
 && test -n "$(find node_modules/.prisma/client -name 'libquery_engine-*.so.node' -print -quit)"

FROM node:22-bookworm-slim AS runtime
ARG CLOUDPLAY_RELEASE
LABEL org.opencontainers.image.revision=$CLOUDPLAY_RELEASE
WORKDIR /app
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/node_modules ./node_modules
# npm workspaces may keep version-conflicting production dependencies local.
# Copy the pruned API tree too; root node_modules alone misses Nest11.
COPY --from=build --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=node:node /app/apps/api/package.json ./apps/api/package.json
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/health',{signal:AbortSignal.timeout(4000)}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/main.js"]
