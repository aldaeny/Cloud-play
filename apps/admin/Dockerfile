# Admin dashboard production image.
FROM node:22-alpine AS builder
ARG CLOUDPLAY_RELEASE
LABEL org.opencontainers.image.revision=$CLOUDPLAY_RELEASE
WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund && npm run build -w apps/admin && \
    npm prune --omit=dev --no-audit --no-fund

FROM node:22-alpine AS runtime
RUN addgroup -S node && adduser -S node -G node
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /app/apps/admin/.next ./apps/admin/.next
COPY --from=builder --chown=node:node /app/apps/admin/public ./apps/admin/public
COPY --from=builder --chown=node:node /app/apps/admin/package.json ./apps/admin/package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/package.json ./package.json
USER node
EXPOSE 3002
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3002/',{signal:AbortSignal.timeout(4000)}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["npm", "start", "-w", "apps/admin"]
