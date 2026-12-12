import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * GET  /api/backend/progress          — get user's viewing progress
 * PUT  /api/backend/progress          — update viewing progress
 *
 * Bridges to the backend playback API using the user's JWT cookie.
 */
const API_URL = process.env.API_INTERNAL_URL || 'http://localhost:3000';
const COOKIE_NAME_ACCESS = 'cp_access';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const token = req.cookies?.[COOKIE_NAME_ACCESS];
  if (!token) {
    return res.status(401).json({ error: 'AUTH_REQUIRED' });
  }

  try {
    if (req.method === 'GET') {
      const r = await fetch(`${API_URL}/api/playback/me/progress`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      const data = await r.json();
      if (!r.ok) return res.status(r.status).json(data);
      return res.status(200).json(data);
    }

    if (req.method === 'PUT') {
      const body = req.body || {};
      if (!body.titleId || body.positionSec === undefined) {
        return res.status(400).json({ error: 'TITLE_ID_AND_POSITION_REQUIRED' });
      }
      const r = await fetch(`${API_URL}/api/playback/me/progress`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titleId: body.titleId,
          episodeId: body.episodeId,
          profileId: body.profileId,
          positionSec: Math.max(0, Math.floor(body.positionSec)),
          durationSec: body.durationSec ? Math.floor(body.durationSec) : undefined,
          completed: body.completed ?? false,
        }),
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      const data = await r.json();
      if (!r.ok) return res.status(r.status).json(data);
      return res.status(r.status).json(data);
    }

    res.setHeader('Allow', 'GET, PUT');
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  } catch {
    return res.status(503).json({ error: 'BACKEND_UNAVAILABLE' });
  }
}
