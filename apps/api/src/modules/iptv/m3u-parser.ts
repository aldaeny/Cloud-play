/**
 * Server-side M3U / M3U8 playlist parser.
 *
 * Parses operator-supplied, authorized M3U playlists into structured channel
 * rows. Runs entirely on the server so credentials/tokens in stream URLs are
 * never shipped to a browser. The parsed rows are metadata + a stream URL that
 * the secure playback layer later wraps in a signed token; this parser does not
 * fetch anything and does not persist secrets beyond the caller's control.
 */

export type M3UEntryKind = 'live' | 'movie' | 'series';

export interface M3UEntry {
  /** Stable identifier derived from tvg-id or a hash of the URL. */
  id: string;
  title: string;
  url: string;
  duration: number;
  logo?: string;
  tvgId?: string;
  tvgName?: string;
  group?: string;
  kind: M3UEntryKind;
  /** Series/season/episode metadata parsed from the title when present. */
  series?: { season?: number; episode?: number };
  catchup?: string;
  catchupSource?: string;
  attributes: Record<string, string>;
}

const KIND_HINTS: Array<{ test: RegExp; kind: M3UEntryKind }> = [
  { test: /\bseries\b|s\d{1,2}\s?e\d{1,3}/i, kind: 'series' },
  { test: /\bmovie\b|\bfilm\b|\b\d{4}\b\s*$/i, kind: 'movie' },
];

/** Infer the content kind from group/title hints; default live (most M3U rows). */
export function inferKind(group: string | undefined, title: string): M3UEntryKind {
  const text = `${group ?? ''} ${title}`.toLowerCase();
  if (/series|مسلسل/.test(text)) return 'series';
  if (/movie|film|vod|فيلم/.test(text)) return 'movie';
  for (const hint of KIND_HINTS) if (hint.test.test(text)) return hint.kind;
  return 'live';
}

/** Parse "S01E12" / "S1 E12" / "EP12" style markers from a title. */
export function parseSeriesMarkers(title: string): { season?: number; episode?: number } {
  const seasonMatch = /s(\d{1,2})\s?e(\d{1,3})/i.exec(title);
  if (seasonMatch) return { season: Number(seasonMatch[1]), episode: Number(seasonMatch[2]) };
  // EP/Episode or Arabic "حلقة". No \b on the Arabic branch (not ASCII-word).
  const epMatch = /\bep\.?\s?(\d{1,3})\b/i.exec(title) ?? /حلقة\s?(\d{1,3})/i.exec(title);
  if (epMatch) return { episode: Number(epMatch[1]) };
  return {};
}

function hashId(input: string): string {
  // FNV-1a 32-bit, deterministic and dependency-free. Only for stable row ids.
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const ATTR_RE = /([a-zA-Z0-9_-]+)="([^"]*)"/g;

/**
 * Parse an M3U/M3U8 document into structured entries.
 *
 * - Tolerant of CRLF/LF and blank lines.
 * - Skips unknown `#` directives without failing.
 * - Validates the URL (http/https only) — a stream with an invalid scheme is
 *   dropped rather than producing an open-proxy / file-read vector.
 * - Caps rows at 50,000 to bound memory on pathological input.
 */
