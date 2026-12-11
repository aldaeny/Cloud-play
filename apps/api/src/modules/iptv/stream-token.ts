/**
 * Short-lived HMAC-signed playback tokens for IPTV stream URLs.
 *
 * Used by the Xtream-compatible `get.php` surface and the M3U playlist exporter
 * so that every live/VOD/series stream URL the server hands out is bound to a
 * specific account + stream + output format and expires quickly. Tokens are
 * stateless (no DB lookup required to validate) but the account/subscription
 * status is still re-checked on the manifest path.
 *
 * Design:
 *  - payload: `${accountId}.${streamId}.${type}.${output}.${issued}.${ttl}`
 *  - signature: HMAC-SHA256 with IPTV_STREAM_TOKEN_SECRET (>=32 bytes)
 *  - token = base64url(payload) + '.' + base64url(signature)
 *
 * This deliberately does NOT carry the upstream provider URL — that stays
 * server-side (encrypted in the DB) and is resolved only when the token is
 * validated, so a leaked token cannot be repurposed to learn the origin.
 */

import { createHmac, timingSafeEqual } from 'crypto';

export type StreamType = 'live' | 'vod' | 'series' | 'series_episode';
export type StreamOutput = 'hls' | 'ts' | 'mpegts';

export interface StreamTokenPayload {
  accountId: string;
  tenantId: string;
  streamId: string;
  type: StreamType;
  output: StreamOutput;
  issuedAt: number;
  ttlSec: number;
}

const B64 = 'base64url';

function secret(): string {
  const value = process.env.IPTV_STREAM_TOKEN_SECRET || process.env.JWT_SECRET;
  if (!value || value.length < 32) {
    throw new Error('IPTV_STREAM_TOKEN_SECRET (or JWT_SECRET) must be set to >=32 chars');
  }
  return value;
}

function encodePayload(p: StreamTokenPayload): string {
  return [p.accountId, p.tenantId, p.streamId, p.type, p.output, p.issuedAt, p.ttlSec].join('.');
}

function decodePayload(text: string): StreamTokenPayload | null {
  const parts = text.split('.');
  if (parts.length !== 7) return null;
  const [accountId, tenantId, streamId, type, output, issuedAt, ttlSec] = parts;
  const issued = Number(issuedAt);
  const ttl = Number(ttlSec);
  if (!Number.isSafeInteger(issued) || !Number.isSafeInteger(ttl) || ttl <= 0 || ttl > 24 * 3600) return null;
  if (!isStreamType(type) || !isStreamOutput(output)) return null;
  return { accountId, tenantId, streamId, type, output: output as StreamOutput, issuedAt: issued, ttlSec: ttl };
}

function isStreamType(v: string): v is StreamType {
  return v === 'live' || v === 'vod' || v === 'series' || v === 'series_episode';
}
function isStreamOutput(v: string): v is StreamOutput {
  return v === 'hls' || v === 'ts' || v === 'mpegts';
}

/** Issue a signed token. `ttlSec` defaults to 4 hours (env-configurable). */
export function signStreamToken(
  accountId: string,
  tenantId: string,
  streamId: string,
  type: StreamType,
  output: StreamOutput = 'hls',
  ttlSec?: number,
): string {
  const ttl = ttlSec ?? Number(process.env.IPTV_STREAM_TOKEN_TTL_HOURS || 4) * 3600;
  const payload: StreamTokenPayload = {
    accountId,
    tenantId,
    streamId,
    type,
    output,
    issuedAt: Math.floor(Date.now() / 1000),
    ttlSec: ttl,
  };
  const body = encodePayload(payload);
  const sig = createHmac('sha256', secret()).update(body).digest(B64);
  return `${Buffer.from(body).toString(B64)}.${sig}`;
}

/** Verify a token's signature, structure and expiry. Returns the payload or null. */
export function verifyStreamToken(token: string): StreamTokenPayload | null {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const sep = token.lastIndexOf('.');
  if (sep < 0) return null;
  const bodyB64 = token.slice(0, sep);
  const sig = token.slice(sep + 1);
  let body: string;
  try {
    body = Buffer.from(bodyB64, B64).toString('utf8');
  } catch {
    return null;
  }
  const expected = createHmac('sha256', secret()).update(body).digest(B64);
  const a = Buffer.from(sig, B64);
  const b = Buffer.from(expected, B64);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const payload = decodePayload(body);
  if (!payload) return null;
  const expiresAt = payload.issuedAt + payload.ttlSec;
  if (expiresAt <= Math.floor(Date.now() / 1000)) return null;
  return payload;
}

/** Build the relative playback URL a client should hit for a tokenized stream. */
export function streamPlaybackPath(token: string, ext: 'm3u8' | 'ts' | 'mp4' = 'm3u8'): string {
  return `/iptv/stream/${token}.${ext}`;
}
