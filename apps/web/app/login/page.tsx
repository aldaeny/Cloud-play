'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LogIn, UserPlus, LogOut, Loader2 } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { getPrefsSnapshot, SERVER_PREFS, subscribePrefs } from '../../src/lib/preferences';

type AuthUser = { id: string; email: string | null } | null;
type Mode = 'login' | 'register';

export default function LoginPage() {
  const prefs = useSyncExternalStore(subscribePrefs, getPrefsSnapshot, () => SERVER_PREFS);
  const ar = prefs.language === 'ar';
  const router = useRouter();

  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [user, setUser] = useState<AuthUser>(null);
  const [sessionLoading, setSessionLoading] = useState(true);

  // Check current session
  useEffect(() => {
    fetch('/api/backend/auth/session')
      .then(r => r.json())
      .then(data => { setUser(data.user); setSessionLoading(false); })
      .catch(() => setSessionLoading(false));
  }, []);

  useEffect(() => {
    document.title = `${ar ? 'تسجيل الدخول' : 'Login'} | Cloud Play`;
  }, [ar]);

  const submit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const body: Record<string, string> = { email, password };
      if (mode === 'register' && name) body.name = name;

      const res = await fetch(`/api/backend/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await res.json();

      if (!res.ok) {
        const msg = data.error === 'EMAIL_AND_PASSWORD_REQUIRED'
          ? (ar ? 'البريد الإلكتروني وكلمة المرور مطلوبان' : 'Email and password are required')
          : data.error === 'AUTH_FAILED'
          ? (ar ? 'البريد أو كلمة المرور غير صحيحة' : 'Invalid email or password')
          : data.error === 'Email is already registered'
          ? (ar ? 'البريد مسجل مسبقاً' : 'Email already registered')
          : (ar ? 'حدث خطأ' : 'An error occurred');
        setError(msg);
        setLoading(false);
        return;
      }

      // Success — fetch the session to get user info
      const sessionRes = await fetch('/api/backend/auth/session');
      const sessionData = await sessionRes.json();
      setUser(sessionData.user);
      setLoading(false);

      // Redirect to dashboard
      router.push('/dashboard');
    } catch {
      setError(ar ? 'تعذر الاتصال بالخادم' : 'Could not connect to server');
      setLoading(false);
    }
  }, [email, password, name, mode, ar, router]);

  const logout = useCallback(async () => {
    await fetch('/api/backend/auth/logout', { method: 'POST' });
    setUser(null);
  }, []);

  if (sessionLoading) {
    return <div className="login-page shell"><div className="login-loading"><Loader2 className="animate-spin" size={24} /></div></div>;
  }

  // If already logged in, show profile + logout
  if (user) {
    return (
      <main className="login-page shell">
        <div className="login-card">
          <h1>{ar ? 'مرحباً' : 'Welcome'}</h1>
          <p className="login-email">{user.email}</p>
          <div className="login-actions">
            <Link href="/dashboard" className="login-button primary">{ar ? 'لوحة التحكم' : 'Dashboard'}</Link>
            <button type="button" className="login-button" onClick={logout}>
              <LogOut size={16} /> {ar ? 'تسجيل الخروج' : 'Sign out'}
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="login-page shell">
      <div className="login-card">
        <h1>{mode === 'login' ? (ar ? 'تسجيل الدخول' : 'Sign in') : (ar ? 'إنشاء حساب' : 'Create account')}</h1>

        {/* Mode toggle */}
        <div className="login-mode-tabs">
          <button
            type="button"
            className={mode === 'login' ? 'active' : ''}
            onClick={() => { setMode('login'); setError(''); }}
          >
            <LogIn size={16} /> {ar ? 'دخول' : 'Sign in'}
          </button>
          <button
            type="button"
            className={mode === 'register' ? 'active' : ''}
            onClick={() => { setMode('register'); setError(''); }}
          >
            <UserPlus size={16} /> {ar ? 'حساب جديد' : 'Register'}
          </button>
        </div>

        <form onSubmit={submit} className="login-form">
          {mode === 'register' && (
            <div className="login-field">
              <label htmlFor="name">{ar ? 'الاسم' : 'Name'}</label>
              <input
                id="name"
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder={ar ? 'اسمك' : 'Your name'}
                autoComplete="name"
              />
            </div>
          )}
          <div className="login-field">
            <label htmlFor="email">{ar ? 'البريد الإلكتروني' : 'Email'}</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder={ar ? 'example@mail.com' : 'example@mail.com'}
              required
              autoComplete="email"
              dir="ltr"
            />
          </div>
          <div className="login-field">
            <label htmlFor="password">{ar ? 'كلمة المرور' : 'Password'}</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              dir="ltr"
              minLength={6}
            />
          </div>

          {error && <div className="login-error" role="alert">{error}</div>}

          <button type="submit" className="login-button primary" disabled={loading}>
            {loading ? <Loader2 size={16} className="animate-spin" /> : (mode === 'login' ? <LogIn size={16} /> : <UserPlus size={16} />)}
            {mode === 'login' ? (ar ? 'دخول' : 'Sign in') : (ar ? 'إنشاء حساب' : 'Create account')}
          </button>
        </form>

        <Link href="/" className="login-back">{ar ? 'العودة للرئيسية' : 'Back to home'}</Link>
      </div>
    </main>
  );
}
