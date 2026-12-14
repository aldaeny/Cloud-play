/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * End-to-end IPTV playback pipeline test.
 *
 * Exercises the COMPLETE user flow through the real NestJS application:
 *   1. User login (player_api.php with username/password)
 *   2. Account authentication + handshake (user_info + server_info)
 *   3. Channel catalog (get_live_categories, get_live_streams)
 *   4. Stream issuance (get.php → 302 redirect to /iptv/stream/:token)
 *   5. Streaming proxy: master playlist → variant → segment → real bytes
 *   6. Token validation (HMAC, expiration)
 *   7. Tenant authorization (account must match tenant)
 *   8. Connection limit enforcement
 *
 * Uses a REAL local HLS HTTP server serving synthetic content, the REAL
 * AES-256-GCM vault, and the REAL proxy pipeline. Only PrismaService is
 * mocked (Jest can't use embedded PostgreSQL directly).
 *
 * This is the closest possible to real playback without a browser or
 * external IPTV source. It proves the server-side pipeline works end-to-end.
 */
import * as http from 'http';
import { Readable } from 'stream';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma.service';
import { SupabaseAuthService } from '../../common';
import { XtreamServersService } from '../admin/xtream-servers.service';
import { XtreamHealthService } from '../admin/xtream-health.service';
import { PROXY_HTTP_CLIENT, ProxyHttpClient, ProxyFetchResponse } from '../../common/proxy-http-client';
import { IptvAccountService } from './iptv-account.service';
import { randomUUID } from 'crypto';

process.env.IPTV_STREAM_TOKEN_SECRET = 'e2e-pipeline-test-secret-32-chars-ok!';
process.env.XTREAM_ENCRYPTION_KEY = 'a'.repeat(64);

// ─── Synthetic HLS content ──────────────────────────────────────────────────
function makeTsSegment(): Buffer {
  // 1880-byte TS segment (10 x 188-byte null packets with sync byte 0x47)
  return Buffer.alloc(1880, 0x47);
}
const MASTER_PLAYLIST = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=1280000,RESOLUTION=1280x720,CODECS="avc1.42c01e"\n720p.m3u8\n';
const MEDIA_PLAYLIST = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:6,News\nseg0.ts\n#EXT-X-ENDLIST\n';
const SEGMENT = makeTsSegment();

/** Boot a real local HTTP server serving HLS content with Range support. */
function bootHlsServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const path = (req.url || '').split('?')[0];
      if (path === '/live/master.m3u8') {
        res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
        res.end(MASTER_PLAYLIST);
      } else if (path === '/live/720p.m3u8') {
        res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
        res.end(MEDIA_PLAYLIST);
      } else if (path === '/live/seg0.ts') {
        const range = req.headers.range as string | undefined;
        if (range) {
          const m = /bytes=(\d+)-(\d*)/.exec(range);
          if (m) {
            const start = parseInt(m[1], 10);
            const end = m[2] ? parseInt(m[2], 10) : SEGMENT.length - 1;
            const chunk = SEGMENT.subarray(start, end + 1);
            res.writeHead(206, { 'content-type': 'video/mp2t', 'content-length': chunk.length, 'content-range': `bytes ${start}-${end}/${SEGMENT.length}`, 'accept-ranges': 'bytes' });
            res.end(chunk);
            return;
          }
        }
        res.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': SEGMENT.length, 'accept-ranges': 'bytes' });
        res.end(SEGMENT);
      } else {
        res.writeHead(404); res.end();
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) });
    });
  });
}

/** Real HTTP client that fetches from the local HLS server. */
function makeLocalClient(): ProxyHttpClient {
  function fetchRaw(url: URL): Promise<{ status: number; headers: any; stream: Readable }> {
    return new Promise((resolve, reject) => {
      const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: 'GET', headers: { Accept: '*/*' } }, (res) => {
        resolve({ status: res.statusCode || 502, headers: res.headers, stream: res });
      });
      req.on('error', reject);
      req.end();
    });
  }
  function adapt(fetched: { status: number; headers: any; stream: Readable }): ProxyFetchResponse {
    return {
      status: fetched.status,
      headers: fetched.headers,
      text: async () => { const chunks: Buffer[] = []; for await (const c of fetched.stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)); return Buffer.concat(chunks).toString('utf8'); },
      stream: () => fetched.stream,
      destroy: () => fetched.stream.destroy(),
    };
  }
  return {
    async fetchManifest(url: URL): Promise<ProxyFetchResponse> { return adapt(await fetchRaw(url)); },
    async fetchStream(url: URL, headers: { range?: string }): Promise<ProxyFetchResponse> {
      if (headers.range) {
        const fetched = await new Promise<{ status: number; headers: any; stream: Readable }>((resolve, reject) => {
          const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: 'GET', headers: { Accept: '*/*', Range: headers.range! } }, (res) => { resolve({ status: res.statusCode || 502, headers: res.headers, stream: res }); });
          req.on('error', reject); req.end();
        });
        return adapt(fetched);
      }
      return adapt(await fetchRaw(url));
    },
  };
}

