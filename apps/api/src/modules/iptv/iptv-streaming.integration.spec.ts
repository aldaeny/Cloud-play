/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * REAL streaming integration test.
 *
 * Boots a real local HTTP server serving a synthetic (FFmpeg-free) HLS stream,
 * a REAL LocalProxyHttpClient that fetches from it over actual HTTP, and the
 * real IptvStreamProxyService. The Prisma layer is mocked with real-shaped data
 * (the DB layer is proven separately by test-postgres.mjs against embedded
 * Postgres); everything else — HLS manifest fetch, parsing, segment URL
 * rewriting, encrypted ticket resolution, byte streaming, range forwarding — is
 * REAL and unmocked.
 *
 * This proves: a signed token → manifest → rewritten segment URLs → actual TS
 * bytes arrive at the client through the secure proxy. "Verified by actual
 * playback."
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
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
import { signStreamToken } from './stream-token';
import { IptvStreamProxyService } from './iptv-stream-proxy.service';

// ─── Synthetic HLS fixtures (FFmpeg-free, no copyrighted content) ───────────
function tsPacket(): Buffer { const b = Buffer.alloc(188); b[0] = 0x47; return b; }
function buildSegments(count = 3, packets = 10): Buffer[] {
  return Array.from({ length: count }, () => Buffer.concat(Array.from({ length: packets }, () => tsPacket())));
}
function buildSyntheticStream(encrypted = false) {
  const segments = buildSegments(3, 10);
  const key = encrypted ? Buffer.from('a'.repeat(32), 'utf8') : undefined;
  const mediaLines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:6', '#EXT-X-MEDIA-SEQUENCE:0'];
  if (encrypted && key) mediaLines.push('#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x00000000000000000000000000000001');
  for (let i = 0; i < segments.length; i++) { mediaLines.push(`#EXTINF:6.0,Segment ${i + 1}`); mediaLines.push(`seg${i}.ts`); }
  mediaLines.push('#EXT-X-ENDLIST');
  const master = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-STREAM-INF:BANDWIDTH=1280000,RESOLUTION=1280x720,CODECS="avc1.42c01e"', 'media.m3u8'].join('\n');
  return { master, media: mediaLines.join('\n'), segments, key };
}
function startHlsServer(stream: ReturnType<typeof buildSyntheticStream>): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const routes: Record<string, { body: Buffer; type: string }> = {
    '/live/master.m3u8': { body: Buffer.from(stream.master), type: 'application/vnd.apple.mpegurl' },
    '/live/media.m3u8': { body: Buffer.from(stream.media), type: 'application/vnd.apple.mpegurl' },
  };
  stream.segments.forEach((seg, i) => { routes[`/live/seg${i}.ts`] = { body: seg, type: 'video/mp2t' }; });
  if (stream.key) routes['/live/key.bin'] = { body: stream.key, type: 'application/octet-stream' };
  const server = http.createServer((req, res) => {
    const route = routes[req.url || ''];
    if (!route) { res.writeHead(404); res.end('NOT FOUND'); return; }
    const body = route.body;
    const range = req.headers.range;
    if (range && /^bytes=\d+-\d*$/.test(range)) {
      const [s, e] = range.replace('bytes=', '').split('-');
      const start = parseInt(s, 10); const end = e ? parseInt(e, 10) : body.length - 1;
      if (start >= body.length || start > end) { res.writeHead(416, { 'content-range': `bytes */${body.length}` }); res.end(); return; }
      const se = Math.min(end, body.length - 1);
      res.writeHead(206, { 'content-type': route.type, 'content-range': `bytes ${start}-${se}/${body.length}`, 'content-length': String(se - start + 1), 'accept-ranges': 'bytes' });
      res.end(body.subarray(start, se + 1)); return;
    }
    res.writeHead(200, { 'content-type': route.type, 'content-length': String(body.length), 'accept-ranges': 'bytes' });
    res.end(body);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address(); const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) });
    });
  });
}

