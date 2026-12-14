import { parseXmltv, serializeXmltv, pickName } from './xmltv-parser';

const sample = `<?xml version="1.0" encoding="UTF-8"?>
<tv generator-info-name="TestGuide">
  <channel id="cnn">
    <display-name lang="en">CNN</display-name>
    <display-name lang="ar">سي إن إن</display-name>
    <icon src="https://x/cnn.png"/>
  </channel>
  <channel id="bbc">
    <display-name lang="en">BBC News</display-name>
  </channel>
  <programme start="20261211100000 +0300" stop="20261211103000 +0300" channel="cnn">
    <title lang="en">World News</title>
    <title lang="ar">الأخبار العالمية</title>
    <desc lang="en">Top stories from around the world.</desc>
    <category lang="en">News</category>
  </programme>
  <programme start="20261211103000 +0300" stop="20261211110000 +0300" channel="cnn">
    <title lang="ar">النشرة الاقتصادية</title>
  </programme>
  <programme start="bad" stop="alsobad" channel="cnn">
    <title lang="en">Dropped</title>
  </programme>
</tv>`;

describe('XMLTV parser', () => {
  let doc: Awaited<ReturnType<typeof parseXmltv>>;

  beforeAll(async () => {
    doc = await parseXmltv(sample);
  });

  it('parses channels with multi-language display names and icons', () => {
    expect(doc.channels).toHaveLength(2);
    const cnn = doc.channels.find(c => c.id === 'cnn')!;
    expect(cnn.icon).toBe('https://x/cnn.png');
    expect(cnn.displayNames).toEqual([
      { lang: 'en', value: 'CNN' },
      { lang: 'ar', value: 'سي إن إن' },
    ]);
  });

  it('parses programmes with timezone-aware start/stop into UTC', () => {
    expect(doc.programmes).toHaveLength(2); // malformed one dropped
    const p = doc.programmes[0];
    expect(p.channel).toBe('cnn');
    expect(p.start.toISOString()).toBe('2026-12-11T07:00:00.000Z'); // +0300 → UTC
    expect(p.stop.toISOString()).toBe('2026-12-11T07:30:00.000Z');
    expect(p.titles.map(t => t.value)).toEqual(['World News', 'الأخبار العالمية']);
    expect(p.categories[0]).toEqual({ lang: 'en', value: 'News' });
  });

  it('drops programmes with invalid dates', () => {
    expect(doc.programmes.find(p => p.titles[0]?.value === 'Dropped')).toBeUndefined();
  });

  it('pickName prefers Arabic, falls back to first', () => {
    const cnn = doc.channels.find(c => c.id === 'cnn')!;
    expect(pickName(cnn.displayNames, 'ar')).toBe('سي إن إن');
    expect(pickName(cnn.displayNames, 'en')).toBe('CNN');
    const bbc = doc.channels.find(c => c.id === 'bbc')!;
    expect(pickName(bbc.displayNames, 'ar')).toBe('BBC News');
  });

  it('round-trips through serializeXmltv', async () => {
    const xml = serializeXmltv(doc);
    expect(xml.startsWith('<?xml')).toBe(true);
    const reparsed = await parseXmltv(xml);
    expect(reparsed.channels.map(c => c.id).sort()).toEqual(['bbc', 'cnn']);
    expect(reparsed.programmes).toHaveLength(2);
    expect(reparsed.programmes[0].start.toISOString()).toBe('2026-12-11T07:00:00.000Z');
  });

  it('rejects fatal XML errors', async () => {
    await expect(parseXmltv('<tv><channel id="x"></tv>')).rejects.toBeDefined();
  });

  it('honours the programme cap', async () => {
    const progs = Array.from({ length: 5 }, (_, i) =>
      `<programme start="202612110${i}0000 +0000" stop="202612110${i}3000 +0000" channel="c"><title lang="en">P${i}</title></programme>`,
    ).join('');
    const xml = `<?xml version="1.0"?><tv>${progs}</tv>`;
    const doc2 = await parseXmltv(xml, 2);
    expect(doc2.programmes).toHaveLength(2);
  });

  it('escapes special characters in serialization', async () => {
    const xml = `<?xml version="1.0"?><tv><channel id="x"><display-name lang="en">A &amp; B &lt;tag&gt;</display-name></channel></tv>`;
    const doc3 = await parseXmltv(xml);
    const out = serializeXmltv(doc3);
    expect(out).toContain('&amp;');
    expect(out).toContain('&lt;');
  });
});
