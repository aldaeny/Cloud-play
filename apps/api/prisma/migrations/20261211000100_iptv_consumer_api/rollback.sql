-- Rollback for 20261211000100_iptv_consumer_api
-- Drops the additive IPTV consumer-API tables in dependency order.

DROP TABLE IF EXISTS "IPTVSyncJob";
DROP TABLE IF EXISTS "TranscodingProfile";
DROP TABLE IF EXISTS "EPGProgram";
DROP TABLE IF EXISTS "EPGChannel";
DROP TABLE IF EXISTS "IPTVConnection";
DROP TABLE IF EXISTS "IPTVAccount";
DROP TABLE IF EXISTS "M3USource";
DROP TABLE IF EXISTS "IPTVCategory";