export function parseM3U(content: string, limit = 50_000): M3UEntry[] {
  if (typeof content !== 'string') throw new Error('INVALID_M3U_INPUT');
  const lines = content.split(/\r?\n/);
  const entries: M3UEntry[] = [];
  let current: Partial<M3UEntry> & { attributes: Record<string, string> } | null = null;
  let groupOverride: string | undefined;
  /** Directives seen before an EXTINF (e.g. #KODIPROP) apply to the next entry. */
  const pendingAttrs: Record<string, string> = {};

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) continue;

    if (line.startsWith('#EXTINF:')) {
      // #EXTINF:<duration> <attrs>,<title>
      const rest = line.slice('#EXTINF:'.length);
      const comma = rest.lastIndexOf(',');
      const head = comma >= 0 ? rest.slice(0, comma) : rest;
      const title = comma >= 0 ? rest.slice(comma + 1).trim() : '';
      const headParts = head.split(/\s+/);
      const duration = Number(headParts[0]);
      const attrText = headParts.slice(1).join(' ');
      const attributes: Record<string, string> = { ...pendingAttrs };
      let m: RegExpExecArray | null;
      ATTR_RE.lastIndex = 0;
      while ((m = ATTR_RE.exec(attrText)) !== null) attributes[m[1].toLowerCase()] = m[2];
      const group = attributes['group-title'] ?? groupOverride;
      const kind = inferKind(group, title);
      current = {
        title: title || attributes['tvg-name'] || 'Untitled',
        duration: Number.isFinite(duration) ? duration : -1,
        logo: attributes['tvg-logo'] || undefined,
        tvgId: attributes['tvg-id'] || undefined,
        tvgName: attributes['tvg-name'] || undefined,
        group,
        kind,
        series: kind === 'series' ? parseSeriesMarkers(title) : undefined,
        catchup: attributes['catchup'] || undefined,
        catchupSource: attributes['catchup-source'] || undefined,
        attributes,
      };
      // consumed by the new entry
      for (const k of Object.keys(pendingAttrs)) delete pendingAttrs[k];
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      groupOverride = line.slice('#EXTGRP:'.length).trim();
      if (current && !current.group) current.group = groupOverride;
      continue;
    }

    if (line.startsWith('#')) {
      // #KODIPROP, #EXTVLCOPT, #EXT-X-...: capture without failing.
      const parts = line.slice(1).split(':');
      const key = parts[0]?.toLowerCase();
      if (key) {
        const value = parts.slice(1).join(':');
        if (current) current.attributes[key] = value;
        else pendingAttrs[key] = value;
      }
      continue;
    }

    // URL line — finalize the current entry.
    if (current) {
      let url: string;
      try {
        url = new URL(line).href;
      } catch {
        continue; // drop malformed / non-absolute URLs
      }
      if (!/^https?:\/\//i.test(url)) continue; // no file:/ data:/ etc.
      if (entries.length >= limit) break;
      const id = current.tvgId || `m3u-${hashId(url)}`;
      entries.push({
        id,
        title: current.title!,
        url,
        duration: current.duration ?? -1,
        logo: current.logo,
        tvgId: current.tvgId,
        tvgName: current.tvgName,
        group: current.group,
        kind: current.kind!,
        series: current.series,
        catchup: current.catchup,
        catchupSource: current.catchupSource,
        attributes: current.attributes,
      });
      current = null;
    }
  }
  return entries;
}

/** Serialize entries back to an M3U document (for export / signed playlists). */
export function serializeM3U(entries: M3UEntry[]): string {
  const out: string[] = ['#EXTM3U'];
  for (const e of entries) {
    const attrs: string[] = [];
    if (e.tvgId) attrs.push(`tvg-id="${e.tvgId}"`);
    if (e.tvgName) attrs.push(`tvg-name="${e.tvgName}"`);
    if (e.logo) attrs.push(`tvg-logo="${e.logo}"`);
    if (e.group) attrs.push(`group-title="${e.group}"`);
    const dur = e.duration >= 0 ? e.duration : -1;
    out.push(`#EXTINF:${dur} ${attrs.join(' ')},${e.title}`);
    out.push(e.url);
  }
  return out.join('\n');
}

/** Group entries by their `group` (category) name. */
export function groupByCategory(entries: M3UEntry[]): Map<string, M3UEntry[]> {
  const map = new Map<string, M3UEntry[]>();
  for (const e of entries) {
    const key = e.group ?? 'Uncategorized';
    const list = map.get(key);
    if (list) list.push(e);
    else map.set(key, [e]);
  }
  return map;
}
