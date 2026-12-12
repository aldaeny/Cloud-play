import type { NextApiRequest, NextApiResponse } from 'next';
import { serialize } from 'cookie';

/**
 * GET /api/backend/auth/session
 * POST /api/backend/auth/refresh
 *
 * GET: Returns current user info by forwarding the access token to the backend.
 * POST: Refreshes the access token using the refresh token cookie.
 */
const API_URL = process.env.API_INTERNAL_URL || 'http://localhost:3000';
const COOKIE_NAME_ACCESS = 'cp_access';
const COOKIE_NAME_REFRESH = 'cp_refresh';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const accessToken = req.cookies?.[COOKIE_NAME_ACCESS];
  const refreshToken = req.cookies?.[COOKIE_NAME_REFRESH];

  if (req.method === 'GET') {
    // Check if we have a token
    if (!accessToken) {
      return res.status(200).json({ user: null });
    }

    // Try to get user info from the backend profiles endpoint
    try {
      const response = await fetch(`${API_URL}/api/profiles`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });

      if (response.ok) {
        const profiles = await response.json();
        // Decode the JWT to get user info (without exposing the token)
        const parts = accessToken.split('.');
        if (parts.length === 3) {
          try {
            const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
            return res.status(200).json({
              user: { id: payload.sub, email: payload.email || null, profiles },
            });
          } catch { /* fall through */ }
        }
      }

      // If the access token is expired, try refreshing
      if (response.status === 401 && refreshToken) {
        return refreshTokens(req, res, refreshToken);
      }

      return res.status(200).json({ user: null });
    } catch {
      return res.status(200).json({ user: null });
    }
  }

  if (req.method === 'POST') {
    // Refresh endpoint
    if (!refreshToken) {
      return res.status(401).json({ error: 'NO_REFRESH_TOKEN' });
    }
    return refreshTokens(req, res, refreshToken);
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
}

async function refreshTokens(req: NextApiRequest, res: NextApiResponse, refreshToken: string) {
  try {
    const response = await fetch(`${API_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });

    if (!response.ok) {
      // Clear cookies if refresh fails
      res.setHeader('Set-Cookie', [
        serialize(COOKIE_NAME_ACCESS, '', { httpOnly: true, path: '/', maxAge: 0 }),
        serialize(COOKIE_NAME_REFRESH, '', { httpOnly: true, path: '/', maxAge: 0 }),
      ]);
      return res.status(401).json({ user: null });
    }

    const data = await response.json();

    if (data.accessToken) {
      res.setHeader('Set-Cookie', serialize(COOKIE_NAME_ACCESS, data.accessToken, {
        httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 15 * 60,
      }));
    }

    // Decode user from the new token
    const parts = data.accessToken?.split('.');
    if (parts?.length === 3) {
      try {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
        return res.status(200).json({ user: { id: payload.sub, email: payload.email || null } });
      } catch { /* fall through */ }
    }

    return res.status(200).json({ user: null });
  } catch {
    return res.status(503).json({ error: 'BACKEND_UNAVAILABLE' });
  }
}
