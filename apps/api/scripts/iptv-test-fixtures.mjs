/**
 * Synthetic HLS test fixtures — generates a VALID HLS master playlist, a media
 * playlist, and minimal valid MPEG-TS segments (188-byte null packets) WITHOUT
 * FFmpeg. This lets the integration test serve a real, parseable HLS stream from
 * a local HTTP server and prove the proxy fetches, rewrites, and streams actual
 * bytes end-to-end.
 *
 * No copyrighted content, no real provider, no FFmpeg required.
 */

/** A single 188-byte MPEG-TS null packet (sync byte 0x47 + 187 zero bytes). */
export function tsPacket(): Buffer {
  const buf = Buffer.alloc(188);
  buf[0] = 0x47; // MPEG-TS sync byte
  return buf;
}

/** Build `count` TS segments, each `packets` TS packets long. */
export function buildSegments(count = 3, packets = 10): Buffer[] {
  return Array.from({ length: count }, () => Buffer.concat(Array.from({ length: packets }, () => tsPacket())));
}

export interface SyntheticStream {
  /** Master playlist referencing one variant media playlist. */
  master: string;
  /** Media playlist referencing the segments. */
  media: string;
  /** Raw segment bytes. */
  segments: Buffer[];
  /** The encryption key bytes (for #EXT-X-KEY testing), if enabled. */
  key?: Buffer;
}

/**
 * Build a synthetic HLS stream. Paths are relative so the local server can
 * serve them under a common base.
 *
 * @param encrypted when true, adds an #EXT-X-KEY pointing at key.bin (AES-128
 *   envelope) so the proxy's URI rewriting for encryption keys is exercised.
 */
export function buildSyntheticStream(encrypted = false): SyntheticStream {
  const segments = buildSegments(3, 10);
  const key = encrypted ? Buffer.from('a'.repeat(32), 'utf8') : undefined;

  const mediaLines: string[] = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:6', '#EXT-X-MEDIA-SEQUENCE:0'];
  if (encrypted && key) {
    mediaLines.push('#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x00000000000000000000000000000001');
  }
  for (let i = 0; i < segments.length; i++) {
    mediaLines.push(`#EXTINF:6.0,Segment ${i + 1}`);
    mediaLines.push(`seg${i}.ts`);
  }
  mediaLines.push('#EXT-X-ENDLIST');
  const media = mediaLines.join('\n');

  const master = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-STREAM-INF:BANDWIDTH=1280000,RESOLUTION=1280x720,CODECS="avc1.42c01e"',
    'media.m3u8',
  ].join('\n');

  return { master, media, segments, key };
}

/**
 * Start a local HTTP server serving the synthetic HLS stream under `/live/`.
 * Returns the base URL and a close function.
 *
 * The server is a real http.Server — the proxy's LocalProxyHttpClient hits it
 * with real HTTP requests, so manifest parsing, URL resolution, segment
 * rewriting, and byte streaming are all exercised for real.
 */
export function startHlsServer(stream: SyntheticStream): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const http = require('node:http') as typeof import('node:http');

  // Serve master at /live/master.m3u8, media at /live/media.m3u8,
  // segments at /live/segN.ts, key at /live/key.bin.
  const routes: Record<string, { body: Buffer | string; type: string }> = {
    '/live/master.m3u8': { body: stream.master, type: 'application/vnd.apple.mpegurl' },
    '/live/media.m3u8': { body: stream.media, type: 'application/vnd.apple.mpegurl' },
  };
  stream.segments.forEach((seg, i) => {
    routes[`/live/seg${i}.ts`] = { body: seg, type: 'video/mp2t' };
  });
  if (stream.key) {
    routes['/live/key.bin'] = { body: stream.key, type: 'application/octet-stream' };
  }

  const server = http.createServer((req, res) => {
    const route = routes[req.url || ''];
    if (!route) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('NOT FOUND');
      return;
    }
    const body = Buffer.isBuffer(route.body) ? route.body : Buffer.from(route.body);
    // Honor Range requests for VOD-style seeking tests.
    const range = req.headers.range;
    if (range && /^bytes=\d+-\d*$/.test(range)) {
      const [startStr, endStr] = range.replace('bytes=', '').split('-');
      const start = parseInt(startStr, 10);
      const end = endStr ? parseInt(endStr, 10) : body.length - 1;
      if (start >= body.length || start > end) {
        res.writeHead(416, { 'content-range': `bytes */${body.length}` });
        res.end();
        return;
      }
      const sliceEnd = Math.min(end, body.length - 1);
      res.writeHead(206, {
        'content-type': route.type,
        'content-range': `bytes ${start}-${sliceEnd}/${body.length}`,
        'content-length': String(sliceEnd - start + 1),
        'accept-ranges': 'bytes',
      });
      res.end(body.subarray(start, sliceEnd + 1));
      return;
    }
    res.writeHead(200, {
      'content-type': route.type,
      'content-length': String(body.length),
      'accept-ranges': 'bytes',
    });
    res.end(body);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}
