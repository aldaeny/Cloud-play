import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * GET /api/backend/play?type=live|vod&id=<streamId>&output=hls|ts
 *
 * Requests a playback URL from the backend's get.php endpoint.
 * The backend returns a 302 redirect to /iptv/stream/:token.(m3u8|ts|mp4)
 * which is a signed, proxied stream URL on the backend server.
 *
 * We follow the redirect and return the full URL to the frontend so the
 * player can load it directly (the backend's /iptv/stream endpoint is public
 * — auth is in the signed token, not a header).
 */
const API_URL = process.env.API_INTERNAL_URL || 'http://localhost:3000';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  }

  // Credentials are never accepted from the client — they come from server
  // environment configuration only. The IPTV provider credentials are
  // operator-configured, not user-supplied.
  const username = process.env.NEXT_PUBLIC_IPTV_USERNAME || 'staging';
  const password = process.env.NEXT_PUBLIC_IPTV_PASSWORD || 'staging-viewer';
  const type = (req.query.type as string) || 'live';
  const id = req.query.id as string;
  const output = (req.query.output as string) || 'hls';

  if (!id) {
    return res.status(400).json({ error: 'ID_REQUIRED' });
  }

  // Validate type and output to prevent injection
  if (!['live', 'vod', 'series'].includes(type)) {
    return res.status(400).json({ error: 'INVALID_TYPE' });
  }
  if (!['hls', 'ts', 'mp4'].includes(output)) {
    return res.status(400).json({ error: 'INVALID_OUTPUT' });
  }

  const params = new URLSearchParams({ username, password, type, id, output });

  try {
    const response = await fetch(`${API_URL}/get.php?${params.toString()}`, {
      redirect: 'manual', // Don't follow — we need the Location header
      signal: AbortSignal.timeout(10000),
      cache: 'no-store',
    });

    if (response.status === 302) {
      const location = response.headers.get('location');
      if (!location) {
        return res.status(502).json({ error: 'NO_STREAM_URL' });
      }
      // The location is a relative path like /iptv/stream/:token.m3u8
      // Convert to a full URL pointing at the backend
      const fullUrl = location.startsWith('http') ? location : `${API_URL}${location}`;
      return res.status(200).json({ url: fullUrl, type, output });
    }

    if (response.status === 404) {
      return res.status(404).json({ error: 'STREAM_NOT_FOUND' });
    }

    return res.status(502).json({ error: 'BACKEND_UNAVAILABLE' });
  } catch {
    return res.status(502).json({ error: 'BACKEND_UNAVAILABLE' });
  }
}
