/* eslint-disable @typescript-eslint/no-explicit-any */
import { IptvSourceManagerService } from './iptv-source-manager.service';
import { XtreamServersService } from '../admin/xtream-servers.service';
import { XtreamHealthService } from '../admin/xtream-health.service';
import { M3uSourceService } from './m3u-source.service';
import { EpgService } from './epg.service';

describe('IptvSourceManagerService', () => {
  const prisma: any = {
    xtreamServer: { findMany: jest.fn() },
    m3USource: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    mediaAsset: { count: jest.fn() },
    iPTVCategory: { upsert: jest.fn() },
    iPTVSyncJob: { create: jest.fn(), update: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => fn(prisma)),
  };
  let mgr: IptvSourceManagerService;
  let vault: XtreamServersService;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.XTREAM_ENCRYPTION_KEY = 'a'.repeat(64);
    vault = new XtreamServersService(prisma, new XtreamHealthService());
    const m3u = new M3uSourceService(prisma, vault);
    const epg = new EpgService(prisma);
    mgr = new IptvSourceManagerService(prisma, vault, m3u, epg);
  });
  afterAll(() => { delete process.env.XTREAM_ENCRYPTION_KEY; });

  it('returns a unified inventory across source types', async () => {
    prisma.xtreamServer.findMany.mockResolvedValue([{ id: 'x1', name: 'Xtream A', enabled: true, connectionStatus: 'ok', lastCheckedAt: null }]);
    prisma.m3USource.findMany.mockResolvedValue([{ id: 'm1', name: 'My M3U', enabled: true, channelCount: 42, lastSyncAt: new Date(), lastError: null }]);
    prisma.mediaAsset.count.mockResolvedValue(7);
    const inv = await mgr.inventory('t-1');
    expect(inv.map(i => i.type).sort()).toEqual(['local', 'm3u', 'xtream']);
    const m3u = inv.find(i => i.type === 'm3u')!;
    expect(m3u.channelCount).toBe(42);
    expect(m3u.health).toBe('healthy');
    const local = inv.find(i => i.type === 'local')!;
    expect(local.channelCount).toBe(7);
  });

  it('sync dispatches to the m3u importer and records a sync job', async () => {
    prisma.iPTVSyncJob.create.mockImplementation(async ({ data }) => ({ ...data, id: 'job-1' }));
    prisma.m3USource.findFirst.mockResolvedValue({ id: 'm1', tenantId: 't-1', name: 'P', urlEncrypted: null });
    prisma.m3USource.update.mockResolvedValue({});
    prisma.iPTVCategory.upsert.mockResolvedValue({});
    const res = await mgr.sync('t-1', 'm3u', 'm1', { content: '#EXTM3U\n#EXTINF:-1,Ch\nhttps://x/ch.m3u8' });
    expect(res.jobId).toBeDefined();
    expect(prisma.iPTVSyncJob.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ sourceType: 'm3u', status: 'running' }) }));
    expect(prisma.iPTVSyncJob.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'success' }) }));
  });

  it('records a failed sync job on error', async () => {
    prisma.iPTVSyncJob.create.mockImplementation(async ({ data }) => ({ ...data, id: 'job-2' }));
    prisma.m3USource.findFirst.mockResolvedValue(null); // not found → throws
    await expect(mgr.sync('t-1', 'm3u', 'missing')).rejects.toBeDefined();
    expect(prisma.iPTVSyncJob.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'failed' }) }));
  });

  it('health delegates to the m3u validator', async () => {
    prisma.m3USource.findFirst.mockResolvedValue({ id: 'm1', tenantId: 't-1', urlEncrypted: vault.encryptSecret('https://x/list.m3u') });
    const h = await mgr.health('t-1', 'm3u', 'm1');
    // No network in sandbox → validate() returns valid:false honestly.
    expect(h.healthy).toBe(false);
  });

  it('syncJobs queries tenant-scoped recent jobs', async () => {
    prisma.iPTVSyncJob.findMany.mockResolvedValue([{ id: 'job-1', tenantId: 't-1', status: 'success' }]);
    const jobs = await mgr.syncJobs('t-1');
    expect(jobs).toHaveLength(1);
    expect(prisma.iPTVSyncJob.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: 't-1' } }));
  });
});
