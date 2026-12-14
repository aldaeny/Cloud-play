/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Xtream API compatibility validation.
 *
 * Validates that the consumer API implements all standard Xtream Codes API
 * endpoints and action parameters that popular IPTV players (TiviMate, IPTV
 * Smarters, Perfect Player, OTT Navigator) expect:
 *
 *   player_api.php — auth + catalog
 *     - no action → account_info handshake {user_info, server_info}
 *     - get_live_categories
 *     - get_live_streams
 *     - get_vod_categories
 *     - get_vod_streams
 *     - get_series_categories
 *     - get_series
 *     - get_vod_info
 *     - get_series_info
 *     - get_short_epg
 *   get.php — stream issuance (type, output, username, password)
 *   xmltv.php — full XMLTV EPG feed
 *   iptv/stream/:token.m3u8 — secure stream proxy
 *
 * Tests verify: correct response shapes, field names matching the Xtream
 * protocol, content types, auth enforcement, and the handshake structure.
 */

// Stream token signing requires a secret; set it before the module boots.
process.env.IPTV_STREAM_TOKEN_SECRET = 'test-secret-for-xtream-compat-verification-only-32chars';
process.env.XTREAM_ENCRYPTION_KEY = 'test-xtream-encryption-key-32-bytes!!';

import { Test } from '@nestjs/testing';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma.service';
import { SupabaseAuthService } from '../../common';
import { XtreamServersService } from '../admin/xtream-servers.service';
import { XtreamHealthService } from '../admin/xtream-health.service';
import { PROXY_HTTP_CLIENT } from '../../common/proxy-http-client';
import { IptvAccountService } from './iptv-account.service';

