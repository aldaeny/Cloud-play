-- IPTV consumer-facing server API: unified categories, M3U source, end-user
-- lineups (IPTVAccount), connection registry, EPG (EPGChannel/EPGProgram),
-- transcoding profiles and sync jobs.
--
-- These models are additive and tenant-scoped. They reuse the existing
-- credential vault (XtreamServersService AES-256-GCM) for M3U source URLs and
-- argon2id for IPTVAccount password hashes. No existing table is altered.

-- Unified operator-curated category registry (live/movie/series).
CREATE TABLE "IPTVCategory" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceRef" TEXT,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "IPTVCategory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "IPTVCategory_tenantId_kind_externalId_key" ON "IPTVCategory"("tenantId", "kind", "externalId");
CREATE INDEX "IPTVCategory_tenantId_kind_idx" ON "IPTVCategory"("tenantId", "kind");

-- Operator-managed M3U/M3U8 playlist source.
CREATE TABLE "M3USource" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "urlEncrypted" TEXT,
    "contentHash" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncAt" TIMESTAMPTZ(6),
    "lastError" TEXT,
    "channelCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "M3USource_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "M3USource_tenantId_name_key" ON "M3USource"("tenantId", "name");
CREATE INDEX "M3USource_tenantId_enabled_idx" ON "M3USource"("tenantId", "enabled");

-- End-user IPTV lineup credentials (Xtream-style).
CREATE TABLE "IPTVAccount" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "maxConnections" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "IPTVAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "IPTVAccount_tenantId_username_key" ON "IPTVAccount"("tenantId", "username");
CREATE INDEX "IPTVAccount_tenantId_status_idx" ON "IPTVAccount"("tenantId", "status");

-- Active IPTV connection registry.
CREATE TABLE "IPTVConnection" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "userAgent" TEXT,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "IPTVConnection_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "IPTVConnection_tenantId_accountId_expiresAt_idx" ON "IPTVConnection"("tenantId", "accountId", "expiresAt");
CREATE INDEX "IPTVConnection_expiresAt_idx" ON "IPTVConnection"("expiresAt");

-- EPG channel mapping.
CREATE TABLE "EPGChannel" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "xmltvId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "icon" TEXT,
    "lang" TEXT NOT NULL DEFAULT 'ar',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "EPGChannel_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EPGChannel_tenantId_xmltvId_key" ON "EPGChannel"("tenantId", "xmltvId");
CREATE INDEX "EPGChannel_tenantId_idx" ON "EPGChannel"("tenantId");

-- EPG programs.
CREATE TABLE "EPGProgram" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "epgChannelId" UUID NOT NULL,
    "start" TIMESTAMPTZ(6) NOT NULL,
    "stop" TIMESTAMPTZ(6) NOT NULL,
    "title" TEXT NOT NULL,
    "subTitle" TEXT,
    "desc" TEXT,
    "category" TEXT,
    "language" TEXT,
    "icon" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EPGProgram_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EPGProgram_tenantId_epgChannelId_start_idx" ON "EPGProgram"("tenantId", "epgChannelId", "start");
CREATE INDEX "EPGProgram_tenantId_start_stop_idx" ON "EPGProgram"("tenantId", "start", "stop");
ALTER TABLE "EPGProgram" ADD CONSTRAINT "EPGProgram_epgChannelId_fkey"
    FOREIGN KEY ("epgChannelId") REFERENCES "EPGChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Configurable transcoding quality profiles.
CREATE TABLE "TranscodingProfile" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "widthPx" INTEGER NOT NULL,
    "heightPx" INTEGER NOT NULL,
    "bitrateKbps" INTEGER NOT NULL,
    "videoCodec" TEXT NOT NULL DEFAULT 'h264',
    "audioCodec" TEXT NOT NULL DEFAULT 'aac',
    "container" TEXT NOT NULL DEFAULT 'hls',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TranscodingProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TranscodingProfile_tenantId_name_key" ON "TranscodingProfile"("tenantId", "name");

-- Durable source synchronization job records.
CREATE TABLE "IPTVSyncJob" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceRef" TEXT,
    "action" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "added" INTEGER NOT NULL DEFAULT 0,
    "changed" INTEGER NOT NULL DEFAULT 0,
    "removed" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedAt" TIMESTAMPTZ(6),
    "finishedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IPTVSyncJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "IPTVSyncJob_tenantId_sourceType_status_idx" ON "IPTVSyncJob"("tenantId", "sourceType", "status");
