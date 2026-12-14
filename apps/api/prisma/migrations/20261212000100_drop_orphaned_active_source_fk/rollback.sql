-- Rollback: re-add the orphaned foreign key constraint (not recommended).
-- This re-creates the FK that was dropped in the forward migration.
-- Only run if the application explicitly needs the DB-level FK enforcement
-- for activeSourceId (it currently manages this in application code).

ALTER TABLE "ExternalChannel"
  ADD FOREIGN KEY ("tenantId", "id", "activeSourceId")
  REFERENCES "ChannelSource" ("tenantId", "channelId", "id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;
