/**
 * XMLTV date parsing and EPG time helpers.
 *
 * XMLTV timestamps are formatted `YYYYMMDDHHMMSS [+-]ZZZZ` (e.g.
 * `20261211100000 +0300`). They carry an explicit UTC offset, so we parse them
 * directly into an absolute UTC `Date` rather than relying on the server's
 * local timezone. This is what makes the EPG correct for Arabic (`Asia/Baghdad`
 * UTC+3) and English regions alike.
 */

/** Parse an XMLTV datetime into a UTC Date. Returns null on malformed input. */
export function parseXmltvDate(input: string | undefined | null): Date | null {
  if (typeof input !== 'string') return null;
  // Strip spaces; XMLTV allows "20261211100000 +0300" or "20261211100000+0300".
  const text = input.trim();
  // Base 14 digits, optional offset.
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}))?/.exec(text);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, offset] = match;
  const y = Number(year);
  const mo = Number(month) - 1;
  const d = Number(day);
  const h = Number(hour);
  const mi = Number(minute);
  const s = Number(second);

  // Validate ranges (Date would otherwise roll over silently).
  if (mo < 0 || mo > 11 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;

  // Build as UTC components, then apply the offset.
  const epoch = Date.UTC(y, mo, d, h, mi, s);
  if (!Number.isFinite(epoch)) return null;
  let shifted = epoch;
  if (offset) {
    const sign = offset[0] === '-' ? -1 : 1;
    const offHours = Number(offset.slice(1, 3));
    const offMins = Number(offset.slice(3, 5));
    shifted -= sign * (offHours * 60 + offMins) * 60_000;
  }
  return new Date(shifted);
}

/** Format a Date back into the XMLTV representation (UTC). */
export function formatXmltvDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())} +0000`
  );
}

/** True if `now` is within [start, stop). */
export function isNow(now: Date, start: Date | null, stop: Date | null): boolean {
  if (!start || !stop) return false;
  return now >= start && now < stop;
}

/** The programme currently airing, or undefined. */
export function currentProgram<T extends { start: Date; stop: Date }>(
  now: Date,
  programmes: T[],
): T | undefined {
  return programmes.find(p => isNow(now, p.start, p.stop));
}

/** The next programme after the current one (by start time). */
export function nextProgram<T extends { start: Date; stop: Date }>(
  now: Date,
  programmes: T[],
): T | undefined {
  const upcoming = programmes
    .filter(p => p.start > now)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  return upcoming[0];
}

/** Programmes overlapping a [from, to] window (used for EPG grid slices). */
export function programmesInRange<T extends { start: Date; stop: Date }>(
  from: Date,
  to: Date,
  programmes: T[],
): T[] {
  return programmes
    .filter(p => p.start < to && p.stop > from)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * Detect missing EPG data: channels with no programme in the window, and
 * programmes with invalid/missing stop times. Returns a diagnostic summary.
 */
export function detectEpgGaps<T extends { start: Date; stop: Date }>(
  channelIds: string[],
  programmesByChannel: Map<string, T[]>,
  from: Date,
  to: Date,
): { missingChannels: string[]; invalidProgrammes: number } {
  const missingChannels: string[] = [];
  let invalidProgrammes = 0;
  for (const id of channelIds) {
    const list = programmesByChannel.get(id);
    // A channel is "missing" if it has no programme overlapping the [from, to] window.
    const inWindow = list?.filter(p => p.start < to && p.stop > from) ?? [];
    if (inWindow.length === 0) {
      missingChannels.push(id);
      continue;
    }
    for (const p of inWindow) {
      if (!(p.stop instanceof Date) || p.stop <= p.start) invalidProgrammes++;
    }
  }
  return { missingChannels, invalidProgrammes };
}
