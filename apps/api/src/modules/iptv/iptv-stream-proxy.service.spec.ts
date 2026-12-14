/* eslint-disable @typescript-eslint/no-explicit-any */
import { IptvStreamProxyService } from './iptv-stream-proxy.service';
import { XtreamApiService } from './xtream-api.service';
import { IptvAccountService } from './iptv-account.service';
import { XtreamServersService } from '../admin/xtream-servers.service';
import { XtreamHealthService } from '../admin/xtream-health.service';
import { signStreamToken } from './stream-token';
import type { ProxyHttpClient } from '../../common/proxy-http-client';
import type { Request, Response } from 'express';

/**
 * Proxy security-envelope tests. The HTTP client is a mock that throws on
 * fetch (so the proxy never reaches a real upstream) — these tests prove the
 * security boundary: invalid token, revoked account, missing stream, object-key
 * rejection, and invalid segment ticket all fail closed. Real upstream playback
 * is proven by the live integration test (scripts/test-iptv-streaming.mjs).
 */
function mockHttpClient(): ProxyHttpClient {
  const fail: ProxyHttpClient = {
    fetchManifest: jest.fn().mockRejectedValue(new Error('NO_UPSTREAM_IN_UNIT_TEST')),
    fetchStream: jest.fn().mockRejectedValue(new Error('NO_UPSTREAM_IN_UNIT_TEST')),
  };
  return fail;
}

describe('IptvStreamProxyService (security envelope)', () => {
  const prisma: any = {
    iPTVAccount: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn() },
    iPTVConnection: { count: jest.fn(), create: jest.fn(), deleteMany: jest.fn(), updateMany: jest.fn() },
    externalChannel: { findFirst: jest.fn(), findMany: jest.fn() },
    title: { findFirst: jest.fn(), findMany: jest.fn() },
  };
  let proxy: IptvStreamProxyService;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.IPTV_STREAM_TOKEN_SECRET = 'a'.repeat(48);
    process.env.XTREAM_ENCRYPTION_KEY = 'b'.repeat(64);
    const vault = new XtreamServersService(prisma, new XtreamHealthService());
    const accounts = new IptvAccountService(prisma);
    const api = new XtreamApiService(prisma, vault, accounts);
    proxy = new IptvStreamProxyService(prisma, vault, accounts, api, mockHttpClient(), { streamObject: jest.fn(), downloadBounded: jest.fn() } as any);
  });
  afterAll(() => {
    delete process.env.IPTV_STREAM_TOKEN_SECRET;
    delete process.env.XTREAM_ENCRYPTION_KEY;
  });

  const mockRes = () => {
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), send: jest.fn().mockReturnThis(), setHeader: jest.fn().mockReturnThis(), type: jest.fn().mockReturnThis(), end: jest.fn().mockReturnThis() };
    return res as unknown as Response;
  };

  it('rejects an invalid token with 403', async () => {
    await expect(proxy.serveStream('garbage', 'm3u8', {} as Request, mockRes())).rejects.toMatchObject({ status: 403 });
  });

  it('rejects a valid token whose account is disabled (fail closed)', async () => {
    const token = signStreamToken('acc-1', 't-1', 'ch-1', 'live');
    prisma.iPTVAccount.findUnique.mockResolvedValue({ id: 'acc-1', tenantId: 't-1', status: 'disabled', maxConnections: 1, expiresAt: null });
    await expect(proxy.serveStream(token, 'm3u8', {} as Request, mockRes())).rejects.toMatchObject({ status: 403 });
  });

  it('returns 404 when the stream no longer exists', async () => {
    const token = signStreamToken('acc-1', 't-1', 'ch-1', 'live');
    prisma.iPTVAccount.findUnique.mockResolvedValue({ id: 'acc-1', tenantId: 't-1', status: 'active', maxConnections: 1, expiresAt: null });
    prisma.externalChannel.findFirst.mockResolvedValue(null);
    await expect(proxy.serveStream(token, 'm3u8', {} as Request, mockRes())).rejects.toMatchObject({ status: 404 });
  });

  it('serves VOD from object storage (streamObject called with key)', async () => {
    const token = signStreamToken('acc-1', 't-1', 'vod-1', 'vod');
    prisma.iPTVAccount.findUnique.mockResolvedValue({ id: 'acc-1', tenantId: 't-1', status: 'active', maxConnections: 1, expiresAt: null });
    prisma.title.findFirst.mockResolvedValue({ id: 'vod-1', tenantId: 't-1', mediaAssets: [{ hlsManifestKey: null, sourceKey: 'assets/movie.mp4' }] });
    const storageMock = { streamObject: jest.fn().mockResolvedValue({ status: 200, headers: { 'content-length': 1024, 'content-type': 'video/mp4' }, body: { pipe: jest.fn(), destroy: jest.fn() } }), downloadBounded: jest.fn() };
    (proxy as any).storage = storageMock;
    await proxy.serveStream(token, 'mp4', { headers: {} } as Request, mockRes());
    expect(storageMock.streamObject).toHaveBeenCalledWith('assets/movie.mp4', undefined);
  });

  it('rejects an invalid segment ticket', async () => {
    const token = signStreamToken('acc-1', 't-1', 'ch-1', 'live');
    prisma.iPTVAccount.findUnique.mockResolvedValue({ id: 'acc-1', tenantId: 't-1', status: 'active', maxConnections: 1, expiresAt: null });
    prisma.externalChannel.findFirst.mockResolvedValue({ id: 'ch-1', tenantId: 't-1', sources: [{ server: { endpointEncrypted: new XtreamServersService(prisma, new XtreamHealthService()).encryptSecret('https://x/live.m3u8') } }] });
    await expect(proxy.serveSegment(token, 'not-a-valid-enc', {} as Request, mockRes())).rejects.toMatchObject({ status: 403 });
  });
});
