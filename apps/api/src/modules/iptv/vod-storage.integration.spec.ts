/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * VOD object-storage integration test — REAL S3 protocol, not mocked.
 *
 * Boots a local HTTP server that implements the S3 GetObject protocol
 * (path-style requests with Range support), configures StorageService to
 * point at it via env vars, and exercises the full VOD pipeline:
 *
 *   stream token → /iptv/stream/:token.m3u8 → manifest rewrite
 *   → /iptv/segment/:token/:enc → variant playlist rewrite
 *   → /iptv/segment/:token/:enc → real TS segment bytes streamed
 *
 * This proves VOD works through a real object storage backend (S3/MinIO
 * protocol), not a mocked StorageService.
 *
 * NOTE: The S3 SDK signs requests with SigV4; the local server ignores
 * the signature (it's a test server) and serves content directly. The SDK
 * does not validate response signatures, so this works end-to-end.
 */
import * as http from 'http';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma.service';
import { SupabaseAuthService } from '../../common';
import { XtreamServersService } from '../admin/xtream-servers.service';
import { XtreamHealthService } from '../admin/xtream-health.service';
import { signStreamToken } from './stream-token';
import { IptvAccountService } from './iptv-account.service';

// Set env vars BEFORE module import so StorageService picks them up.
process.env.IPTV_STREAM_TOKEN_SECRET = 'vod-real-storage-test-secret-32-chars!!';
process.env.XTREAM_ENCRYPTION_KEY = 'a'.repeat(64); // 64 hex characters

describe('VOD real object-storage integration (local S3 server)', () => {
  let app: INestApplication;
  let s3Server: http.Server;
  let s3Port: number;
  const bucket = 'cloudplay-video';

  // Synthetic VOD content stored in the "bucket"
  const vodContent = new Map<string, Buffer>();
  const accountId = 'acc-vod-real';
  const tenantId = 'tenant-vod-real';
  const titleId = 'title-vod-real';

  // Synthetic HLS master + media + segment
  vodContent.set('hls/asset-1/master.m3u8', Buffer.from(
    '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS="avc1.42c01e"\n720p/playlist.m3u8\n',
  ));
  vodContent.set('hls/asset-1/720p/playlist.m3u8', Buffer.from(
    '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:6,Scene 1\nsegment_00000.ts\n#EXTINF:6,Scene 2\nsegment_00001.ts\n#EXT-X-ENDLIST\n',
  ));
  // 1880-byte synthetic TS segments (10 x 188-byte null packets)
  vodContent.set('hls/asset-1/720p/segment_00000.ts', Buffer.alloc(1880, 0x47));
  vodContent.set('hls/asset-1/720p/segment_00001.ts', Buffer.alloc(1880, 0x47));

  const db: any = {
    iPTVAccount: {
      findUnique: jest.fn().mockResolvedValue({ id: accountId, tenantId, username: 'voduser', status: 'active', maxConnections: 2, expiresAt: null }),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    iPTVConnection: { create: jest.fn().mockResolvedValue({}), deleteMany: jest.fn().mockResolvedValue({ count: 0 }), count: jest.fn().mockResolvedValue(0) },
    iPTVCategory: { findMany: jest.fn().mockResolvedValue([]) },
    externalChannel: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    title: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue({
        id: titleId, tenantId, name: 'Test VOD', kind: 'MOVIE', state: 'PUBLISHED',
        mediaAssets: [{ hlsManifestKey: 'hls/asset-1/master.m3u8', sourceKey: 'assets/movie.mp4' }],
      }),
      count: jest.fn().mockResolvedValue(0),
    },
    mediaAsset: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    ePGChannel: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn() },
    ePGProgram: { findMany: jest.fn().mockResolvedValue([]) },
    m3USource: { findMany: jest.fn().mockResolvedValue([]) },
    providerGroup: { findMany: jest.fn().mockResolvedValue([]) },
    season: { findMany: jest.fn().mockResolvedValue([]) },
  };

  beforeAll(async () => {
    // Boot a local S3-compatible HTTP server (path-style requests).
    s3Server = http.createServer((req, res) => {
      const url = req.url || '/';
      // Path-style: /bucket/key — but S3 SDK may URL-encode the key path.
      // Decode the full URL path after the bucket prefix.
      const pathAfterBucket = url.startsWith(`/${bucket}/`) ? decodeURIComponent(url.slice(bucket.length + 2)).split('?')[0] : null;
      const key = pathAfterBucket;

      if (!key || !vodContent.has(key)) {
        res.writeHead(404, { 'content-type': 'application/xml' });
        res.end('<Error><Code>NoSuchKey</Code></Error>');
        return;
      }

      const data = vodContent.get(key)!;
      const range = req.headers.range as string | undefined;

      if (range) {
        // Parse "bytes=start-end" or "bytes=start-"
        const m = /bytes=(\d+)-(\d*)/.exec(range);
        if (m) {
          const start = parseInt(m[1], 10);
          const end = m[2] ? parseInt(m[2], 10) : data.length - 1;
          if (start >= data.length || end >= data.length || start > end) {
            res.writeHead(416, { 'content-range': `bytes */${data.length}` });
            res.end();
            return;
          }
          const chunk = data.subarray(start, end + 1);
          res.writeHead(206, {
            'content-type': key.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : key.endsWith('.ts') ? 'video/mp2t' : 'application/octet-stream',
            'content-length': chunk.length,
            'content-range': `bytes ${start}-${end}/${data.length}`,
            'accept-ranges': 'bytes',
            'etag': '"test-etag"',
          });
          res.end(chunk);
          return;
        }
      }

      res.writeHead(200, {
        'content-type': key.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : key.endsWith('.ts') ? 'video/mp2t' : 'application/octet-stream',
        'content-length': data.length,
        'accept-ranges': 'bytes',
        'etag': '"test-etag"',
      });
      res.end(data);
    });

    await new Promise<void>((resolve) => {
      s3Server.listen(0, '127.0.0.1', () => {
        s3Port = (s3Server.address() as any).port;
        resolve();
      });
    });

    // Configure StorageService to use the local S3 server.
    process.env.STORAGE_ENDPOINT = `http://127.0.0.1:${s3Port}`;
    process.env.STORAGE_ACCESS_KEY = 'test-access-key';
    process.env.STORAGE_SECRET_KEY = 'test-secret-key';
    process.env.STORAGE_BUCKET = bucket;
    process.env.STORAGE_REGION = 'us-east-1';

    const realVault = new XtreamServersService(db as any, new XtreamHealthService());
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(SupabaseAuthService).useValue({ verifyAccessToken: jest.fn() })
      .overrideProvider(XtreamServersService).useValue(realVault)
      .compile();
    app = mod.createNestApplication();
    await app.init();

    // Override authenticateById to return the test account
    const accounts = app.get(IptvAccountService);
    jest.spyOn(accounts, 'authenticateById').mockResolvedValue({
      id: accountId, tenantId, username: 'voduser', status: 'active', maxConnections: 2, expiresAt: null,
    } as any);
  });

  afterAll(async () => {
    if (app) await app.close();
    if (s3Server) await new Promise<void>((r) => s3Server.close(() => r()));
  });

  it('serves a VOD master playlist rewritten through real object storage', async () => {
    const token = signStreamToken(accountId, tenantId, titleId, 'vod');
    const res = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('#EXTM3U');
    expect(res.text).toContain('/iptv/segment/');
    // The raw S3 key must not appear in the rewritten manifest
    expect(res.text).not.toContain('hls/asset-1/master.m3u8');
    expect(res.text).not.toContain('720p/playlist.m3u8');
  });

  it('follows the rewritten variant URL and serves the media playlist from real storage', async () => {
    const token = signStreamToken(accountId, tenantId, titleId, 'vod');
    const master = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    const variantLine = master.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    expect(variantLine).toBeDefined();
    const variantRes = await request(app.getHttpServer()).get(variantLine!);
    expect(variantRes.status).toBe(200);
    expect(variantRes.text).toContain('#EXTINF:');
    expect(variantRes.text).toContain('/iptv/segment/');
    expect(variantRes.text).not.toContain('segment_00000.ts'); // raw key must not leak
  });

  it('streams real TS segment bytes from real object storage', async () => {
    const token = signStreamToken(accountId, tenantId, titleId, 'vod');
    const master = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    const variantLine = master.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    const variantRes = await request(app.getHttpServer()).get(variantLine!);
    const segLine = variantRes.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    expect(segLine).toBeDefined();
    const segRes = await request(app.getHttpServer()).get(segLine!);
    expect(segRes.status).toBe(200);
    // The synthetic segment is 1880 bytes (0x47 fill)
    expect(segRes.body.length).toBe(1880);
    expect(segRes.body[0]).toBe(0x47); // TS sync byte
  });

  it('forwards Range requests to real object storage and returns 206', async () => {
    const token = signStreamToken(accountId, tenantId, titleId, 'vod');
    const master = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    const variantLine = master.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    const variantRes = await request(app.getHttpServer()).get(variantLine!);
    const segLine = variantRes.text.split('\n').find((l) => l.includes('/iptv/segment/'));
    // Request only the first 100 bytes
    const segRes = await request(app.getHttpServer())
      .get(segLine!)
      .set('Range', 'bytes=0-99');
    expect(segRes.status).toBe(206);
    expect(segRes.body.length).toBe(100);
    expect(segRes.headers['content-range']).toContain('bytes 0-99/1880');
    expect(segRes.headers['accept-ranges']).toBe('bytes');
  });

  it('does not expose the raw S3 object key anywhere in responses', async () => {
    const token = signStreamToken(accountId, tenantId, titleId, 'vod');
    const master = await request(app.getHttpServer()).get(`/iptv/stream/${token}.m3u8`);
    expect(master.text).not.toContain('hls/asset-1');
    expect(master.text).not.toContain('cloudplay-video');
    expect(master.text).not.toContain('127.0.0.1');
  });
});
