FROM node:22-alpine AS builder
ARG CLOUDPLAY_RELEASE
LABEL org.opencontainers.image.revision=$CLOUDPLAY_RELEASE
WORKDIR /app
RUN apk add --no-cache ffmpeg openssl
COPY . .
RUN npm ci && npm run prisma:generate -w apps/api && npm run build -w apps/worker-media \
 && ln -sfn ../../apps/api/node_modules/@nestjs/config node_modules/@nestjs/config \
 && ln -sfn ../../apps/api/node_modules/@nestjs/platform-express node_modules/@nestjs/platform-express
FROM node:22-alpine AS runtime
ARG CLOUDPLAY_RELEASE
LABEL org.opencontainers.image.revision=$CLOUDPLAY_RELEASE
RUN apk add --no-cache ffmpeg openssl
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
# npm workspaces may keep version-conflicting dependencies local to apps/api.
# Copy the workspace-scoped tree too (e.g. @nestjs/config is not hoisted to root).
COPY --from=builder --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder --chown=node:node /app/apps/worker-media/dist ./apps/worker-media/dist
COPY --from=builder --chown=node:node /app/apps/worker-media/package.json ./apps/worker-media/package.json
USER node
EXPOSE 3004
CMD ["node", "apps/worker-media/dist/worker.js"]
