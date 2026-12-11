/**
 * XMLTV EPG parser.
 *
 * Uses `saxes` (an already-declared dependency) to stream-parse XMLTV documents
 * into channels and programmes. Handles multi-language `<display-name>`/`<title>`
 * (Arabic + English), `<icon>`, `<category>`, `<desc>`, and the XMLTV datetime
 * format via `parseXmltvDate`.
 *
 * Pure and synchronous-ish: no network, no DB. Bounded by a configurable
 * programme cap to avoid pathological memory use on huge guides.
 */

import { SaxesParser } from 'saxes';
import { parseXmltvDate } from './epg-time';

export interface XmltvChannel {
  id: string;
  displayNames: Array<{ lang: string; value: string }>;
  icon?: string;
}

export interface XmltvProgramme {
  channel: string;
  start: Date;
  stop: Date;
  titles: Array<{ lang: string; value: string }>;
  subTitles: Array<{ lang: string; value: string }>;
  descriptions: Array<{ lang: string; value: string }>;
  categories: Array<{ lang: string; value: string }>;
  icon?: string;
}

export interface XmltvDocument {
  channels: XmltvChannel[];
  programmes: XmltvProgramme[];
  generatorInfoName?: string;
}

/** Pick the best display name for a language preference (Arabic-aware). */
export function pickName(
  names: Array<{ lang: string; value: string }>,
  prefer: string = 'ar',
): string {
  if (!names.length) return '';
  const exact = names.find(n => n.lang === prefer);
  if (exact) return exact.value;
  const startsWith = names.find(n => n.lang.startsWith(prefer));
  if (startsWith) return startsWith.value;
  return names[0].value;
}

interface Frame {
  tag: string;
  attrs: Record<string, string>;
}
type Capture = { lang: string; target: 'displayName' | 'title' | 'subTitle' | 'desc' | 'category' };

/**
 * Parse an XMLTV document. Returns a promise that resolves to the structured
 * guide. Throws on fatal XML errors; drops (rather than crashes on) individual
 * malformed programmes.
 */
export function parseXmltv(xml: string, maxProgrammes = 100_000): Promise<XmltvDocument> {
  return new Promise((resolve, reject) => {
    const channels: XmltvChannel[] = [];
    const programmes: XmltvProgramme[] = [];
    let generatorInfoName: string | undefined;
    const stack: Frame[] = [];
    let curChannel: XmltvChannel | null = null;
    let curProgramme: XmltvProgramme | null = null;
    let capture: Capture | null = null;
    let text = '';

    const parser = new SaxesParser();

    parser.on('opentag', (tag) => {
      const name = tag.name.toLowerCase();
      // In the plain (non-xmlns) mode saxes returns attributes as Record<string,string>.
      const attrs: Record<string, string> = (tag.attributes ?? {}) as Record<string, string>;
      const lcAttrs: Record<string, string> = {};
      for (const [k, v] of Object.entries(attrs)) lcAttrs[k.toLowerCase()] = String(v);
      stack.push({ tag: name, attrs: lcAttrs });

      if (name === 'tv') {
        generatorInfoName = lcAttrs['generator-info-name'] || undefined;
      } else if (name === 'channel') {
        curChannel = { id: lcAttrs['id'] ?? '', displayNames: [], icon: lcAttrs['src'] || undefined };
      } else if (name === 'programme') {
        if (programmes.length >= maxProgrammes) {
          curProgramme = null;
          return;
        }
        const start = parseXmltvDate(lcAttrs['start']);
        const stop = parseXmltvDate(lcAttrs['stop']);
        if (!start || !stop || stop <= start) {
          curProgramme = null; // drop invalid
          return;
        }
        curProgramme = {
          channel: lcAttrs['channel'] ?? '',
          start,
          stop,
          titles: [],
          subTitles: [],
          descriptions: [],
          categories: [],
          icon: undefined,
        };
      } else if (name === 'display-name' && curChannel) {
        capture = { lang: lcAttrs['lang'] || 'en', target: 'displayName' };
        text = '';
      } else if (name === 'title' && curProgramme) {
        capture = { lang: lcAttrs['lang'] || 'en', target: 'title' };
        text = '';
      } else if (name === 'sub-title' && curProgramme) {
        capture = { lang: lcAttrs['lang'] || 'en', target: 'subTitle' };
        text = '';
      } else if (name === 'desc' && curProgramme) {
        capture = { lang: lcAttrs['lang'] || 'en', target: 'desc' };
        text = '';
      } else if (name === 'category' && curProgramme) {
        capture = { lang: lcAttrs['lang'] || 'en', target: 'category' };
        text = '';
      } else if (name === 'icon') {
        const src = lcAttrs['src'];
        if (src) {
          if (curChannel && !curChannel.icon) curChannel.icon = src;
          if (curProgramme && !curProgramme.icon) curProgramme.icon = src;
        }
      }
    });

    parser.on('text', (chunk) => {
      if (capture) text += chunk;
    });

    parser.on('closetag', () => {
      const frame = stack.pop();
      if (!frame) return;
      const { tag } = frame;
      const value = text.trim();
      const cur = curProgramme;

      if (capture && value) {
        const entry = { lang: capture.lang, value };
        if (capture.target === 'displayName' && curChannel) {
          curChannel.displayNames.push(entry);
        } else if (cur) {
          if (capture.target === 'title') cur.titles.push(entry);
          else if (capture.target === 'subTitle') cur.subTitles.push(entry);
          else if (capture.target === 'desc') cur.descriptions.push(entry);
          else if (capture.target === 'category') cur.categories.push(entry);
        }
      }
      capture = null;
      text = '';

      if (tag === 'channel' && curChannel) {
        if (curChannel.id) channels.push(curChannel);
        curChannel = null;
      } else if (tag === 'programme' && cur) {
        if (cur.channel && cur.titles.length) programmes.push(cur);
        curProgramme = null;
      }
    });

    parser.on('error', (err) => reject(err));
    parser.on('end', () =>
      resolve({ channels, programmes, generatorInfoName }),
    );

    parser.write(xml);
    parser.close();
  });
}

/** Serialize a minimal valid XMLTV document (for xmltv.php serving / export). */
export function serializeXmltv(doc: XmltvDocument): string {
  const esc = (s: string) => s.replace(/[<>&'"]/g, c =>
    c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : c === "'" ? '&apos;' : '&quot;');
  const names = (arr: Array<{ lang: string; value: string }>, tag: string) =>
    arr.map(n => `<${tag} lang="${esc(n.lang)}">${esc(n.value)}</${tag}>`).join('');
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  lines.push('<tv generator-info-name="cloud-play">');
  for (const c of doc.channels) {
    lines.push(`  <channel id="${esc(c.id)}">`);
    if (c.icon) lines.push(`    <icon src="${esc(c.icon)}"/>`);
    lines.push(names(c.displayNames, 'display-name'));
    lines.push('  </channel>');
  }
  for (const p of doc.programmes) {
    lines.push(`  <programme start="${formatUtc(p.start)}" stop="${formatUtc(p.stop)}" channel="${esc(p.channel)}">`);
    lines.push(names(p.titles, 'title'));
    if (p.subTitles.length) lines.push(names(p.subTitles, 'sub-title'));
    if (p.descriptions.length) lines.push(names(p.descriptions, 'desc'));
    if (p.categories.length) lines.push(names(p.categories, 'category'));
    if (p.icon) lines.push(`    <icon src="${esc(p.icon)}"/>`);
    lines.push('  </programme>');
  }
  lines.push('</tv>');
  return lines.join('\n');
}

function formatUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())} +0000`
  );
}