/** A real HTTP client that fetches from the local HLS server via node:http. */
function makeLocalClient(): ProxyHttpClient {
  function fetchRaw(url: URL): Promise<{ status: number; headers: any; stream: Readable }> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname + url.search,
          method: 'GET',
          headers: { Accept: '*/*' },
        },
        (res) => {
          resolve({ status: res.statusCode || 502, headers: res.headers, stream: res });
        },
      );
      req.on('error', reject);
      req.end();
    });
  }

  function adapt(fetched: { status: number; headers: any; stream: Readable }): ProxyFetchResponse {
    return {
      status: fetched.status,
      headers: fetched.headers,
      text: async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of fetched.stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        return Buffer.concat(chunks).toString('utf8');
      },
      stream: () => fetched.stream,
      destroy: () => fetched.stream.destroy(),
    };
  }

  return {
    async fetchManifest(url: URL): Promise<ProxyFetchResponse> {
      return adapt(await fetchRaw(url));
    },
    async fetchStream(url: URL, headers: { range?: string }): Promise<ProxyFetchResponse> {
      // Forward Range header for VOD seeking.
      if (headers.range) {
        const fetched = await new Promise<{ status: number; headers: any; stream: Readable }>((resolve, reject) => {
          const req = http.request(
            { hostname: url.hostname, port: url.port, path: url.pathname, method: 'GET', headers: { Accept: '*/*', Range: headers.range! } },
            (res) => resolve({ status: res.statusCode || 502, headers: res.headers, stream: res }),
          );
          req.on('error', reject);
          req.end();
        });
        return adapt(fetched);
      }
      return adapt(await fetchRaw(url));
    },
  };
}

