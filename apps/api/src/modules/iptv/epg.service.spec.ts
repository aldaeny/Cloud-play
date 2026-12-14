/* eslint-disable @typescript-eslint/no-explicit-any */
import { EpgService } from './epg.service';
import { parseXmltv } from './xmltv-parser';

const XMLTV = `<?xml version="1.0"?>
<tv>
  <channel id="cnn">
    <display-name lang="ar">سي إن إن</display-name>
    <display-name lang="en">CNN</display-name>
  </channel>
  <programme start="20261211100000 +0300" stop="20261211103000 +0300" channel="cnn">
    <title lang="ar">الأخبار</title>
    <title lang="en">News</title>
    <desc lang="en">Top stories</desc>
  </programme>
  <programme start="20261211103000 +0300" stop="20261211110000 +0300" channel="cnn">
    <title lang="ar">الرياضة</title>
  </programme>
</tv>`;

describe('EpgService', () => {
  const prisma: any = {
    ePGChannel: { upsert: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    ePGProgram: { create: jest.fn(), deleteMany: jest.fn() },
    $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => fn(prisma)),
  };
  let svc: EpgService;

  beforeEach(() => {
    jest.clearAllMocks();
    svc = new EpgService(prisma);
    prisma.ePGChannel.upsert.mockImplementation(async ({ create }) => ({ id: 'epgch-1', ...create }));
    prisma.ePGProgram.create.mockImplementation(async ({ data }) => ({ ...data }));
    prisma.ePGProgram.deleteMany.mockResolvedValue({ count: 0 });
  });

  it('imports an XMLTV document into EPGChannel/EPGProgram', async () => {
    const res = await svc.importXmltv('t-1', XMLTV);
    expect(res.channels).toBe(1);
    expect(res.programmes).toBe(2);
    expect(prisma.ePGChannel.upsert).toHaveBeenCalledTimes(1);
    // Arabic display name preferred (matches the lang="ar" entry in the fixture)
    expect(prisma.ePGChannel.upsert.mock.calls[0][0].create.displayName).toBe('سي إن إن');
    expect(prisma.ePGProgram.create).toHaveBeenCalledTimes(2);
  });

  it('now/next returns the current and upcoming programme', async () => {
    const now = new Date('2026-12-11T07:15:00.000Z'); // 10:15 +0300
    prisma.ePGChannel.findFirst.mockResolvedValue({
      xmltvId: 'cnn',
      programs: [
        { id: 'p1', start: new Date('2026-12-11T07:00:00Z'), stop: new Date('2026-12-11T07:30:00Z'), title: 'News', desc: null },
        { id: 'p2', start: new Date('2026-12-11T07:30:00Z'), stop: new Date('2026-12-11T08:00:00Z'), title: 'Sports', desc: null },
      ],
    });
    const res = await svc.nowNext('t-1', 'cnn', now);
    expect(res.current?.title).toBe('News');
    expect(res.next?.title).toBe('Sports');
  });

  it('detects EPG gaps', async () => {
    prisma.ePGChannel.findMany.mockResolvedValue([
      { xmltvId: 'cnn', programs: [{ start: new Date('2026-12-11T07:00:00Z'), stop: new Date('2026-12-11T07:30:00Z') }] },
      // bbc has no programs → missing
    ]);
    const gaps = await svc.detectGaps('t-1', ['cnn', 'bbc'], new Date('2026-12-11T07:00:00Z'), new Date('2026-12-11T08:00:00Z'));
    expect(gaps.missingChannels).toEqual(['bbc']);
    expect(gaps.invalidProgrammes).toBe(0);
  });

  it('importDocument works with an already-parsed doc', async () => {
    const doc = await parseXmltv(XMLTV);
    const res = await svc.importDocument('t-1', doc);
    expect(res.channels).toBe(1);
    expect(res.programmes).toBe(2);
  });
});
