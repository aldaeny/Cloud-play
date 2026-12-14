import {
  parseXmltvDate,
  formatXmltvDate,
  isNow,
  currentProgram,
  nextProgram,
  programmesInRange,
  detectEpgGaps,
} from './epg-time';

describe('XMLTV / EPG time utilities', () => {
  it('parses an XMLTV datetime with a positive offset into UTC', () => {
    // 2026-12-11 10:00:00 +0300 → 07:00:00 UTC
    const d = parseXmltvDate('20261211100000 +0300')!;
    expect(d.toISOString()).toBe('2026-12-11T07:00:00.000Z');
  });

  it('parses a negative offset', () => {
    // 2026-12-11 10:00:00 -0500 → 15:00:00 UTC
    const d = parseXmltvDate('20261211100000-0500')!;
    expect(d.toISOString()).toBe('2026-12-11T15:00:00.000Z');
  });

  it('parses without an offset (assumed UTC)', () => {
    expect(parseXmltvDate('20261211000000')!.toISOString()).toBe('2026-12-11T00:00:00.000Z');
  });

  it('returns null for malformed input', () => {
    expect(parseXmltvDate(undefined)).toBeNull();
    expect(parseXmltvDate('')).toBeNull();
    expect(parseXmltvDate('garbage')).toBeNull();
    expect(parseXmltvDate('20261311100000 +0300')).toBeNull(); // month 13 invalid
    expect(parseXmltvDate('20261232100000 +0300')).toBeNull(); // day 32 invalid
  });

  it('round-trips through formatXmltvDate (UTC)', () => {
    const d = new Date('2026-12-11T07:00:00.000Z');
    expect(formatXmltvDate(d)).toBe('20261211070000 +0000');
  });

  it('detects the current and next programme', () => {
    const now = new Date('2026-12-11T07:15:00.000Z');
    const progs = [
      { start: parseXmltvDate('20261211070000 +0000')!, stop: parseXmltvDate('20261211073000 +0000')!, title: 'A' },
      { start: parseXmltvDate('20261211073000 +0000')!, stop: parseXmltvDate('20261211080000 +0000')!, title: 'B' },
      { start: parseXmltvDate('20261211080000 +0000')!, stop: parseXmltvDate('20261211083000 +0000')!, title: 'C' },
    ];
    expect(isNow(now, progs[0].start, progs[0].stop)).toBe(true);
    expect(currentProgram(now, progs)?.title).toBe('A');
    expect(nextProgram(now, progs)?.title).toBe('B');
  });

  it('slices programmes in a range', () => {
    const from = new Date('2026-12-11T07:00:00.000Z');
    const to = new Date('2026-12-11T07:45:00.000Z');
    const progs = [
      { start: parseXmltvDate('20261211070000 +0000')!, stop: parseXmltvDate('20261211073000 +0000')!, title: 'A' },
      { start: parseXmltvDate('20261211073000 +0000')!, stop: parseXmltvDate('20261211080000 +0000')!, title: 'B' },
      { start: parseXmltvDate('20261211080000 +0000')!, stop: parseXmltvDate('20261211083000 +0000')!, title: 'C' },
    ];
    const inRange = programmesInRange(from, to, progs);
    expect(inRange.map(p => p.title)).toEqual(['A', 'B']);
  });

  it('detects EPG gaps and invalid programmes', () => {
    const from = new Date('2026-12-11T07:00:00.000Z');
    const to = new Date('2026-12-11T08:00:00.000Z');
    const map = new Map<string, { start: Date; stop: Date }[]>([
      // cnn has an in-window but invalid programme (stop == start)
      ['cnn', [{ start: new Date('2026-12-11T07:30:00.000Z'), stop: new Date('2026-12-11T07:30:00.000Z') }]],
      // 'bbc' has no entries → missing
    ]);
    const gaps = detectEpgGaps(['cnn', 'bbc'], map, from, to);
    expect(gaps.missingChannels).toEqual(['bbc']);
    expect(gaps.invalidProgrammes).toBe(1);
  });
});
