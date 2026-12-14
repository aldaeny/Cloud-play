import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as argon2 from 'argon2';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma.service';

/**
 * End-to-end HTTP test of the Xtream-compatible server API. Uses a mocked
 * PrismaService (no live DB) with a REAL argon2id hash so the auth path is
 * exercised for real. Proves: bad creds → 401, good creds → account info +
 * catalog, get.php → 302 signed-token redirect, xmltv.php → XML, stream proxy
 * → token validation, and tenant isolation.
 */
describe('Xtream server API (player_api.php / get.php / xmltv.php)', () => {
  let app: INestApplication;
  const tenantA = '11111111-1111-4111-8111-111111111111';
  let hashA: string;

  const db = {
    iPTVAccount: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    iPTVConnection: {
      count: jest.fn(),
      create: jest.fn(),
      deleteMany: jest.fn(),
      updateMany: jest.fn(),
    },
    providerGroup: { findMany: jest.fn() },
    externalChannel: { findMany: jest.fn(), findFirst: jest.fn() },
    title: { findMany: jest.fn(), findFirst: jest.fn() },
    season: { findMany: jest.fn() },
    ePGChannel: { findMany: jest.fn(), findFirst: jest.fn() },
    mediaAsset: { count: jest.fn() },
    xtreamServer: { findMany: jest.fn() },
    m3USource: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    iPTVCategory: { upsert: jest.fn() },
    iPTVSyncJob: { create: jest.fn(), update: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };

  beforeAll(async () => {
    process.env.IPTV_STREAM_TOKEN_SECRET = 'a'.repeat(48);
    process.env.XTREAM_ENCRYPTION_KEY = 'b'.repeat(64);
    process.env.DEFAULT_TENANT_ID = tenantA;
    hashA = await argon2.hash('secret-pass', { type: argon2.argon2id });
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .compile();
    app = mod.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    delete process.env.IPTV_STREAM_TOKEN_SECRET;
    delete process.env.XTREAM_ENCRYPTION_KEY;
    delete process.env.DEFAULT_TENANT_ID;
  });

  beforeEach(() => jest.clearAllMocks());

  function accountRow(tenantId: string, username: string, hash: string, maxConn = 2) {
    return {
      id: 'acc-' + username, tenantId, username, status: 'active',
      maxConnections: maxConn, expiresAt: null, passwordHash: hash,
    };
  }

  describe('player_api.php', () => {
    it('rejects missing credentials with 401 before any catalog access', async () => {
      const res = await request(app.getHttpServer()).get('/player_api.php');
      expect(res.status).toBe(401);
      expect(db.iPTVAccount.findFirst).not.toHaveBeenCalled();
    });

    it('rejects bad credentials with 401', async () => {
      db.iPTVAccount.findFirst.mockResolvedValue(null);
      const res = await request(app.getHttpServer()).get('/player_api.php?username=bob&password=wrong');
      expect(res.status).toBe(401);
    });

    it('returns account info (user_info + server_info) with valid credentials', async () => {
      db.iPTVAccount.findFirst.mockResolvedValue(accountRow(tenantA, 'bob', hashA));
      db.iPTVConnection.count.mockResolvedValue(1);
      const res = await request(app.getHttpServer()).get('/player_api.php?username=bob&password=secret-pass');
      expect(res.status).toBe(200);
      expect(res.body.user_info.auth).toBe(1);
      expect(res.body.user_info.username).toBe('bob');
      expect(res.body.user_info.password).toBe(''); // never echoed
      expect(res.body.user_info.max_connections).toBe('2');
      expect(res.body.server_info.timezone).toBe('Asia/Baghdad');
    });

    it('returns live categories and streams', async () => {
      db.iPTVAccount.findFirst.mockResolvedValue(accountRow(tenantA, 'bob', hashA));
      db.iPTVConnection.count.mockResolvedValue(0);
      db.iPTVConnection.deleteMany.mockResolvedValue({ count: 0 });
      db.iPTVConnection.create.mockResolvedValue({ id: 'conn-1' });
      db.providerGroup.findMany.mockResolvedValue([{ id: "grp-1", name: "News", tenantId: tenantA }]);
      db.externalChannel.findMany.mockResolvedValue([
        { id: 'ch-1', name: 'CNN', groupId: 'grp-1', createdAt: new Date('2026-01-01'), sources: [] },
      ]);
      const cats = await request(app.getHttpServer()).get('/player_api.php?username=bob&password=secret-pass&action=get_live_categories');
      expect(cats.status).toBe(200);
      expect(cats.body[0]).toEqual({ category_id: 'grp-1', category_name: 'News', parent_id: 0 });

      const streams = await request(app.getHttpServer()).get('/player_api.php?username=bob&password=secret-pass&action=get_live_streams');
      expect(streams.status).toBe(200);
      expect(streams.body[0].stream_id).toBe('ch-1');
      expect(streams.body[0].stream_type).toBe('live');
      expect(streams.body[0].name).toBe('CNN');
    });

    it('enforces the connection limit', async () => {
      db.iPTVAccount.findFirst.mockResolvedValue(accountRow(tenantA, 'bob', hashA, 1));
      db.iPTVConnection.count.mockResolvedValue(1); // already at limit
      db.iPTVConnection.deleteMany.mockResolvedValue({ count: 0 });
      const res = await request(app.getHttpServer()).get('/player_api.php?username=bob&password=secret-pass&action=get_live_streams');
      expect(res.status).toBe(200);
      expect(res.body.user_info.connection_error).toBe('max_connections_reached');
    });

    it('isolates tenants: account A cannot see tenant B channels', async () => {
      db.iPTVAccount.findFirst.mockResolvedValue(accountRow(tenantA, 'bob', hashA));
      db.iPTVConnection.count.mockResolvedValue(0);
      db.iPTVConnection.deleteMany.mockResolvedValue({ count: 0 });
      db.iPTVConnection.create.mockResolvedValue({ id: 'c' });
      db.externalChannel.findMany.mockImplementation(async ({ where }) =>
        where.tenantId === tenantA ? [{ id: 'ch-A', name: 'A', groupId: null, createdAt: new Date(), sources: [] }] : []);
      const res = await request(app.getHttpServer()).get('/player_api.php?username=bob&password=secret-pass&action=get_live_streams');
      expect(res.body[0].stream_id).toBe('ch-A');
      expect(db.externalChannel.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ tenantId: tenantA }) }));
    });
  });

  describe('get.php', () => {
    it('issues a 302 to a signed /iptv/stream token for a valid live stream', async () => {
      db.iPTVAccount.findFirst.mockResolvedValue(accountRow(tenantA, 'bob', hashA));
      db.externalChannel.findFirst.mockResolvedValue({ id: "ch-1", tenantId: tenantA });
      const res = await request(app.getHttpServer()).get('/get.php?username=bob&password=secret-pass&type=live&id=ch-1&output=hls');
      expect(res.status).toBe(302);
      expect(res.headers.location).toMatch(/^\/iptv\/stream\/[^\s]+\.(m3u8|ts)$/);
    });

    it('returns 404 for an unknown stream', async () => {
      db.iPTVAccount.findFirst.mockResolvedValue(accountRow(tenantA, 'bob', hashA));
      db.externalChannel.findFirst.mockResolvedValue(null);
      const res = await request(app.getHttpServer()).get('/get.php?username=bob&password=secret-pass&type=live&id=nope');
      expect(res.status).toBe(404);
    });

    it('rejects without credentials', async () => {
      const res = await request(app.getHttpServer()).get('/get.php?type=live&id=ch-1');
      expect(res.status).toBe(401);
    });
  });

  describe('xmltv.php', () => {
    it('serves an XMLTV document for a valid account', async () => {
      db.iPTVAccount.findFirst.mockResolvedValue(accountRow(tenantA, 'bob', hashA));
      db.ePGChannel.findMany.mockResolvedValue([
        { xmltvId: 'ch-1', displayName: 'CNN', lang: 'ar', icon: null,
          programs: [{ id: 'p1', start: new Date('2026-12-11T07:00:00Z'), stop: new Date('2026-12-11T07:30:00Z'), title: 'News', desc: 'desc', category: 'News', subTitle: null, language: null, icon: null }] },
      ]);
      const res = await request(app.getHttpServer()).get('/xmltv.php?username=bob&password=secret-pass');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/xml/);
      expect(res.text).toContain('<tv');
      expect(res.text).toContain('channel id="ch-1"');
      expect(res.text).toContain('programme');
    });

    it('rejects without credentials', async () => {
      const res = await request(app.getHttpServer()).get('/xmltv.php');
      expect(res.status).toBe(401);
    });
  });

  describe('/iptv/stream/:token (secure proxy auth)', () => {
    it('rejects an invalid token with 403', async () => {
      const res = await request(app.getHttpServer()).get('/iptv/stream/garbage.m3u8');
      expect(res.status).toBe(403);
    });

    it('rejects a valid token whose account is now inactive (rights revoked mid-session)', async () => {
      // Mint a real token via get.php, then make the account inactive.
      db.iPTVAccount.findFirst.mockResolvedValueOnce(accountRow(tenantA, 'bob', hashA));
      db.externalChannel.findFirst.mockResolvedValueOnce({ id: "ch-1", tenantId: tenantA });
      const redir = await request(app.getHttpServer()).get('/get.php?username=bob&password=secret-pass&type=live&id=ch-1');
      const location = redir.headers.location as string;
      const tokenPath = location.replace('/iptv/stream/', '');

      // Now the account is disabled when the proxy re-checks by id.
      db.iPTVAccount.findUnique.mockResolvedValue({ ...accountRow(tenantA, 'bob', hashA), status: 'disabled' });
      const res = await request(app.getHttpServer()).get('/iptv/stream/' + tokenPath);
      expect(res.status).toBe(403); // ACCOUNT_INACTIVE — fail closed
    });
  });
});
