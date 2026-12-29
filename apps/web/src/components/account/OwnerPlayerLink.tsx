'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useNavigation } from '../navigation/NavigationProvider';
import { getSupabase } from '../../lib/supabase';
import { useAccount } from '../account/AccountProvider';

type Language = 'ar' | 'en';

/**
 * One-tap entry to the IPTV player, shown to every viewer the server lets in.
 *
 * The site runs with FREE_ACCESS on, so anonymous visitors see it too: the
 * answer is asked once per viewer and cached for the page session, so
 * navigating between sections does not re-ask the server.
 */
const decisions = new Map<string, boolean>();

export default function OwnerPlayerLink({ language }: { language: Language }) {
  const { user, loading } = useAccount();
  const navigation = useNavigation();
  const key = user?.id ?? 'guest';
  const [owner, setOwner] = useState(() => decisions.get(key) === true);

  useEffect(() => {
    if (loading) return;
    const cached = decisions.get(key);
    if (cached !== undefined) {
      Promise.resolve().then(() => setOwner(cached));
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const headers: Record<string, string> = {};
        try {
          const supabase = getSupabase();
          const { data } = await supabase!.auth.getSession();
          const token = data.session?.access_token;
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          // Public access needs no session.
        }
        const response = await fetch('/api/xtream/session', { cache: 'no-store', headers });
        const body = (await response.json()) as { owner?: boolean };
        const answer = body.owner === true;
        decisions.set(key, answer);
        if (!cancelled) setOwner(answer);
      } catch {
        // Stay hidden on any failure — this is an enhancement, never a blocker.
      }
    })();
    return () => { cancelled = true; };
  }, [key, loading]);

  if (navigation.pathname === '/my-tv') return null;

  const ar = language === 'ar';
  return (
    <Link href="/my-tv" className="owner-link">
      <span className="owner-link-mark" aria-hidden="true">▶</span>
      <span className="owner-link-text">
        <strong>{ar ? 'مشغل البث المباشر والأفلام' : 'IPTV Player & Cinema'}</strong>
        <small>{ar ? 'قنوات وأفلام ومسلسلات السيرفر المباشرة مجاناً' : 'Server channels, movies & series'}</small>
      </span>
      <span className="owner-link-arrow" aria-hidden="true">{ar ? '←' : '→'}</span>
    </Link>
  );
}