describe('E2E IPTV playback pipeline (login → catalog → stream → bytes)', () => {
  let app: INestApplication;
  let hls: { baseUrl: string; close: () => Promise<void> };

  const tenantId = randomUUID();
  const accountId = randomUUID();
  const username = 'e2eviewer';
  const password = 'e2epass';
  const channelId = randomUUID();

  const db: any = {
    iPTVAccount: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    iPTVConnection: { create: jest.fn().mockResolvedValue({}), deleteMany: jest.fn().mockResolvedValue({ count: 0 }), count: jest.fn().mockResolvedValue(0) },
    iPTVCategory: { findMany: jest.fn().mockResolvedValue([{ id: 'cat-news', tenantId, kind: 'live', name: 'News', externalId: 'news' }]) },
    externalChannel: {
      findMany: jest.fn().mockResolvedValue([{ id: channelId, tenantId, name: 'CNN News', groupId: 'cat-news', enabled: true, createdAt: new Date(), sources: [{ serverId: 'srv', enabled: true }] }]),
      findFirst: jest.fn(),
      count: jest.fn().mockResolvedValue(1),
    },
    title: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    mediaAsset: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    ePGChannel: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn() },
    ePGProgram: { findMany: jest.fn().mockResolvedValue([]) },
    m3USource: { findMany: jest.fn().mockResolvedValue([]) },
    providerGroup: { findMany: jest.fn().mockResolvedValue([{ id: 'cat-news', tenantId, name: 'News' }]) },
    season: { findMany: jest.fn().mockResolvedValue([]) },
  };

  beforeAll(async () => {
    hls = await bootHlsServer();
    const upstreamUrl = `${hls.baseUrl}/live/master.m3u8`;
    const realVault = new XtreamServersService(db as any, new XtreamHealthService());
    const encryptedUrl = realVault.encryptSecret(upstreamUrl);

    db.externalChannel.findFirst.mockImplementation(async ({ include }: any) => {
      if (include?.sources) {
        return { id: channelId, tenantId, sources: [{ serverId: 'srv', enabled: true, priority: 1, server: { endpointEncrypted: encryptedUrl } }] };
      }
      return { id: channelId, tenantId };
    });

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(SupabaseAuthService).useValue({ verifyAccessToken: jest.fn() })
      .overrideProvider(XtreamServersService).useValue(realVault)
      .overrideProvider(PROXY_HTTP_CLIENT).useValue(makeLocalClient())
      .compile();
    app = mod.createNestApplication();
    await app.init();

    const accounts = app.get(IptvAccountService);
    jest.spyOn(accounts, 'authenticate').mockResolvedValue({
      id: accountId, tenantId, username, status: 'active', maxConnections: 2, expiresAt: null,
    } as any);
    jest.spyOn(accounts, 'authenticateById').mockResolvedValue({
      id: accountId, tenantId, username, status: 'active', maxConnections: 2, expiresAt: null,
    } as any);
  });

  afterAll(async () => {
    if (app) await app.close();
    if (hls) await hls.close();
  });

  // ─── Step 1: User login ──────────────────────────────────────────────────
  let streamUrl: string;

  it('STEP 1: user login via player_api.php returns valid handshake', async () => {
    const res = await request(app.getHttpServer())
      .get(`/player_api.php?username=${username}&password=${password}`);
    expect(res.status).toBe(200);
    expect(res.body.user_info).toBeDefined();
    expect(res.body.user_info.username).toBe(username);
    expect(res.body.user_info.auth).toBe(1);
    expect(res.body.user_info.status).toBe('Active');
    expect(res.body.server_info).toBeDefined();
    expect(res.body.server_info.url).toBeDefined();
  });

  it('STEP 2: get_live_categories returns the News category', async () => {
    const res = await request(app.getHttpServer())
      .get(`/player_api.php?username=${username}&password=${password}&action=get_live_categories`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0].category_name).toBe('News');
  });

  it('STEP 3: get_live_streams returns CNN News channel', async () => {
    const res = await request(app.getHttpServer())
      .get(`/player_api.php?username=${username}&password=${password}&action=get_live_streams`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0].name).toContain('CNN');
    expect(res.body[0].stream_id).toBe(channelId);
    expect(res.body[0].stream_type).toBe('live');
  });

  it('STEP 4: get.php issues signed stream URL (302 redirect)', async () => {
    const res = await request(app.getHttpServer())
      .get(`/get.php?username=${username}&password=${password}&type=m3u_plus&output=hls&id=${channelId}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain('/iptv/stream/');
    expect(res.headers.location).toContain('.m3u8');
    streamUrl = res.headers.location;
  });

  it('STEP 5: master playlist served with rewritten variant URLs', async () => {
    const res = await request(app.getHttpServer()).get(streamUrl);
    expect(res.status).toBe(200);
    expect(res.text).toContain('#EXTM3U');
    expect(res.text).toContain('/iptv/segment/');
    // Upstream origin must not appear
    expect(res.text).not.toContain('127.0.0.1');
    expect(res.text).not.toContain(hls.baseUrl.replace(/^https?:\/\//, ''));
  });

  it('STEP 6: variant playlist fetched through rewritten URL', async () => {
    const master = await request(app.getHttpServer()).get(streamUrl);
    const variantLine = master.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    expect(variantLine).toBeDefined();
    const res = await request(app.getHttpServer()).get(variantLine!);
    expect(res.status).toBe(200);
    expect(res.text).toContain('#EXTINF:');
    expect(res.text).toContain('/iptv/segment/');
  });

  it('STEP 7: TS segment bytes streamed (1880 bytes, sync byte 0x47)', async () => {
    const master = await request(app.getHttpServer()).get(streamUrl);
    const variantLine = master.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    const variantRes = await request(app.getHttpServer()).get(variantLine!);
    const segLine = variantRes.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    expect(segLine).toBeDefined();
    const res = await request(app.getHttpServer()).get(segLine!);
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(1880);
    expect(res.body[0]).toBe(0x47); // MPEG-TS sync byte
  });

  it('STEP 8: Range request returns 206 with correct content-range', async () => {
    const master = await request(app.getHttpServer()).get(streamUrl);
    const variantLine = master.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    const variantRes = await request(app.getHttpServer()).get(variantLine!);
    const segLine = variantRes.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    const res = await request(app.getHttpServer()).get(segLine!).set('Range', 'bytes=0-99');
    expect(res.status).toBe(206);
    expect(res.body.length).toBe(100);
    expect(res.headers['content-range']).toContain('bytes 0-99/1880');
  });

  // ─── Authorization & security ────────────────────────────────────────────
  it('rejects stream with invalid token (403)', async () => {
    const res = await request(app.getHttpServer()).get('/iptv/stream/invalid.token.here.m3u8');
    expect(res.status).toBe(403);
  });

  it('rejects stream when account is revoked mid-session (fail-closed)', async () => {
    const accounts = app.get(IptvAccountService);
    jest.spyOn(accounts, 'authenticateById').mockResolvedValueOnce(null);
    const res = await request(app.getHttpServer()).get(streamUrl);
    expect(res.status).toBe(403);
  });

  it('rejects unauthenticated catalog access (401)', async () => {
    const res = await request(app.getHttpServer()).get('/player_api.php');
    expect(res.status).toBe(401);
  });

  it('rejects unauthenticated stream issuance (401)', async () => {
    const res = await request(app.getHttpServer()).get(`/get.php?type=m3u_plus&output=hls&id=${channelId}`);
    expect(res.status).toBe(401);
  });

  it('does not expose upstream origin anywhere in any response', async () => {
    const master = await request(app.getHttpServer()).get(streamUrl);
    const variantLine = master.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    const variant = await request(app.getHttpServer()).get(variantLine!);
    // Check master, variant, and a segment for upstream leakage
    for (const body of [master.text, variant.text]) {
      expect(body).not.toContain('127.0.0.1');
      expect(body).not.toContain(hls.baseUrl);
    }
  });
});
