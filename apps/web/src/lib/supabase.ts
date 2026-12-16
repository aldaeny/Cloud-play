import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Browser-only Supabase client for the free Cloud Play account.
 * The publishable/anon key is safe to expose in the browser; every table is
 * protected by row-level security so a signed-in user can only read/write
 * their own favorites and watch progress.
 *
 * Two configuration paths reach the browser:
 *   · build time — the usual NEXT_PUBLIC_ envs, inlined by Next as normal;
 *   · run time   — the server renders window.CLOUDPLAY_ACCOUNTS from its own
 *     environment (a host that only injects envs at container start, where no
 *     rebuild should be needed to connect a free Supabase project).
 */
type RuntimeAccounts = { url?: string; anonKey?: string } | undefined;

const runtime: RuntimeAccounts =
  typeof window === 'undefined'
    ? undefined
    : (window as unknown as { CLOUDPLAY_ACCOUNTS?: RuntimeAccounts }).CLOUDPLAY_ACCOUNTS;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || runtime?.url || '';
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || runtime?.anonKey || '';

export const accountsConfigured = Boolean(url && anonKey);

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!accountsConfigured || typeof window === 'undefined') return null;
  if (!client) {
    client = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'sb-cloudplay-auth',
      },
    });
  }
  return client;
}

/** The server copies its runtime envs into the page before any bundle runs. */
export function accountsRuntimeScript(): string {
  const payload = {
    // Bracket access is deliberate: Next inlines process.env.NEXT_PUBLIC_* at
    // build time, which would freeze the container's runtime values out.
    url: process.env['NEXT_PUBLIC_SUPABASE_URL'] || '',
    anonKey: process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] || '',
  };
  return `window.CLOUDPLAY_ACCOUNTS=${JSON.stringify(payload)};`;
}