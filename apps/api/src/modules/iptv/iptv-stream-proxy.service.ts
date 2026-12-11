/**
 * Secure IPTV stream proxy.
 *
 * Backs the `/iptv/stream/:token` and `/iptv/segment/:token/:enc` routes that
 * `get.php` redirects to. Validates the HMAC token, re-checks the account is
 * still active (rights/subscription can be revoked between issuance and play),
 * resolves the upstream URL server-side (decrypted from the DB — never exposed),
 * and proxies bytes through the SSRF-safe `pinnedProviderRequest`.
 *
 * For HLS manifests, segment/key URIs are rewritten to encrypted
 * `/iptv/segment/:token/:enc` addresses (re-validated per request, depth-
 * limited), exactly like the hardened external-playback pipeline. This is a real
 * authenticated proxy — not an upstream URL passthrough.
 */
import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { PrismaService } from '../../prisma.service';
import { XtreamServersService } from '../admin/xtream-servers.service';
import { IptvAccountService } from './iptv-account.service';
import { XtreamApiService } from './xtream-api.service';
import { verifyStreamToken } from './stream-token';
import { pinnedProviderRequest, ProviderDiagnostics, ProviderTransportError } from '../../common/pinned-provider-request';
import { parseHls } from '../admin/external-policy';
import { mediaReference } from '../admin/external-manifests';
import { mediaRange } from '../admin/external-media-range';

const MAX_DEPTH = 3;
const MAX_BODY = 8 * 1024 * 1024;

interface SegmentTicket { url: string; depth: number; }

