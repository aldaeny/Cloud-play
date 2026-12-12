import type { NextApiRequest, NextApiResponse } from 'next';
import { serialize } from 'cookie';

/**
 * POST /api/backend/admin/auth/login
 * POST /api/backend/admin/auth/logout
 * GET  /api/backend/admin/auth/session
 *
 * Admin auth bridge — stores admin access token in httpOnly cookie.
 */
const API_URL = process.env.API_INTERNAL_URL || 'http://localhost:3000';
const COOKIE_NAME_ADMIN = 'cp_admin';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const action = req.query.action as string;

  if (req.method === 'GET' && action === 'session') {
    const token = req.cookies?.[COOKIE_NAME_ADMIN];
    if (!token) return res.status(200).json({ admin: null });
    try {
      const parts = token.split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
        if (payload.tokenType === 'admin' && payload.exp * 1000 > Date.now()) {
          return res.status(200).json({ admin: { id: payload.sub } });
        }
      }
    } catch { /* fall through */ }
    return res.status(200).json({ admin: null });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  }

  if (action === 'logout') {
    res.setHeader('Set-Cookie', serialize(COOKIE_NAME_ADMIN, '', { httpOnly: true, path: '/', maxAge: 0 }));
    return res.status(200).json({ success: true });
  }

  if (action !== 'login') {
    return res.status(400).json({ error: 'INVALID_ACTION' });
  }

  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'EMAIL_AND_PASSWORD_REQUIRED' });
  }

  try {
    const response = await fetch(`${API_URL}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    });

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status === 401 ? 401 : 400).json({ error: data.message || 'AUTH_FAILED' });
    }

    res.setHeader('Set-Cookie', serialize(COOKIE_NAME_ADMIN, data.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: data.expiresIn || 900,
    }));

    return res.status(200).json({ admin: { id: data.staff?.id } });
  } catch {
    return res.status(503).json({ error: 'BACKEND_UNAVAILABLE' });
  }
}