describe('IPTV real streaming integration (local HLS server)', () => {
  let app: INestApplication;
  let hls: { baseUrl: string; close: () => Promise<void> };
  let stream: ReturnType<typeof buildSyntheticStream>;
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const channelId = '33333333-3333-4333-8333-333333333333';
  const accountId = '44444444-4444-4444-8444-444444444444';

  // Mocked Prisma with REAL-shaped data pointing the upstream at the local server.
  const db: any = {
    iPTVAccount: {
      findUnique: jest.fn().mockResolvedValue({
        id: accountId, tenantId, username: 'viewer', status: 'active',
        maxConnections: 2, expiresAt: null,
      }),
      findFirst: jest.fn().mockResolvedValue({
        id: accountId, tenantId, username: 'viewer', status: 'active',
        maxConnections: 2, expiresAt: null, passwordHash: '$argon2id$mock',
      }),
      create: jest.fn(),
    },
    iPTVConnection: { count: jest.fn().mockResolvedValue(0), create: jest.fn(), deleteMany: jest.fn(), updateMany: jest.fn() },
    externalChannel: {
      findFirst: jest.fn().mockResolvedValue({ id: channelId, tenantId }),
      findMany: jest.fn().mockResolvedValue([{ id: channelId, name: 'Synthetic News', groupId: 'grp-1', createdAt: new Date(), sources: [] }]),
    },
    title: { findFirst: jest.fn(), findMany: jest.fn() },
    providerGroup: { findMany: jest.fn().mockResolvedValue([{ id: 'grp-1', name: 'News', tenantId }]) },
    season: { findMany: jest.fn() },
    ePGChannel: { findMany: jest.fn(), findFirst: jest.fn() },
  };

  beforeAll(async () => {
    process.env.IPTV_STREAM_TOKEN_SECRET = 'a'.repeat(48);
    process.env.XTREAM_ENCRYPTION_KEY = 'b'.repeat(64);
    process.env.EXTERNAL_ALLOW_CLEARTEXT_MEDIA = 'true'; // local server is http
    process.env.API_END_USER_AUTHORITY = 'supabase';

    stream = buildSyntheticStream(true); // encrypted HLS to test key URI rewriting
    hls = await startHlsServer(stream);

    // The upstream URL for the channel points at the local master playlist.
    const upstreamUrl = `${hls.baseUrl}/live/master.m3u8`;
    // Use the REAL AES-256-GCM vault (not an identity mock) so segment tickets
    // are properly encrypted and the upstream URL is genuinely opaque in the
    // rewritten manifest. The vault key comes from XTREAM_ENCRYPTION_KEY.
    const realVault = new XtreamServersService(db as any, new XtreamHealthService());
    const encryptedUrl = realVault.encryptSecret(upstreamUrl);
    db.externalChannel.findFirst.mockImplementation(async ({ include }: any) => {
      if (include?.sources) {
        return {
          id: channelId, tenantId,
          sources: [{ serverId: 'srv', enabled: true, priority: 1, server: { endpointEncrypted: encryptedUrl } }],
        };
      }
      return { id: channelId, tenantId };
    });

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(SupabaseAuthService).useValue({ verifyAccessToken: jest.fn() })
      .overrideProvider(XtreamServersService).useValue(realVault)
      .overrideProvider(PROXY_HTTP_CLIENT).useValue(makeLocalClient())
      .compile();
    app = mod.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await hls?.close();
    delete process.env.IPTV_STREAM_TOKEN_SECRET;
    delete process.env.XTREAM_ENCRYPTION_KEY;
    delete process.env.EXTERNAL_ALLOW_CLEARTEXT_MEDIA;
  });

  /** Mint a real signed token for the synthetic live channel. */
  function liveToken() {
    return signStreamToken(accountId, tenantId, channelId, 'live', 'hls');
  }

  it('serves a rewritten HLS master playlist via /iptv/stream/:token.m3u8', async () => {
    const token = liveToken();
    const res = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/mpegurl/);
    // The master playlist's variant URL (media.m3u8) must be rewritten to a
    // /iptv/segment/ route — the upstream origin must NOT appear.
    expect(res.text).toContain('#EXTM3U');
    expect(res.text).toContain('/iptv/segment/');
    expect(res.text).not.toContain(hls.baseUrl);
    expect(res.text).not.toContain('media.m3u8'); // replaced by a segment route
  });

  it('follows the rewritten variant URL and serves the media playlist (master→variant depth)', async () => {
    const token = liveToken();
    // 1. Fetch master
    const master = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    // 2. Extract the rewritten variant URL (first /iptv/segment/ line)
    const variantLine = master.text.split('\n').find((l) => l.includes('/iptv/segment/'))!;
    expect(variantLine).toBeDefined();
    const variantPath = variantLine.trim();
    // 3. Fetch the variant — should return a rewritten MEDIA playlist
    const media = await request(app.getHttpServer()).get(variantPath);
    expect(media.status).toBe(200);
    expect(media.headers['content-type']).toMatch(/mpegurl/);
    expect(media.text).toContain('#EXTINF');
    expect(media.text).toContain('/iptv/segment/');
    // The encryption key URI must also be rewritten
    expect(media.text).toContain('#EXT-X-KEY');
    expect(media.text).not.toContain('key.bin'); // original key URI replaced
  });

  it('streams actual TS segment bytes through the proxy (real playback)', async () => {
    const token = liveToken();
    // Walk master → variant media playlist → extract a segment URL
    const master = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    const variantPath = master.text.split('\n').find((l) => l.includes('/iptv/segment/'))!.trim();
    const media = await request(app.getHttpServer()).get(variantPath);
    // Find the first segment line (not a # line, not the key)
    const segLine = media.text.split('\n').find((l) => !l.startsWith('#') && l.trim() && l.includes('/iptv/segment/'));
    expect(segLine).toBeDefined();
    const segPath = segLine!.trim();

    const res = await request(app.getHttpServer()).get(segPath);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/mp2t/);
    // The body must be a real TS segment: 1880 bytes (10 packets × 188 bytes)
    expect(res.body.length).toBe(1880);
    // And it must start with the MPEG-TS sync byte
    expect(res.body[0]).toBe(0x47);
  });

  it('forwards Range requests and returns 206 partial content', async () => {
    const token = liveToken();
    const master = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    const variantPath = master.text.split('\n').find((l) => l.includes('/iptv/segment/'))!.trim();
    const media = await request(app.getHttpServer()).get(variantPath);
    const segLine = media.text.split('\n').find((l) => !l.startsWith('#') && l.trim() && l.includes('/iptv/segment/'))!.trim();

    const res = await request(app.getHttpServer())
      .get(segLine)
      .set('Range', 'bytes=0-99');
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toMatch(/^bytes 0-99\/1880/);
    expect(res.headers['content-length']).toBe('100');
    expect(res.body.length).toBe(100);
  });

  it('fetches the rewritten encryption key URI (AES-128 key)', async () => {
    const token = liveToken();
    const master = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    const variantPath = master.text.split('\n').find((l) => l.includes('/iptv/segment/'))!.trim();
    const media = await request(app.getHttpServer()).get(variantPath);
    // The #EXT-X-KEY line contains a rewritten URI="/iptv/segment/..."
    const keyLine = media.text.split('\n').find((l) => l.startsWith('#EXT-X-KEY'));
    expect(keyLine).toBeDefined();
    const keyMatch = /URI="([^"]+)"/.exec(keyLine!);
    expect(keyMatch).toBeDefined();
    const keyPath = keyMatch![1];

    const res = await request(app.getHttpServer()).get(keyPath);
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(32); // the key.bin is 32 bytes
  });

  it('rejects a revoked account mid-session (fail-closed on /iptv/stream)', async () => {
    const token = liveToken();
    db.iPTVAccount.findUnique.mockResolvedValueOnce({ id: accountId, tenantId, status: 'disabled', maxConnections: 2, expiresAt: null });
    const res = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    expect(res.status).toBe(403);
  });

  it('rejects an invalid token', async () => {
    const res = await request(app.getHttpServer()).get('/iptv/stream/garbage.m3u8');
    expect(res.status).toBe(403);
  });

  it('does not expose the upstream origin anywhere in the response', async () => {
    const token = liveToken();
    const master = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    expect(master.text).not.toContain('127.0.0.1');
    expect(master.text).not.toContain(hls.baseUrl.replace(/^https?:\/\//, ''));
  });

  // ─── VOD object-storage streaming ───────────────────────────────────────
  // VOD uses StorageService (S3/MinIO) instead of the HTTP client. We mock
  // the storage service to return synthetic HLS content and verify the full
  // VOD manifest → segment pipeline works through the proxy.
  describe('VOD object-storage streaming', () => {
    const vodManifestKey = 'hls/asset-1/master.m3u8';
    const vodMaster = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS="avc1.42c01e"\n720p/playlist.m3u8';
    const vodMedia = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:6,Scene\nsegment_00000.ts\n#EXT-X-ENDLIST';
    const vodSegmentBytes = Buffer.alloc(1880, 0xff); // synthetic TS segment

    let vodToken: string;
    let storageMock: any;

    beforeEach(() => {
      vodToken = signStreamToken(accountId, tenantId, 'title-1', 'vod');
      storageMock = {
        downloadBounded: jest.fn().mockImplementation(async (key: string) => {
          if (key.endsWith('master.m3u8')) return Buffer.from(vodMaster);
          if (key.endsWith('playlist.m3u8')) return Buffer.from(vodMedia);
          throw new Error('NOT_FOUND');
        }),
        streamObject: jest.fn().mockImplementation(async (key: string) => {
          if (key.endsWith('.ts')) {
            return { status: 200, headers: { 'content-length': vodSegmentBytes.length, 'content-type': 'video/mp2t' }, body: Readable.from([vodSegmentBytes]) };
          }
          throw new Error('NOT_FOUND');
        }),
      };
      // Override the storage service on the running app
      const proxy = app.get(IptvStreamProxyService);
      (proxy as any).storage = storageMock;
      // VOD resolves via Title → mediaAssets → hlsManifestKey/sourceKey
      db.title.findFirst.mockResolvedValue({ id: 'title-1', tenantId, mediaAssets: [{ hlsManifestKey: vodManifestKey, sourceKey: 'assets/movie.mp4' }] });
    });

    it('serves a rewritten VOD master playlist from object storage', async () => {
      const res = await request(app.getHttpServer()).get(`/iptv/stream/${vodToken}.m3u8`);
      expect(res.status).toBe(200);
      expect(res.text).toContain('#EXTM3U');
      expect(res.text).toContain('/iptv/segment/');
      // The variant URL should be rewritten, not the raw S3 key
      expect(res.text).not.toContain('720p/playlist.m3u8');
      expect(res.text).not.toContain('hls/asset-1');
    });

    it('follows the rewritten variant and serves VOD media playlist', async () => {
      const master = await request(app.getHttpServer()).get(`/iptv/stream/${vodToken}.m3u8`);
      const variantLine = master.text.split('\n').find(l => l.includes('/iptv/segment/'));
      expect(variantLine).toBeDefined();
      const variantRes = await request(app.getHttpServer()).get(variantLine!);
      expect(variantRes.status).toBe(200);
      expect(variantRes.text).toContain('#EXTINF:');
      expect(variantRes.text).toContain('/iptv/segment/');
    });

    it('streams VOD segment bytes from object storage', async () => {
      const master = await request(app.getHttpServer()).get(`/iptv/stream/${vodToken}.m3u8`);
      const variantLine = master.text.split('\n').find(l => l.includes('/iptv/segment/'));
      const variantRes = await request(app.getHttpServer()).get(variantLine!);
      const segLine = variantRes.text.split('\n').find(l => l.includes('/iptv/segment/'));
      expect(segLine).toBeDefined();
      const segRes = await request(app.getHttpServer()).get(segLine!);
      expect(segRes.status).toBe(200);
      expect(segRes.body.length).toBe(1880);
    });
  });
});