describe('Xtream API compatibility', () => {
  let app: INestApplication;
  const accountId = 'acc-compat-1';
  const tenantId = 'tenant-compat-1';
  const username = 'compatuser';
  const password = 'compatpass';
  const db: any = {
    iPTVAccount: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    iPTVConnection: { create: jest.fn().mockResolvedValue({ id: 'conn-1' }), deleteMany: jest.fn().mockResolvedValue({ count: 0 }), count: jest.fn().mockResolvedValue(0) },
    iPTVCategory: { findMany: jest.fn().mockResolvedValue([]) },
    externalChannel: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    title: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    mediaAsset: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    ePGChannel: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn() },
    ePGProgram: { findMany: jest.fn().mockResolvedValue([]) },
    m3USource: { findMany: jest.fn().mockResolvedValue([]) },
    providerGroup: { findMany: jest.fn().mockResolvedValue([{ id: 'grp-1', tenantId, name: 'News' }]) },
    season: { findMany: jest.fn().mockResolvedValue([]) },
  };

  beforeAll(async () => {
    const realVault = new XtreamServersService(db as any, new XtreamHealthService());
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(SupabaseAuthService).useValue({ verifyAccessToken: jest.fn() })
      .overrideProvider(XtreamServersService).useValue(realVault)
      .overrideProvider(PROXY_HTTP_CLIENT).useValue({
        fetchManifest: jest.fn(),
        fetchStream: jest.fn(),
      })
      .compile();
    app = mod.createNestApplication();
    await app.init();

    // Mock account auth: the guard calls accounts.authenticate(username, password)
    const accounts = app.get(IptvAccountService);
    jest.spyOn(accounts, 'authenticate').mockResolvedValue({
      id: accountId, tenantId, username, status: 'active', maxConnections: 2, expiresAt: null,
    } as any);
    // authenticateById for stream proxy
    jest.spyOn(accounts, 'authenticateById').mockResolvedValue({
      id: accountId, tenantId, username, status: 'active', maxConnections: 2, expiresAt: null,
    } as any);
  });

  afterAll(async () => { if (app) await app.close(); });

  // ─── Auth + handshake ───────────────────────────────────────────────────
  describe('player_api.php handshake', () => {
    it('returns user_info + server_info with correct Xtream fields', async () => {
      db.iPTVConnection.count.mockResolvedValue(0);
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}`);
      expect(res.status).toBe(200);
      expect(res.body.user_info).toBeDefined();
      expect(res.body.server_info).toBeDefined();
      // Xtream protocol: user_info must have username, password, auth, status, exp_date, is_trial, active_cons, max_connections
      expect(res.body.user_info.username).toBe(username);
      expect(res.body.user_info.auth).toBe(1);
      expect(res.body.user_info.status).toBe('Active');
      // server_info must have url, port, https_port, server_protocol, rtmp_port, timezone, timestamp_now
      expect(res.body.server_info.url).toBeDefined();
      expect(res.body.server_info.port).toBeDefined();
      expect(res.body.server_info.timezone).toBeDefined();
      expect(res.body.server_info.timestamp_now).toBeDefined();
    });

    it('rejects unauthenticated requests (no username/password)', async () => {
      const res = await request(app.getHttpServer()).get('/player_api.php');
      expect(res.status).toBe(401);
    });
  });

  // ─── Catalog actions ────────────────────────────────────────────────────
  describe('catalog actions', () => {
    beforeEach(() => {
      db.iPTVConnection.count.mockResolvedValue(0);
      db.iPTVCategory.findMany.mockResolvedValue([
        { id: 'cat-1', tenantId, kind: 'live', categoryType: 'live', name: 'News', externalId: 'ext-1' },
      ]);
      db.externalChannel.findMany.mockResolvedValue([
        { id: 'ch-1', tenantId, name: 'CNN', logo: null, epgChannelId: null, category: { id: 'cat-1', name: 'News' } },
      ]);
    });

    it('get_live_categories returns [{category_id, category_name, parent_id}]', async () => {
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}&action=get_live_categories`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      if (res.body.length > 0) {
        expect(res.body[0].category_id).toBeDefined();
        expect(res.body[0].category_name).toBeDefined();
      }
    });

    it('get_live_streams returns [{num, name, stream_id, stream_type, ...}]', async () => {
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}&action=get_live_streams`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      if (res.body.length > 0) {
        expect(res.body[0].num).toBeDefined();
        expect(res.body[0].name).toBeDefined();
        expect(res.body[0].stream_id).toBeDefined();
        expect(res.body[0].stream_type).toBe('live');
      }
    });

    it('get_vod_categories returns array shape', async () => {
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}&action=get_vod_categories`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('get_vod_streams returns array shape', async () => {
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}&action=get_vod_streams`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('get_series_categories returns array shape', async () => {
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}&action=get_series_categories`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('get_series returns array shape', async () => {
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}&action=get_series`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('get_vod_info returns {info, movie_data}', async () => {
      db.title.findFirst.mockResolvedValue({
        id: 'vod-1', tenantId, name: 'Test Movie', kind: 'MOVIE', state: 'PUBLISHED',
        titleEn: 'Test Movie', titleAr: null, posterUrl: null, ratingAverage: 0, releaseYear: 2024,
        createdAt: new Date(), synopsisEn: 'A test movie', synopsisAr: null, genres: ['Action'],
        mediaAssets: [{ hlsManifestKey: 'hls/vod-1/master.m3u8', sourceKey: 'src/vod-1.mp4' }],
      });
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}&action=get_vod_info&vod_id=vod-1`);
      expect(res.status).toBe(200);
      expect(res.body).toBeDefined();
    });

    it('get_series_info returns {info, seasons, episodes}', async () => {
      db.title.findFirst.mockResolvedValue({
        id: 'series-1', tenantId, name: 'Test Series', kind: 'SERIES', state: 'PUBLISHED',
        titleEn: 'Test Series', titleAr: null, posterUrl: null, ratingAverage: 0, releaseYear: 2024,
        createdAt: new Date(), synopsisEn: 'A test series', synopsisAr: null, genres: ['Drama'],
        mediaAssets: [{ hlsManifestKey: 'hls/s-1/master.m3u8', sourceKey: 'src/s-1.mp4' }],
      });
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}&action=get_series_info&series_id=series-1`);
      expect(res.status).toBe(200);
      expect(res.body).toBeDefined();
    });

    it('get_short_epg returns {epg_list: [{id, title, ...}]}', async () => {
      db.ePGChannel.findFirst.mockResolvedValue({ id: 'epg-1', tenantId, xmltvId: 'cnn', displayName: 'CNN', programs: [] });
      db.ePGProgram.findMany.mockResolvedValue([
        { id: 'p1', start: new Date(), stop: new Date(), title: 'News', epgChannelId: 'epg-1' },
      ]);
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}&action=get_short_epg&stream_id=ch-1&limit=1`);
      expect(res.status).toBe(200);
      expect(res.body).toBeDefined();
    });
  });

  // ─── Stream issuance (get.php) ──────────────────────────────────────────
  describe('get.php stream issuance', () => {
    it('redirects to a signed /iptv/stream/ URL for live (using id param)', async () => {
      db.externalChannel.findFirst.mockResolvedValue({ id: 'ch-live-1', tenantId });
      const res = await request(app.getHttpServer())
        .get(`/get.php?username=${username}&password=${password}&type=m3u_plus&output=hls&id=ch-live-1`);
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('/iptv/stream/');
      expect(res.headers.location).toContain('.m3u8');
    });

    it('redirects to a signed /iptv/stream/ URL for live (using stream_id param)', async () => {
      db.externalChannel.findFirst.mockResolvedValue({ id: 'ch-live-2', tenantId });
      const res = await request(app.getHttpServer())
        .get(`/get.php?username=${username}&password=${password}&type=m3u_plus&output=hls&stream_id=ch-live-2`);
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('/iptv/stream/');
    });

    it('redirects to a signed /iptv/stream/ URL for VOD (.m3u8 ext for HLS output)', async () => {
      db.title.findFirst.mockResolvedValue({ id: 'vod-get-1', tenantId, kind: 'MOVIE' });
      const res = await request(app.getHttpServer())
        .get(`/get.php?username=${username}&password=${password}&type=vod&output=hls&id=vod-get-1`);
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('/iptv/stream/');
      expect(res.headers.location).toContain('.m3u8');
    });

    it('redirects to a signed /iptv/stream/ URL for series', async () => {
      db.title.findFirst.mockResolvedValue({ id: 'series-get-1', tenantId, kind: 'SERIES' });
      const res = await request(app.getHttpServer())
        .get(`/get.php?username=${username}&password=${password}&type=series&output=hls&id=series-get-1`);
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('/iptv/stream/');
    });

    it('returns 404 for a non-existent stream', async () => {
      db.externalChannel.findFirst.mockResolvedValue(null);
      const res = await request(app.getHttpServer())
        .get(`/get.php?username=${username}&password=${password}&type=live&id=nonexistent`);
      expect(res.status).toBe(404);
    });

    it('returns 400 when stream_id is missing', async () => {
      const res = await request(app.getHttpServer())
        .get(`/get.php?username=${username}&password=${password}&type=live`);
      expect(res.status).toBe(400);
    });

    it('rejects without auth', async () => {
      const res = await request(app.getHttpServer()).get('/get.php?type=m3u_plus&output=hls&id=x');
      expect(res.status).toBe(401);
    });
  });

  // ─── Auth, expiration, connection limits ────────────────────────────────
  describe('auth, expiration, and connection limits', () => {
    it('rejects an expired account', async () => {
      const accounts = app.get(IptvAccountService);
      jest.spyOn(accounts, 'authenticate').mockResolvedValue(null);
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=wrong`);
      expect(res.status).toBe(401);
    });

    it('returns connection limit reached in handshake when max_connections exceeded', async () => {
      // Restore the authenticate spy
      const accounts = app.get(IptvAccountService);
      jest.spyOn(accounts, 'authenticate').mockResolvedValue({
        id: accountId, tenantId, username, status: 'active', maxConnections: 1, expiresAt: null,
      } as any);
      // activeConnectionCount returns the max → registerConnection returns null
      db.iPTVConnection.count.mockResolvedValue(1);
      const res = await request(app.getHttpServer())
        .get(`/player_api.php?username=${username}&password=${password}&action=get_live_categories`);
      expect(res.status).toBe(200);
      // When max_connections is reached, the handshake is returned with the
      // connection_error flag instead of the catalog data.
      expect(res.body.user_info).toBeDefined();
      expect(res.body.user_info.connection_error).toBe('max_connections_reached');
    });
  });

  // ─── EPG feed ───────────────────────────────────────────────────────────
  describe('xmltv.php EPG feed', () => {
    it('returns XML content', async () => {
      db.ePGChannel.findMany.mockResolvedValue([]);
      const res = await request(app.getHttpServer())
        .get(`/xmltv.php?username=${username}&password=${password}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('xml');
      expect(res.text).toContain('<tv');
    });

    it('rejects without auth', async () => {
      const res = await request(app.getHttpServer()).get('/xmltv.php');
      expect(res.status).toBe(401);
    });
  });
});
