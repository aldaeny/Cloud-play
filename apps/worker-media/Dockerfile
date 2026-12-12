FROM node:22-alpine AS builder
ARG CLOUDPLAY_RELEASE
LABEL org.opencontainers.image.revision=$CLOUDPLAY_RELEASE
WORKDIR /app
RUN apk add --no-cache ffmpeg openssl && \
    addgroup -S node && adduser -S node -G node
COPY . .
RUN npm ci && npm run prisma:generate -w apps/api && npm run build -w apps/worker-media && \
    npm prune --omit=dev --no-audit --no-fund
FROM node:22-alpine AS runtime
RUN apk add --no-cache ffmpeg openssl && \
    addgroup -S node && adduser -S node -G node
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/apps/worker-media/dist ./apps/worker-media/dist
COPY --from=builder --chown=node:node /app/apps/worker-media/package.json ./apps/worker-media/package.json
COPY --from=builder --chown=node:node /app/apps/api/node_modules/.prisma ./apps/api/node_modules/.prisma
USER node
EXPOSE 3004
CMD ["node", "apps/worker-media/dist/worker.js"]
