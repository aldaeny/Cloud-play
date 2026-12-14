/**
 * Injectable HTTP client for the IPTV stream proxy.
 *
 * Production (`PinnedProxyHttpClient`) wraps the SSRF-safe `pinnedProviderRequest`
 * (manifests) and `pinnedProviderStream` (segments/VOD). Integration tests inject
 * a `LocalProxyHttpClient` that hits a real local HTTP server serving synthetic
 * HLS — this is a dependency-injection seam, NOT a security bypass: the SSRF
 * validation lives in the production implementation and is tested separately by
 * `pinned-provider-request.spec.ts` / `pinned-provider-tls.spec.ts`.
 */
import { Readable } from 'stream';
import { pinnedProviderRequest, ProviderDiagnostics } from './pinned-provider-request';
import { pinnedProviderStream } from './pinned-provider-stream';

/** A fetched response with a streamable body. */
export interface ProxyFetchResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  /** Buffer the (small) body as text — for manifests only. */
  text(): Promise<string>;
  /** Pipe the body through without buffering — for segments/VOD. */
  stream(): Readable;
  /** Destroy the underlying connection (abort/cleanup). */
  destroy(): void;
}

export interface ProxyHttpClient {
  /** Fetch a (small) manifest or sub-playlist. Buffers text. */
  fetchManifest(url: URL, signal?: AbortSignal): Promise<ProxyFetchResponse>;
  /** Fetch a segment/VOD stream. Streams bytes; forwards Range. */
  fetchStream(url: URL, headers: { range?: string }, signal?: AbortSignal): Promise<ProxyFetchResponse>;
}

export const PROXY_HTTP_CLIENT = Symbol('PROXY_HTTP_CLIENT');

const MANIFEST_MIME = [
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
];

/** Production implementation: SSRF-safe pinned requests. */
export class PinnedProxyHttpClient implements ProxyHttpClient {
  private readonly allowCleartext = process.env.EXTERNAL_ALLOW_CLEARTEXT_MEDIA === 'true';

  async fetchManifest(url: URL, signal?: AbortSignal): Promise<ProxyFetchResponse> {
    const diagnostics: ProviderDiagnostics = { dns: 'not_verified', tcp: 'not_verified', tls: 'not_verified' };
    const response = await pinnedProviderRequest(
      url,
      { method: 'GET', signal: signal || AbortSignal.timeout(8000) },
      undefined,
      2 * 1024 * 1024,
      this.allowCleartext,
      diagnostics,
    );
    return this.adapt(response);
  }

  async fetchStream(url: URL, headers: { range?: string }, signal?: AbortSignal): Promise<ProxyFetchResponse> {
    const diagnostics: ProviderDiagnostics = { dns: 'not_verified', tcp: 'not_verified', tls: 'not_verified' };
    const streamed = await pinnedProviderStream(
      url,
      { method: 'GET', headers: headers.range ? { range: headers.range } : undefined, signal: signal || AbortSignal.timeout(30000) },
      { lookup: (await import('node:dns/promises')).lookup, request: url.protocol === 'http:' ? (await import('node:http')).request : (await import('node:https')).request },
      this.allowCleartext,
      diagnostics,
    );
    return this.adaptStream(streamed);
  }

  private adapt(response: Response): ProxyFetchResponse {
    return {
      status: response.status,
      headers: { 'content-type': response.headers.get('content-type') || '' },
      text: () => response.text(),
      stream: () => {
        // Convert Web ReadableStream to Node Readable for the rare case a manifest
        // caller wants to stream it (normally text() is used).
        if (!response.body) throw new Error('EMPTY_MANIFEST_BODY');
        // TS 5.3 / Node 22 lib mismatch: Response.body is ReadableStream<Uint8Array<ArrayBuffer>>
        // but Readable.fromWeb expects ReadableStream<any>. Cast is type-only.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return Readable.fromWeb(response.body as any);
      },
      destroy: () => response.body?.cancel().catch(() => {}),
    };
  }

  private adaptStream(streamed: { status: number; headers: Record<string, string | string[] | undefined>; stream: NodeJS.ReadableStream }): ProxyFetchResponse {
    return {
      status: streamed.status,
      headers: streamed.headers,
      text: async () => {
        const chunks: Buffer[] = [];
        const nodeStream = streamed.stream as Readable;
        for await (const chunk of nodeStream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        return Buffer.concat(chunks).toString('utf8');
      },
      stream: () => streamed.stream as Readable,
      destroy: () => (streamed.stream as Readable).destroy(),
    };
  }
}

/** Helper: is this content type an HLS manifest? */
export function isManifestMime(mime: string): boolean {
  return MANIFEST_MIME.includes(mime.split(';')[0].toLowerCase());
}
