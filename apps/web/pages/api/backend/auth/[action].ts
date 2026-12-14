import type { NextApiRequest, NextApiResponse } from 'next';
import { serialize } from 'cookie';

/**
 * POST /api/backend/auth/register
 * POST /api/backend/auth/login
 * POST /api/backend/auth/logout
 *
 * Bridges the frontend to the backend JWT auth API.
 * Stores access + refresh tokens in httpOnly cookies (never exposed to JS).
 * Returns only non-sensitive user data to the browser.
 */
const API_URL = process.env.API_INTERNAL_URL || 'http://localhost:3000';

const COOKIE_NAME_ACCESS = 'cp_access';
const COOKIE_NAME_REFRESH = 'cp_refresh';
const COOKIE_MAX_AGE_ACCESS = 15 * 60; // 15 min (matches JWT_ACCESS_TTL)
const COOKIE_MAX_AGE_REFRESH = 7 * 24 * 60 * 60; // 7 days (matches JWT_REFRESH_TTL)

function appendCookie(res: NextApiResponse, name: string, value: string, maxAge: number) {
  const cookie = serialize(name, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge,
  });
  const existing = res.getHeader('Set-Cookie');
  if (existing) {
    const arr = Array.isArray(existing) ? [...existing.map(String), cookie] : [String(existing), cookie];
    res.setHeader('Set-Cookie', arr as string[]);
  } else {
    res.setHeader('Set-Cookie', cookie);
  }
}

function clearCookie(res: NextApiResponse, name: string) {
  const cookie = serialize(name, '', { httpOnly: true, path: '/', maxAge: 0 });
  const existing = res.getHeader('Set-Cookie');
  if (existing) {
    const arr = Array.isArray(existing) ? [...existing.map(String), cookie] : [String(existing), cookie];
    res.setHeader('Set-Cookie', arr as string[]);
  } else {
    res.setHeader('Set-Cookie', cookie);
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  }

  const action = req.query.action as string;
  if (!['register', 'login', 'logout'].includes(action)) {
    return res.status(400).json({ error: 'INVALID_ACTION' });
  }

  const body = req.body || {};

  try {
    if (action === 'logout') {
      // Forward logout to backend, clear cookies
      const refreshToken = req.cookies?.[COOKIE_NAME_REFRESH] || body.refresh_token;
      if (refreshToken) {
        try {
          await fetch(`${API_URL}/api/auth/logout`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: refreshToken }),
            signal: AbortSignal.timeout(5000),
          });
        } catch { /* best-effort — clear cookies regardless */ }
      }
      clearCookie(res, COOKIE_NAME_ACCESS);
      clearCookie(res, COOKIE_NAME_REFRESH);
      return res.status(200).json({ success: true });
    }

    // register or login
    const endpoint = action === 'register' ? '/api/auth/register' : '/api/auth/login';

    const payload: Record<string, string> = { email: body.email, password: body.password };
    if (action === 'register') {
      if (body.name) payload.name = body.name;
      if (body.phone) payload.phone = body.phone;
      if (body.profileId) payload.profileId = body.profileId;
    }

    if (!payload.email || !payload.password) {
      return res.status(400).json({ error: 'EMAIL_AND_PASSWORD_REQUIRED' });
    }

    const response = await fetch(`${API_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    });

    const data = await response.json();

    if (!response.ok) {
      // Pass through the error status and message (without internal details)
      const status = response.status === 401 ? 401 : response.status === 409 ? 409 : 400;
      return res.status(status).json({ error: data.message || 'AUTH_FAILED' });
    }

    // Set tokens in httpOnly cookies
    if (data.accessToken) {
      appendCookie(res, COOKIE_NAME_ACCESS, data.accessToken, COOKIE_MAX_AGE_ACCESS);
    }
    if (data.refreshToken) {
      appendCookie(res, COOKIE_NAME_REFRESH, data.refreshToken, COOKIE_MAX_AGE_REFRESH);
    }

    // Return only non-sensitive user data
    return res.status(response.status).json({
      user: data.user ? { id: data.user.id, email: data.user.email, phone: data.user.phone } : null,
    });
  } catch {
    return res.status(503).json({ error: 'BACKEND_UNAVAILABLE' });
  }
}
