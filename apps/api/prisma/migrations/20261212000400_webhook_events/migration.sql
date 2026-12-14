-- WebhookEvent table for tracking payment webhook event processing lifecycle.
-- Provides idempotency via providerEventId @unique and audit trail via status states.
-- States: RECEIVED → PROCESSING → PROCESSED | FAILED | RETRY_PENDING

CREATE TABLE "WebhookEvent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "providerEventId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "rawPayload" TEXT NOT NULL,
    "signature" TEXT,
    "processedAt" TIMESTAMPTZ(6),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);

-- Unique constraint: one event per provider event ID (idempotency key)
CREATE UNIQUE INDEX "WebhookEvent_providerEventId_key" ON "WebhookEvent"("providerEventId");

-- Indexes for operational queries
CREATE INDEX "WebhookEvent_status_idx" ON "WebhookEvent"("status");
CREATE INDEX "WebhookEvent_createdAt_idx" ON "WebhookEvent"("createdAt");

-- Enable RLS (default-deny, same posture as all other backend tables)
ALTER TABLE "WebhookEvent" ENABLE ROW LEVEL SECURITY;
