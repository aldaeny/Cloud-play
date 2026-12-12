import type { NextApiRequest, NextApiResponse } from 'next';
import { serialize } from 'cookie';

/**
 * GET  /api/backend/admin/sources        — list M3U sources
 * POST /api/backend/admin/sources        — create M3U source (provider)
 * POST /api/backend/admin/sources/sync   — sync a source
 *
 * Admin-guarded bridge to the backend IPTV admin controller.
 * Uses the admin JWT cookie for authorization.
 */
const API_URL = process.env.API_INTERNAL_URL || 'http://localhost:3000';
const COOKIE_NAME_ADMIN = 'cp_admin';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const token = req.cookies?.[COOKIE_NAME_ADMIN];
  if (!token) {
    return res.status(401).json({ error: 'ADMIN_AUTH_REQUIRED' });
  }

  const path = req.query.path as string[] | undefined;
  const subPath = path ? path.join('/') : '';

  try {
    if (req.method === 'GET') {
      // List sources
      const r = await fetch(`${API_URL}/api/iptv/admin/m3u`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      const data = await r.json();
      if (!r.ok) return res.status(r.status).json(data);
      return res.status(200).json(data);
    }

    if (req.method === 'POST') {
      // Create M3U source or sync
      const body = req.body || {};
      const url = subPath === 'sync'
        ? `${API_URL}/api/iptv/admin/sources/sync`
        : `${API_URL}/api/iptv/admin/m3u`;
      const r = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
        redirect: 'error',
      });
      const data = await r.json();
      if (!r.ok) return res.status(r.status).json(data);
      return res.status(r.status).json(data);
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  } catch {
    return res.status(503).json({ error: 'BACKEND_UNAVAILABLE' });
  }
}
