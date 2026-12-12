'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Plus, RefreshCw, Server, ShieldCheck, Trash2, LogOut } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { getPrefsSnapshot, SERVER_PREFS, subscribePrefs } from '../../src/lib/preferences';

type M3uSource = {
  id: string;
  name: string;
  url?: string;
  enabled: boolean;
  channelCount?: number;
  lastSyncedAt?: string | null;
};

export default function AdminPage() {
  const prefs = useSyncExternalStore(subscribePrefs, getPrefsSnapshot, () => SERVER_PREFS);
  const ar = prefs.language === 'ar';

  const [authed, setAuthed] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);

  const [sources, setSources] = useState<M3uSource[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newContent, setNewContent] = useState('');
  const [addError, setAddError] = useState('');
  const [addLoading, setAddLoading] = useState(false);
  const [syncing, setSyncing] = useState<string | null>(null);

  useEffect(() => {
    document.title = `${ar ? 'لوحة الإدارة' : 'Admin'} | Cloud Play`;
  }, [ar]);

  // Check admin session
  useEffect(() => {
    fetch('/api/backend/admin/auth/session')
      .then(r => r.json())
      .then(data => { setAuthed(!!data.admin); setCheckingSession(false); })
      .catch(() => setCheckingSession(false));
  }, []);

  // Load sources when authed
  const loadSources = useCallback(async () => {
    setSourcesLoading(true);
    try {
      const res = await fetch('/api/backend/admin/sources');
      const data = await res.json();
      if (Array.isArray(data)) setSources(data);
      else if (data.sources) setSources(data.sources);
    } catch { /* ignore */ }
    setSourcesLoading(false);
  }, []);

  useEffect(() => {
    if (!authed) return;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) loadSources(); });
    return () => { cancelled = true; };
  }, [authed, loadSources]);

  const adminLogin = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginLoading(true);
    setLoginError('');
    try {
      const res = await fetch('/api/backend/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoginError(ar ? 'بيانات الإدارة غير صحيحة' : 'Invalid admin credentials');
        setLoginLoading(false);
        return;
      }
      setAuthed(true);
      setLoginLoading(false);
    } catch {
      setLoginError(ar ? 'تعذر الاتصال' : 'Connection failed');
      setLoginLoading(false);
    }
  }, [email, password, ar]);

  const adminLogout = useCallback(async () => {
    await fetch('/api/backend/admin/auth/logout', { method: 'POST' });
    setAuthed(false);
    setSources([]);
  }, []);

  const addSource = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setAddLoading(true);
    setAddError('');
    try {
      const res = await fetch('/api/backend/admin/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName, url: newUrl || undefined, content: newContent || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAddError(data.message || data.error || (ar ? 'فشل الإضافة' : 'Failed to add'));
        setAddLoading(false);
        return;
      }
      setShowAddForm(false);
      setNewName('');
      setNewUrl('');
      setNewContent('');
      setAddLoading(false);
      loadSources();
    } catch {
      setAddError(ar ? 'تعذر الاتصال' : 'Connection failed');
      setAddLoading(false);
    }
  }, [newName, newUrl, newContent, ar, loadSources]);

  const syncSource = useCallback(async (sourceId: string) => {
    setSyncing(sourceId);
    try {
      await fetch('/api/backend/admin/sources/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'm3u', sourceId }),
      });
      loadSources();
    } catch { /* ignore */ }
    setSyncing(null);
  }, [loadSources]);

  if (checkingSession) {
    return <div className="admin-page shell"><div className="admin-loading"><Loader2 className="animate-spin" size={24} /></div></div>;
  }

  if (!authed) {
    return (
      <main className="admin-page shell">
        <div className="admin-login-card">
          <div className="admin-login-header">
            <ShieldCheck size={32} />
            <h1>{ar ? 'لوحة الإدارة' : 'Admin Dashboard'}</h1>
          </div>
          <form onSubmit={adminLogin} className="login-form">
            <div className="login-field">
              <label htmlFor="admin-email">{ar ? 'بريد الإدارة' : 'Admin email'}</label>
              <input id="admin-email" type="email" value={email} onChange={e => setEmail(e.target.value)}
                required dir="ltr" autoComplete="email" />
            </div>
            <div className="login-field">
              <label htmlFor="admin-pass">{ar ? 'كلمة المرور' : 'Password'}</label>
              <input id="admin-pass" type="password" value={password} onChange={e => setPassword(e.target.value)}
                required dir="ltr" autoComplete="current-password" />
            </div>
            {loginError && <div className="login-error" role="alert">{loginError}</div>}
            <button type="submit" className="login-button primary" disabled={loginLoading}>
              {loginLoading ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
              {ar ? 'دخول' : 'Sign in'}
            </button>
          </form>
          <Link href="/" className="login-back">{ar ? 'العودة للرئيسية' : 'Back to home'}</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="admin-page shell">
      <div className="admin-header">
        <div>
          <h1>{ar ? 'إدارة مزودي IPTV' : 'IPTV Provider Management'}</h1>
          <p className="admin-subtitle">{sources.length} {ar ? 'مزود' : 'sources'}</p>
        </div>
        <div className="admin-header-actions">
          <button className="login-button primary admin-add-btn" onClick={() => setShowAddForm(s => !s)}>
            <Plus size={16} /> {ar ? 'إضافة مزود' : 'Add provider'}
          </button>
          <button className="login-button" onClick={adminLogout}>
            <LogOut size={16} /> {ar ? 'خروج' : 'Sign out'}
          </button>
        </div>
      </div>

      {showAddForm && (
        <div className="admin-add-form">
          <h2>{ar ? 'إضافة مزود M3U جديد' : 'Add New M3U Provider'}</h2>
          <form onSubmit={addSource} className="login-form">
            <div className="login-field">
              <label>{ar ? 'الاسم' : 'Name'}</label>
              <input type="text" value={newName} onChange={e => setNewName(e.target.value)}
                placeholder={ar ? 'اسم المزود' : 'Provider name'} required />
            </div>
            <div className="login-field">
              <label>{ar ? 'رابط M3U (اختياري)' : 'M3U URL (optional)'}</label>
              <input type="url" value={newUrl} onChange={e => setNewUrl(e.target.value)}
                placeholder="https://..." dir="ltr" />
            </div>
            <div className="login-field">
              <label>{ar ? 'محتوى M3U (اختياري)' : 'M3U content (optional)'}</label>
              <textarea value={newContent} onChange={e => setNewContent(e.target.value)}
                placeholder="#EXTM3U..." dir="ltr" rows={4} />
            </div>
            {addError && <div className="login-error" role="alert">{addError}</div>}
            <button type="submit" className="login-button primary" disabled={addLoading}>
              {addLoading ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
              {ar ? 'إضافة' : 'Add'}
            </button>
          </form>
        </div>
      )}

      {sourcesLoading ? (
        <div className="admin-loading"><Loader2 className="animate-spin" size={24} /></div>
      ) : sources.length === 0 ? (
        <div className="admin-empty">
          <Server size={48} />
          <p>{ar ? 'لا يوجد مزودون بعد. أضف مزوداً للبدء.' : 'No providers yet. Add one to get started.'}</p>
        </div>
      ) : (
        <div className="admin-sources-list">
          {sources.map(src => (
            <div key={src.id} className="admin-source-card">
              <div className="admin-source-info">
                <Server size={20} />
                <div>
                  <h3>{src.name}</h3>
                  {src.url && <p className="admin-source-url" dir="ltr">{src.url}</p>}
                  <div className="admin-source-meta">
                    {src.channelCount !== undefined && <span>{src.channelCount} {ar ? 'قناة' : 'channels'}</span>}
                    {src.lastSyncedAt && <span>{ar ? 'آخر مزامنة' : 'Last sync'}: {new Date(src.lastSyncedAt).toLocaleDateString()}</span>}
                  </div>
                </div>
              </div>
              <div className="admin-source-actions">
                <button className="admin-icon-btn" onClick={() => syncSource(src.id)} disabled={syncing === src.id}>
                  {syncing === src.id ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
