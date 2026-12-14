/**
 * Streaming variant of the SSRF-safe pinned provider request.
 *
 * `pinnedProviderRequest` (above) buffers the entire response into a single
 * Buffer — fine for small manifests, but unacceptable for live TS segments or
 * VOD mp4s which can be many megabytes. `pinnedProviderStream` reuses the exact
 * same URL/DNS/TLS validation and pinning, but returns the raw
 * `http.IncomingMessage` so the caller can pipe bytes through to the client
 * without buffering, and forwards request headers (e.g. Range) to the upstream.
 *
 * Same security properties: HTTPS-only (http opt-in GET only), no redirects,
 * no proxy env, DNS-pinned, no localhost/private/internal hosts.
 */
import { request as httpRequest } from 'node:http';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request } from 'node:https';
import { publicProviderAddress } from './provider-address';
import { ProviderTransportError, ProviderDiagnostics } from './pinned-provider-request';

type Dependencies = { lookup: typeof lookup; request: typeof request };

export interface StreamedResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  /** Raw upstream message — pipe this; do not buffer. Destroy on abort. */
  stream: NodeJS.ReadableStream;
}

/**
 * Validate + pin + connect, returning the streaming response. `forwardHeaders`
 * (e.g. { range: 'bytes=0-1023' }) are sent to the upstream so a VOD seek
 * request fetches only the needed bytes, not the whole file.
 */
export async function pinnedProviderStream(
  url: URL,
  init: { method?: string; headers?: Record<string, string>; signal?: AbortSignal },
  deps: Dependencies = { lookup, request: url.protocol === 'http:' ? httpRequest : request },
  allowHttp = false,
  diagnostics?: ProviderDiagnostics,
): Promise<StreamedResponse> {
  const method = init.method || 'GET';
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if ((url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:' && method === 'GET' && !url.search)) ||
      url.username || url.password || !host ||
      ['localhost', 'metadata', 'instance-data'].includes(host) ||
      /\.(localhost|local|internal|lan|home|corp|intranet|localdomain)$/.test(host) ||
      (!host.includes('.') && !host.includes(':'))) {
    throw new ProviderTransportError('INVALID_URL');
  }
  if (method !== 'GET') throw new ProviderTransportError('INVALID_URL');
  const signal = init.signal || AbortSignal.timeout(30000);
  let records: Array<{ address: string; family: number }>;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    records = isIP(host)
      ? [{ address: host, family: isIP(host) }]
      : await Promise.race([
          deps.lookup(host, { all: true, verbatim: true }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new ProviderTransportError('ORIGIN_UNREACHABLE')), 2000);
          }),
        ]);
  } catch {
    if (diagnostics) diagnostics.reason = 'DNS_RESOLUTION_FAILED';
    throw new ProviderTransportError('ORIGIN_UNREACHABLE');
  } finally {
    clearTimeout(timer);
  }
  if (diagnostics) diagnostics.dns = 'passed';
  if (!records.length || records.some(row => !publicProviderAddress(row.address) || row.family !== isIP(row.address))) {
    throw new ProviderTransportError('INVALID_URL');
  }
  if (signal.aborted) throw new ProviderTransportError('ORIGIN_UNREACHABLE');
  const selected = records[0];
  // Build forwarded headers — only safe, explicit ones. Never copy cookies/auth
  // from the client to the upstream.
  const safeHeaders: Record<string, string> = { Accept: '*/*' };
  const range = init.headers?.range;
  if (range && /^bytes=\d{0,15}-\d{0,15}$/.test(range)) {
    safeHeaders.Range = range;
  }
  return new Promise<StreamedResponse>((resolve, reject) => {
    let settled = false;
    const fail = (code: 'ORIGIN_UNREACHABLE' | 'UNEXPECTED_RESPONSE') => {
      if (!settled) {
        settled = true;
        reject(new ProviderTransportError(code));
      }
    };
    const req = deps.request(url, {
      method,
      agent: false,
      rejectUnauthorized: true,
      ...(isIP(host) ? {} : { servername: host }),
      lookup: (_hostname, options, callback) => {
        if (typeof options === 'object' && options.all) callback(null, [selected]);
        else callback(null, selected.address, selected.family);
      },
      signal,
      maxHeaderSize: 16 * 1024,
      headers: safeHeaders,
    }, response => {
      const rawStatus = response.statusCode || 502;
      const status = rawStatus >= 200 && rawStatus <= 599 ? rawStatus : 502;
      if (status < 200 || status >= 300) {
        settled = true;
        response.destroy();
        resolve({ status, headers: response.headers as Record<string, string | string[] | undefined>, stream: response });
        return;
      }
      if (settled) {
        response.destroy();
        return;
      }
      settled = true;
      resolve({ status, headers: response.headers as Record<string, string | string[] | undefined>, stream: response });
    });
    req.on('socket', socket => {
      socket.on('connect', () => { if (diagnostics) diagnostics.tcp = 'passed'; });
      socket.on('secureConnect', () => { if (diagnostics) diagnostics.tls = 'passed'; });
    });
    req.on('error', error => {
      if (diagnostics) {
        const code = (error as NodeJS.ErrnoException).code;
        diagnostics.reason = signal.aborted
          ? 'CONNECTION_TIMEOUT'
          : ['CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'SELF_SIGNED_CERT_IN_CHAIN'].includes(code || '')
            ? 'TLS_CERTIFICATE_INVALID'
            : 'TCP_OR_PROVIDER_UNAVAILABLE';
      }
      fail('ORIGIN_UNREACHABLE');
    });
    req.end();
  }).catch(error => {
    if (error instanceof ProviderTransportError) throw error;
    throw new ProviderTransportError('ORIGIN_UNREACHABLE');
  });
}
