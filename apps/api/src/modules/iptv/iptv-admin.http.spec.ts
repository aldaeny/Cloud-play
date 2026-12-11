/* eslint-disable @typescript-eslint/no-explicit-any */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma.service';
import { SupabaseAuthService } from '../../common';

// AdminJwtGuard verifies a real HS256 token with ADMIN_JWT_SECRET. These tests
// assert the admin IPTV routes are protected (401 without staff credentials),
// which is the security-critical property. Authorized business flows are covered
// by the source-manager / account / m3u / epg unit tests.
describe('IPTV admin endpoints (protected)', () => {
  let app: INestApplication;
  const db = {
    xtreamServer: { findMany: jest.fn() },
    m3USource: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    mediaAsset: { count: jest.fn() },
    iPTVAccount: { create: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
    iPTVConnection: { count: jest.fn(), create: jest.fn(), deleteMany: jest.fn(), updateMany: jest.fn() },
    iPTVCategory: { upsert: jest.fn() },
    iPTVSyncJob: { create: jest.fn(), update: jest.fn(), findMany: jest.fn() },
    ePGChannel: { findMany: jest.fn(), findFirst: jest.fn(), upsert: jest.fn() },
    ePGProgram: { create: jest.fn(), deleteMany: jest.fn() },
    $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => fn(db)),
  };
  const verifyAccessToken = jest.fn();

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(SupabaseAuthService).useValue({ verifyAccessToken })
      .compile();
    app = mod.createNestApplication({ logger: false });
    await app.init();
  });
  afterAll(async () => { await app?.close(); });

  beforeEach(() => jest.clearAllMocks());

  it('rejects every admin IPTV route without staff credentials (401)', async () => {
    const routes = ['/iptv/admin/sources', '/iptv/admin/m3u', '/iptv/admin/sync-jobs', '/iptv/admin/accounts', '/iptv/admin/epg/x/now-next'];
    for (const r of routes) {
      expect((await request(app.getHttpServer()).get(r)).status).toBe(401);
    }
    expect((await request(app.getHttpServer()).post('/iptv/admin/m3u').send({ name: 'x' })).status).toBe(401);
    expect((await request(app.getHttpServer()).post('/iptv/admin/sources/sync').send({ type: 'm3u', sourceId: 'x' })).status).toBe(401);
    expect(db.m3USource.findMany).not.toHaveBeenCalled();
  });
});
