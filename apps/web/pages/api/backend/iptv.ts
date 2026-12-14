import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * GET /api/backend/iptv?action=get_live_categories|get_live_streams|get_vod_streams|...
 *
 * Bridges the frontend to the backend NestJS Xtream-compatible API.
 * The backend serves real IPTV channels, VOD titles, and EPG via
 * player_api.php — this route forwards the request and returns the response.
 *
 * Auth: uses the IPTV account credentials (username/password) configured via
 * NEXT_PUBLIC_IPTV_USERNAME / NEXT_PUBLIC_IPTV_PASSWORD or passed as query params.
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
  const action = req.query.action as string;

  if (!action) {
    return res.status(400).json({ error: 'ACTION_REQUIRED' });
  }

  // Validate action to prevent injection
  const allowedActions = [
    'get_live_categories', 'get_live_streams', 'get_vod_streams',
    'get_vod_categories', 'get_series', 'get_series_categories',
    'get_vod_info', 'get_series_info', 'get_short_epg', 'get_simple_data_table',
  ];
  if (!allowedActions.includes(action)) {
    return res.status(400).json({ error: 'INVALID_ACTION' });
  }

  // Build the backend URL — player_api.php is at the server root (not /api)
  const params = new URLSearchParams({ username, password, action });
  // Forward category_id if present
  if (req.query.category_id) params.set('category_id', req.query.category_id as string);
  if (req.query.stream_id) params.set('stream_id', req.query.stream_id as string);
  if (req.query.vod_id) params.set('vod_id', req.query.vod_id as string);
  if (req.query.series_id) params.set('series_id', req.query.series_id as string);

  try {
    const response = await fetch(`${API_URL}/player_api.php?${params.toString()}`, {
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
      cache: 'no-store',
    });

    if (!response.ok) {
      return res.status(response.status === 401 ? 401 : 502).json({ error: response.status === 401 ? 'UNAUTHORIZED' : 'BACKEND_UNAVAILABLE' });
    }

    const data = await response.json();
    return res.status(200).json(data);
  } catch {
    return res.status(502).json({ error: 'BACKEND_UNAVAILABLE' });
  }
}
