-- Drop the orphaned foreign key constraint on ExternalChannel.activeSourceId.
--
-- Context: Migration 202611120001 created a composite FK from ExternalChannel
-- (tenantId, id, activeSourceId) → ChannelSource (tenantId, channelId, id).
-- The Prisma schema relation was later commented out (circular composite
-- self-reference is problematic for Prisma), but no migration was created to
-- drop the FK. The activeSourceId column is still used by application code
-- (external-channels.service.ts failover logic) — only the FK constraint is
-- removed here. The column and its values are preserved.

ALTER TABLE "ExternalChannel" DROP CONSTRAINT IF EXISTS "ExternalChannel_tenantId_id_activeSourceId_fkey";
