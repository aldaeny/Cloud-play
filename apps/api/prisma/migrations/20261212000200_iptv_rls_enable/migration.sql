-- Enable Row Level Security on IPTV consumer tables + RefreshToken.
--
-- The backend RLS default-deny migration (20261110010000) was created before
-- the IPTV consumer tables and RefreshToken existed. These tables store
-- tenant-scoped data (accounts, connections, EPG, sources, transcoding
-- profiles, sync jobs, refresh tokens) and MUST have RLS enabled so the
-- `authenticated` and `anon` browser roles are denied access. The API service
-- role bypasses RLS via its superuser connection.
--
-- No policies are created here — the default-deny posture means browser roles
-- get no rows unless an explicit policy grants access (same as all other
-- backend tables in the 20261110010000 migration).

ALTER TABLE "IPTVCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "M3USource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "IPTVAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "IPTVConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EPGChannel" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EPGProgram" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TranscodingProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "IPTVSyncJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RefreshToken" ENABLE ROW LEVEL SECURITY;