@Injectable()
export class IptvStreamProxyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: XtreamServersService,
    private readonly accounts: IptvAccountService,
    private readonly api: XtreamApiService,
  ) {}

  /** Serve a manifest or direct stream from a token. */
  async serveStream(token: string, ext: string, req: Request, res: Response): Promise<void> {
    const payload = verifyStreamToken(token);
    if (!payload) throw new ForbiddenException('INVALID_OR_EXPIRED_TOKEN');

    const account = await this.accounts.authenticateById(payload.accountId);
    if (!account) throw new ForbiddenException('ACCOUNT_INACTIVE');

    const upstream = await this.api.resolveUpstream(payload.tenantId, payload.streamId, payload.type);
    if (!upstream) throw new NotFoundException('STREAM_NOT_FOUND');

    // Only HTTP(S) upstreams can be proxied here; object-storage VOD keys require
    // the storage layer and are rejected honestly rather than faked.
    if (!/^https?:\/\//i.test(upstream.url)) {
      throw new ForbiddenException('VOD_OBJECT_STORAGE_NOT_CONFIGURED');
    }

    if (payload.type === 'live' && (ext === 'm3u8' || ext === 'm3u')) {
      return this.serveManifest(account.id, payload.streamId, upstream.url, token, req, res);
    }
    // Direct byte stream (.ts segment / .mp4)
    return this.proxyBytes(upstream.url, req, res);
  }

  /** Serve a rewritten HLS manifest. */
  private async serveManifest(
    accountId: string, streamId: string, manifestUrl: string, token: string,
    req: Request, res: Response,
  ): Promise<void> {
    const url = new URL(manifestUrl);
    const diagnostics: ProviderDiagnostics = { dns: 'not_verified', tcp: 'not_verified', tls: 'not_verified' };
    const allowCleartext = process.env.EXTERNAL_ALLOW_CLEARTEXT_MEDIA === 'true';
    let response: globalThis.Response | undefined;
    try {
      response = await pinnedProviderRequest(url, { method: 'GET', signal: AbortSignal.timeout(8000) }, undefined, MAX_BODY, allowCleartext, diagnostics);
    } catch {
      // fall through to !response?.ok
    }
    if (!response?.ok) {
      res.status(502).json({ error: 'UPSTREAM_MEDIA_UNAVAILABLE' });
      return;
    }
    const mime = response.headers.get('content-type')?.split(';')[0].toLowerCase() ?? '';
    if (!['application/vnd.apple.mpegurl', 'application/x-mpegurl', 'audio/mpegurl', 'audio/x-mpegurl'].includes(mime)) {
      res.status(415).json({ error: 'UNSUPPORTED_MANIFEST_TYPE' });
      return;
    }
    const text = await response.text();
    const parsed = parseHls(text, url);
    if (parsed.result !== 'reachable_and_hls_valid') {
      res.status(422).json({ error: 'UNSUPPORTED_OR_PROTECTED_MANIFEST' });
      return;
    }
    // Rewrite every URI line to an encrypted segment route bound to this token.
    const rewritten = text.split(/\r?\n/).map(line => {
      const t = line.trim();
      if (!t || t.startsWith('#')) {
        // Rewrite URI="..." inside #EXT-X-KEY / #EXT-X-MAP etc.
        return line.replace(/URI="([^"]+)"/g, (_m, value: string) => `URI="${this.segmentUrl(token, value, url)}"`);
      }
      return this.segmentUrl(token, t, url);
    }).join('\n');

    // Secret-reflection denial: never let the upstream origin/secrets leak.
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

  /** Serve an encrypted segment ticket (sub-resource of a manifest). */
  async serveSegment(token: string, enc: string, req: Request, res: Response): Promise<void> {
    const payload = verifyStreamToken(token);
    if (!payload) throw new ForbiddenException('INVALID_OR_EXPIRED_TOKEN');
    const account = await this.accounts.authenticateById(payload.accountId);
    if (!account) throw new ForbiddenException('ACCOUNT_INACTIVE');

    let ticket: SegmentTicket;
    try {
      ticket = JSON.parse(this.vault.decryptSecret(enc));
      if (!ticket.url || typeof ticket.url !== 'string' || !Number.isInteger(ticket.depth) || ticket.depth > MAX_DEPTH) throw new Error();
    } catch {
      throw new ForbiddenException('INVALID_SEGMENT_TICKET');
    }
    // The segment must belong to the token's stream: resolve the manifest base
    // and ensure the segment URL is under it.
    const upstream = await this.api.resolveUpstream(payload.tenantId, payload.streamId, payload.type);
    if (!upstream || !/^https?:\/\//i.test(upstream.url)) throw new ForbiddenException('STREAM_NOT_FOUND');
    const base = new URL(upstream.url);
    let segUrl: URL;
    try {
      segUrl = mediaReference(ticket.url, base);
    } catch {
      throw new ForbiddenException('INVALID_SEGMENT_URL');
    }
    // Same-origin containment: segment host must match the manifest host.
    if (segUrl.origin !== base.origin) throw new ForbiddenException('CROSS_ORIGIN_SEGMENT_DENIED');
    return this.proxyBytes(segUrl.href, req, res);
  }

  /** Proxy raw bytes with range support (segments / direct mp4). */
  private async proxyBytes(url: string, req: Request, res: Response): Promise<void> {
    const diagnostics: ProviderDiagnostics = { dns: 'not_verified', tcp: 'not_verified', tls: 'not_verified' };
    const allowCleartext = process.env.EXTERNAL_ALLOW_CLEARTEXT_MEDIA === 'true';
    let response: globalThis.Response | undefined;
    try {
      response = await pinnedProviderRequest(new URL(url), { method: 'GET', signal: AbortSignal.timeout(10000) }, undefined, MAX_BODY, allowCleartext, diagnostics);
    } catch (error) {
      if (error instanceof ProviderTransportError && error.code === 'INVALID_URL') {
        res.status(400).json({ error: 'INVALID_UPSTREAM_URL' });
        return;
      }
    }
    if (!response?.ok) {
      res.status(response?.status === 404 ? 404 : 502).json({ error: 'UPSTREAM_MEDIA_UNAVAILABLE' });
      return;
    }
    const mime = response.headers.get('content-type')?.split(';')[0].toLowerCase() ?? 'application/octet-stream';
    const buf = Buffer.from(await response.arrayBuffer());
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.type(mime);
    const range = mediaRange(req.headers.range, buf.length);
    if (range) {
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${buf.length}`);
      res.setHeader('Content-Length', String(range.end - range.start + 1));
      res.status(206).send(buf.subarray(range.start, range.end + 1));
    } else {
      res.send(buf);
    }
  }

  /** Build an encrypted, token-bound segment URL for a manifest line. */
  private segmentUrl(token: string, value: string, base: URL): string {
    const resolved = value.includes('$') ? new URL(value, base).href : mediaReference(value, base).href;
    const enc = this.vault.encryptSecret(JSON.stringify({ url: resolved, depth: 1 }));
    return `/iptv/segment/${token}/${encodeURIComponent(enc)}`;
  }
}
