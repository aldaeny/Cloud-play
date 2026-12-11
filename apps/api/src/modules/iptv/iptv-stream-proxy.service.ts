/**
 * Secure IPTV stream proxy — real streaming edition.
 *
 * Backs `/iptv/stream/:token` and `/iptv/segment/:token/:enc`. Validates the
 * HMAC token, re-checks the account on every request (fail-closed on revoked
 * rights), resolves the upstream URL server-side (never exposed), and proxies:
 *
 *  - HLS manifests: fetched, parsed, every sub-resource URI rewritten to an
 *    encrypted, depth-limited `/iptv/segment/:token/:enc` route. Master
 *    playlists (variant playlists), media playlists, #EXT-X-KEY and #EXT-X-MAP
 *    (init segment) URIs are all rewritten.
 *  - Segments / VOD bytes: STREAMED (piped) through to the client without
 *    buffering the whole body. Range requests are forwarded to the upstream so
 *    VOD seeking fetches only the needed bytes.
 *
 * The segment route auto-dispatches by Content-Type: if the upstream returns an
 * HLS manifest (e.g. a variant playlist referenced from a master), it is
 * rewritten as a manifest (depth+1); if it returns media bytes, they are
 * streamed. This is what makes master playlists work end-to-end.
 */
import { Inject, Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { pipeline } from 'stream/promises';
import { PrismaService } from '../../prisma.service';
import { XtreamServersService } from '../admin/xtream-servers.service';
import { IptvAccountService } from './iptv-account.service';
import { XtreamApiService } from './xtream-api.service';
import { verifyStreamToken, StreamType } from './stream-token';
import { validateIptvHls } from './iptv-hls-policy';
import { mediaReference } from '../admin/external-manifests';
import { PROXY_HTTP_CLIENT, ProxyHttpClient, isManifestMime } from '../../common/proxy-http-client';

const MAX_DEPTH = 4; // master(0) → variant(1) → media(2) → segment(3); allow one margin
const MANIFEST_FETCH_TIMEOUT = 8000;
const STREAM_FETCH_TIMEOUT = 30000;

interface SegmentTicket { url: string; depth: number; }
type TokenPayload = { streamId: string; type: StreamType; tenantId: string; accountId: string };

@Injectable()
export class IptvStreamProxyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: XtreamServersService,
    private readonly accounts: IptvAccountService,
    private readonly api: XtreamApiService,
    @Inject(PROXY_HTTP_CLIENT) private readonly http: ProxyHttpClient,
  ) {}

  /** Serve a manifest or direct stream from a token (depth 0). */
  async serveStream(token: string, ext: string, req: Request, res: Response): Promise<void> {
    const payload = verifyStreamToken(token);
    if (!payload) throw new ForbiddenException('INVALID_OR_EXPIRED_TOKEN');
    const account = await this.accounts.authenticateById(payload.accountId);
    if (!account) throw new ForbiddenException('ACCOUNT_INACTIVE');

    const upstream = await this.api.resolveUpstream(payload.tenantId, payload.streamId, payload.type);
    if (!upstream) throw new NotFoundException('STREAM_NOT_FOUND');
    if (!/^https?:\/\//i.test(upstream.url)) {
      throw new ForbiddenException('VOD_OBJECT_STORAGE_NOT_CONFIGURED');
    }
    const url = new URL(upstream.url);

    if (payload.type === 'live' && (ext === 'm3u8' || ext === 'm3u')) {
      return this.serveManifest(url, token, payload, 0, res);
    }
    // Direct byte stream (.ts segment / .mp4) — stream with range forwarding.
    return this.proxyStream(url, req, res);
  }

  /** Serve a rewritten HLS manifest at a given depth. */
  private async serveManifest(url: URL, token: string, payload: TokenPayload, depth: number, res: Response): Promise<void> {
    let response;
    try {
      response = await this.http.fetchManifest(url, AbortSignal.timeout(MANIFEST_FETCH_TIMEOUT));
    } catch {
      res.status(502).json({ error: 'UPSTREAM_MEDIA_UNAVAILABLE' });
      return;
    }
    if (!response.status || response.status >= 400) {
      res.status(response.status === 404 ? 404 : 502).json({ error: 'UPSTREAM_MEDIA_UNAVAILABLE' });
      response.destroy();
      return;
    }
    const mime = String(response.headers['content-type'] || '').split(';')[0].toLowerCase();
    if (!isManifestMime(mime)) {
      res.status(415).json({ error: 'UNSUPPORTED_MANIFEST_TYPE' });
      response.destroy();
      return;
    }
    const text = await response.text();
    response.destroy();
    const parsed = validateIptvHls(text, url);
    if (parsed.result !== 'reachable_and_hls_valid') {
      res.status(422).json({ error: 'UNSUPPORTED_OR_PROTECTED_MANIFEST' });
      return;
    }
    const rewritten = this.rewriteManifest(text, url, token, depth);
    // Secret-reflection denial: never leak the upstream origin/secrets.
    const secrets = [...url.searchParams.values()].filter(v => v.length >= 4);
    if (rewritten.includes(url.origin) || secrets.some(s => rewritten.includes(s))) {
      res.status(422).json({ error: 'PROVIDER_SECRET_REFLECTION_DENIED' });
      return;
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('application/vnd.apple.mpegurl');
    res.send(rewritten);
  }

  /**
   * Rewrite an HLS manifest: every `URI="..."` (in #EXT-X-KEY, #EXT-X-MAP, etc.)
   * and every bare URL line (segments, variant playlists) becomes an encrypted
   * `/iptv/segment/:token/:enc` route carrying the resolved absolute URL + depth.
   */
  private rewriteManifest(text: string, base: URL, token: string, depth: number): string {
    return text.split(/\r?\n/).map(line => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, value: string) =>
          `URI="${this.segmentUrl(token, value, base, depth + 1)}"`,
        );
      }
      return this.segmentUrl(token, trimmed, base, depth + 1);
    }).join('\n');
  }

  /** Serve an encrypted segment ticket (sub-resource of a manifest). */
  async serveSegment(token: string, enc: string, req: Request, res: Response): Promise<void> {
    const payload = verifyStreamToken(token);
    if (!payload) throw new ForbiddenException('INVALID_OR_EXPIRED_TOKEN');
    const account = await this.accounts.authenticateById(payload.accountId);
    if (!account) throw new ForbiddenException('ACCOUNT_INACTIVE');

    let ticket: SegmentTicket;
    try {
      ticket = JSON.parse(this.vault.decryptSecret(enc));
      if (!ticket.url || typeof ticket.url !== 'string' || !Number.isInteger(ticket.depth) || ticket.depth < 1 || ticket.depth > MAX_DEPTH) {
        throw new Error();
      }
    } catch {
      throw new ForbiddenException('INVALID_SEGMENT_TICKET');
    }

    // Resolve the manifest base to enforce same-origin containment.
    const upstream = await this.api.resolveUpstream(payload.tenantId, payload.streamId, payload.type);
    if (!upstream || !/^https?:\/\//i.test(upstream.url)) throw new ForbiddenException('STREAM_NOT_FOUND');
    const base = new URL(upstream.url);
    let segUrl: URL;
    try {
      segUrl = mediaReference(ticket.url, base);
    } catch {
      throw new ForbiddenException('INVALID_SEGMENT_URL');
    }
    if (segUrl.origin !== base.origin) throw new ForbiddenException('CROSS_ORIGIN_SEGMENT_DENIED');

    // ONE fetch (streaming). Dispatch by Content-Type: manifest → rewrite;
    // media bytes → pipe through with range forwarding.
    let response;
    try {
      response = await this.http.fetchStream(
        segUrl,
        { range: typeof req.headers.range === 'string' ? req.headers.range : undefined },
        AbortSignal.timeout(STREAM_FETCH_TIMEOUT),
      );
    } catch {
      res.status(502).json({ error: 'UPSTREAM_MEDIA_UNAVAILABLE' });
      return;
    }
    if (response.status >= 400) {
      res.status(response.status === 404 ? 404 : response.status === 416 ? 416 : 502).json({ error: 'UPSTREAM_MEDIA_UNAVAILABLE' });
      response.destroy();
      return;
    }
    const mime = String(response.headers['content-type'] || 'application/octet-stream').split(';')[0].toLowerCase();
    if (isManifestMime(mime)) {
      // Sub-playlist (e.g. variant from a master) — read text, rewrite, serve.
      const text = await response.text();
      response.destroy();
      const parsed = validateIptvHls(text, segUrl);
      if (parsed.result !== 'reachable_and_hls_valid') {
        res.status(422).json({ error: 'UNSUPPORTED_OR_PROTECTED_MANIFEST' });
        return;
      }
      const rewritten = this.rewriteManifest(text, segUrl, token, ticket.depth);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.type('application/vnd.apple.mpegurl');
      res.send(rewritten);
      return;
    }
    // Media bytes — pipe through with range headers.
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.type(mime);
    const cr = response.headers['content-range'];
    const cl = response.headers['content-length'];
    if (cr) res.setHeader('Content-Range', Array.isArray(cr) ? cr[0] : cr);
    if (cl) res.setHeader('Content-Length', Array.isArray(cl) ? cl[0] : cl);
    res.status(response.status); // 200 or 206
    const upstreamStream = response.stream();
    req.on('close', () => response.destroy());
    try {
      await pipeline(upstreamStream, res);
    } catch {
      response.destroy();
      if (!res.headersSent) res.status(502).json({ error: 'STREAM_INTERRUPTED' });
      else res.end();
    }
  }

  /** Stream bytes for a direct (non-manifest) token request with range forwarding. */
  private async proxyStream(url: URL, req: Request, res: Response): Promise<void> {
    let response;
    try {
      response = await this.http.fetchStream(
        url,
        { range: typeof req.headers.range === 'string' ? req.headers.range : undefined },
        AbortSignal.timeout(STREAM_FETCH_TIMEOUT),
      );
    } catch {
      res.status(502).json({ error: 'UPSTREAM_MEDIA_UNAVAILABLE' });
      return;
    }
    if (response.status >= 400) {
      res.status(response.status === 404 ? 404 : response.status === 416 ? 416 : 502).json({ error: 'UPSTREAM_MEDIA_UNAVAILABLE' });
      response.destroy();
      return;
    }
    const mime = String(response.headers['content-type'] || 'application/octet-stream').split(';')[0].toLowerCase();
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.type(mime);
    const cr = response.headers['content-range'];
    const cl = response.headers['content-length'];
    if (cr) res.setHeader('Content-Range', Array.isArray(cr) ? cr[0] : cr);
    if (cl) res.setHeader('Content-Length', Array.isArray(cl) ? cl[0] : cl);
    res.status(response.status);
    const upstream = response.stream();
    req.on('close', () => response.destroy());
    try {
      await pipeline(upstream, res);
    } catch {
      response.destroy();
      if (!res.headersSent) res.status(502).json({ error: 'STREAM_INTERRUPTED' });
      else res.end();
    }
  }

  /** Build an encrypted, token-bound segment URL for a manifest line. */
  private segmentUrl(token: string, value: string, base: URL, depth: number): string {
    const resolved = value.includes('$')
      ? new URL(value, base).href
      : mediaReference(value, base).href;
    const enc = this.vault.encryptSecret(JSON.stringify({ url: resolved, depth }));
    return `/iptv/segment/${token}/${encodeURIComponent(enc)}`;
  }
}
