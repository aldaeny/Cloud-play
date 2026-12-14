import { parseM3U, serializeM3U, groupByCategory, inferKind, parseSeriesMarkers } from './m3u-parser';

describe('M3U parser', () => {
  const sample = `#EXTM3U
#EXTINF:-1 tvg-id="cnn" tvg-name="CNN" tvg-logo="https://x/cnn.png" group-title="News",CNN International
https://cdn.example/cnn.m3u8
#EXTINF:-1 group-title="Movies",The Matrix (1999)
https://cdn.example/matrix.mp4
#EXTINF:-1 group-title="Series",Show S01E05 Pilot
https://cdn.example/show-s1e5.mp4
#EXTGRP:Sports
#EXTINF:-1,Bein Sports 1
https://cdn.example/bein1.ts
#EXTINF:-1,Broken entry
not-a-url
#EXTINF:-1,data scheme
data:text/plain,hello`;

  it('parses valid entries and skips malformed/non-http URLs', () => {
    const entries = parseM3U(sample);
    expect(entries).toHaveLength(4);
    expect(entries[0].title).toBe('CNN International');
    expect(entries[0].tvgId).toBe('cnn');
    expect(entries[0].logo).toBe('https://x/cnn.png');
    expect(entries[0].group).toBe('News');
    expect(entries[0].url).toBe('https://cdn.example/cnn.m3u8');
    // broken + data scheme dropped
    expect(entries.find(e => e.title === 'Broken entry')).toBeUndefined();
  });

  it('infers content kind from group/title', () => {
    const entries = parseM3U(sample);
    expect(entries[0].kind).toBe('live');
    expect(entries[1].kind).toBe('movie');
    expect(entries[2].kind).toBe('series');
    expect(entries[2].series?.season).toBe(1);
    expect(entries[2].series?.episode).toBe(5);
  });

  it('respects #EXTGRP group override', () => {
    const entries = parseM3U(sample);
    const bein = entries.find(e => e.title === 'Bein Sports 1');
    expect(bein?.group).toBe('Sports');
  });

  it('produces stable ids from tvg-id or url hash', () => {
    const entries = parseM3U(sample);
    expect(entries[0].id).toBe('cnn');
    expect(entries[3].id).toMatch(/^m3u-[0-9a-f]+$/);
  });

  it('round-trips through serialize', () => {
    const entries = parseM3U(sample);
    const text = serializeM3U(entries);
    expect(text.startsWith('#EXTM3U')).toBe(true);
    const reparsed = parseM3U(text);
    expect(reparsed.map(e => e.url)).toEqual(entries.map(e => e.url));
  });

  it('groups entries by category', () => {
    const entries = parseM3U(sample);
    const groups = groupByCategory(entries);
    expect(groups.get('News')?.length).toBe(1);
    expect(groups.get('Movies')?.length).toBe(1);
    expect(groups.get('Sports')?.length).toBe(1);
  });

  it('handles CRLF and blank lines', () => {
    const crlf = '#EXTM3U\r\n\r\n#EXTINF:-1 tvg-id="a",A\r\nhttps://x/a.m3u8\r\n';
    const entries = parseM3U(crlf);
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe('A');
  });

  it('rejects non-string input', () => {
    expect(() => parseM3U(null as unknown as string)).toThrow('INVALID_M3U_INPUT');
  });

  it('honors the row limit', () => {
    const big = '#EXTM3U\n' + Array.from({ length: 10 }, (_, i) =>
      `#EXTINF:-1,C${i}\nhttps://x/c${i}.m3u8`).join('\n');
    expect(parseM3U(big, 3)).toHaveLength(3);
  });

  it('parseSeriesMarkers handles EP and Arabic forms', () => {
    expect(parseSeriesMarkers('Show S02E10')).toEqual({ season: 2, episode: 10 });
    expect(parseSeriesMarkers('Episode EP.7')).toEqual({ episode: 7 });
    expect(parseSeriesMarkers('حلقة 3')).toEqual({ episode: 3 });
    expect(parseSeriesMarkers('No markers')).toEqual({});
  });

  it('inferKind defaults to live', () => {
    expect(inferKind(undefined, 'Random Channel')).toBe('live');
    expect(inferKind('Movies', '')).toBe('movie');
    expect(inferKind('Series', '')).toBe('series');
  });

  it('captures unknown directives into attributes without failing', () => {
    const text = `#EXTM3U
#KODIPROP:inputstream.adaptive.license_key=https://widevine
#EXTINF:-1 tvg-id="drm",DRM Channel
https://x/drm.m3u8`;
    const entries = parseM3U(text);
    expect(entries[0].attributes['kodiprop']).toContain('license_key');
  });
});
