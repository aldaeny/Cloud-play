'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Play, Tv, Film, Search, RotateCcw, X, ArrowLeft } from 'lucide-react';
import { VideoPlayer } from '../../src/components/player/VideoPlayer';
import { useSyncExternalStore } from 'react';
import { getPrefsSnapshot, SERVER_PREFS, subscribePrefs } from '../../src/lib/preferences';

type BackendChannel = {
  num: number;
  name: string;
  stream_id: string;
  stream_icon?: string;
  category_id?: string;
  epg_channel_id?: string | null;
};

type BackendCategory = {
  category_id: string;
  category_name: string;
  parent_id: number;
};

type BackendVod = {
  num: number;
  name: string;
  stream_id: string;
  stream_icon?: string;
  category_id?: string;
  rating?: number;
  released_date?: string;
  container_extension?: string;
  direct_source?: string;
};

type PlayState = { url: string; title: string; type: 'hls' | 'mp4'; isLive: boolean } | null;

export default function DashboardPage() {
  const prefs = useSyncExternalStore(subscribePrefs, getPrefsSnapshot, () => SERVER_PREFS);
  const ar = prefs.language === 'ar';

  const [channels, setChannels] = useState<BackendChannel[]>([]);
  const [categories, setCategories] = useState<BackendCategory[]>([]);
  const [vodTitles, setVodTitles] = useState<BackendVod[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('all');
  const [playing, setPlaying] = useState<PlayState>(null);
  const [playLoading, setPlayLoading] = useState(false);
  const [playError, setPlayError] = useState('');

  // Fetch channels, categories, and VOD from the backend API
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    Promise.all([
      fetch('/api/backend/iptv?action=get_live_categories', { signal: controller.signal }).then(r => r.json()),
      fetch('/api/backend/iptv?action=get_live_streams', { signal: controller.signal }).then(r => r.json()),
      fetch('/api/backend/iptv?action=get_vod_streams', { signal: controller.signal }).then(r => r.json()),
    ]).then(([cats, streams, vod]) => {
      if (controller.signal.aborted) return;
      setCategories(Array.isArray(cats) ? cats : []);
      setChannels(Array.isArray(streams) ? streams : []);
      setVodTitles(Array.isArray(vod) ? vod : []);
      setLoading(false);
    }).catch(() => {
      if (!controller.signal.aborted) { setFailed(true); setLoading(false); }
    });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    document.title = `${ar ? 'لوحة التحكم' : 'Dashboard'} | Cloud Play`;
  }, [ar]);

  const requestPlayback = useCallback(async (id: string, type: 'live' | 'vod', name: string) => {
    setPlayLoading(true);
    setPlayError('');
    setPlaying(null);
    try {
      const res = await fetch(`/api/backend/play?type=${type}&id=${id}&output=hls`);
      const data = await res.json();
      if (!res.ok || !data.url) {
        setPlayError(data.error === 'STREAM_NOT_FOUND' ? (ar ? 'القناة غير متوفرة' : 'Stream not found') : (ar ? 'تعذر تشغيل البث' : 'Could not start playback'));
        setPlayLoading(false);
        return;
      }
      setPlaying({ url: data.url, title: name, type: 'hls', isLive: type === 'live' });
      setPlayLoading(false);
    } catch {
      setPlayError(ar ? 'خطأ في الاتصال بالخادم' : 'Connection error');
      setPlayLoading(false);
    }
  }, [ar]);

  const filteredChannels = search
    ? channels.filter(c => c.name.toLowerCase().includes(search.toLowerCase()))
    : activeCategory === 'all'
      ? channels
      : channels.filter(c => c.category_id === activeCategory);

  return (
    <main className="dashboard-page shell">
      {/* Header */}
      <div className="dashboard-header">
        <div>
          <h1>{ar ? 'لوحة التحكم' : 'Dashboard'}</h1>
          <p className="dashboard-subtitle">
            {ar ? `${channels.length} قناة · ${vodTitles.length} فيلم` : `${channels.length} channels · ${vodTitles.length} movies`}
          </p>
        </div>
        <Link href="/" className="dashboard-back-link">
          <ArrowLeft size={18} />
          {ar ? 'الرئيسية' : 'Home'}
        </Link>
      </div>

      {/* Player Modal */}
      {playing && (
        <div className="dashboard-player-overlay" role="dialog" aria-modal="true">
          <div className="dashboard-player-container">
            <div className="dashboard-player-header">
              <h2>{playing.title}</h2>
              <button type="button" onClick={() => setPlaying(null)} aria-label={ar ? 'إغلاق' : 'Close'}>
                <X size={24} />
              </button>
            </div>
            <VideoPlayer
              src={playing.url}
              type={playing.type}
              title={playing.title}
              isLive={playing.isLive}
              autoPlay={true}
              onError={(err) => setPlayError(err.message)}
            />
            {playError && <div className="dashboard-play-error" role="alert">{playError}</div>}
          </div>
        </div>
      )}

      {/* Loading state */}
      {playLoading && (
        <div className="dashboard-play-loading" role="status">
          {ar ? 'جاري تحضير البث...' : 'Loading stream...'}
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="dashboard-loading" role="status">
          <div className="dashboard-skeleton" />
          <div className="dashboard-skeleton" />
          <div className="dashboard-skeleton" />
        </div>
      ) : failed ? (
        <div className="dashboard-error" role="alert">
          <h2>{ar ? 'تعذر تحميل المحتوى' : 'Could not load content'}</h2>
          <p>{ar ? 'تحقق من اتصال الخادم.' : 'Check server connection.'}</p>
          <button type="button" className="dashboard-button primary" onClick={() => setAttempt(a => a + 1)}>
            <RotateCcw size={17} />
            {ar ? 'إعادة المحاولة' : 'Try again'}
          </button>
        </div>
      ) : (
        <>
          {/* Search bar */}
          <div className="dashboard-search-bar">
            <Search size={18} />
            <input
              type="search"
              placeholder={ar ? 'ابحث عن قناة...' : 'Search channels...'}
              value={search}
              onChange={e => setSearch(e.target.value)}
              aria-label={ar ? 'بحث' : 'Search'}
            />
          </div>

          {/* Category filter */}
          {categories.length > 0 && (
            <div className="dashboard-categories">
              <button
                className={`dashboard-cat-chip ${activeCategory === 'all' ? 'active' : ''}`}
                onClick={() => setActiveCategory('all')}
              >
                {ar ? 'الكل' : 'All'}
              </button>
              {categories.map(cat => (
                <button
                  key={cat.category_id}
                  className={`dashboard-cat-chip ${activeCategory === cat.category_id ? 'active' : ''}`}
                  onClick={() => setActiveCategory(cat.category_id)}
                >
                  {cat.category_name}
                </button>
              ))}
            </div>
          )}

          {/* Live TV section */}
          {filteredChannels.length > 0 && (
            <section className="dashboard-section">
              <div className="dashboard-section-head">
                <h2><Tv size={20} /> {ar ? 'البث المباشر' : 'Live TV'}</h2>
                <span className="dashboard-count">{filteredChannels.length} {ar ? 'قناة' : 'channels'}</span>
              </div>
              <div className="dashboard-grid">
                {filteredChannels.slice(0, 50).map(ch => (
                  <button
                    key={ch.stream_id}
                    className="dashboard-card"
                    onClick={() => requestPlayback(ch.stream_id, 'live', ch.name)}
                  >
                    {ch.stream_icon ? (
                      <img src={ch.stream_icon} alt="" className="dashboard-card-logo" loading="lazy" />
                    ) : (
                      <div className="dashboard-card-icon"><Tv size={28} /></div>
                    )}
                    <span className="dashboard-card-name">{ch.name}</span>
                    <span className="dashboard-card-play"><Play size={16} /></span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* VOD section */}
          {vodTitles.length > 0 && (
            <section className="dashboard-section">
              <div className="dashboard-section-head">
                <h2><Film size={20} /> {ar ? 'الأفلام' : 'Movies'}</h2>
                <span className="dashboard-count">{vodTitles.length} {ar ? 'فيلم' : 'movies'}</span>
              </div>
              <div className="dashboard-grid dashboard-grid-vod">
                {vodTitles.map(vod => (
                  <button
                    key={vod.stream_id}
                    className="dashboard-card dashboard-card-vod"
                    onClick={() => requestPlayback(vod.stream_id, 'vod', vod.name)}
                  >
                    {vod.stream_icon ? (
                      <img src={vod.stream_icon} alt="" className="dashboard-card-poster" loading="lazy" />
                    ) : (
                      <div className="dashboard-card-icon dashboard-card-icon-vod"><Film size={28} /></div>
                    )}
                    <span className="dashboard-card-name">{vod.name}</span>
                    {vod.rating ? <span className="dashboard-card-rating">★ {Number(vod.rating).toFixed(1)}</span> : null}
                    <span className="dashboard-card-play"><Play size={16} /></span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {filteredChannels.length === 0 && vodTitles.length === 0 && (
            <div className="dashboard-empty">
              <h2>{ar ? 'لا يوجد محتوى متاح' : 'No content available'}</h2>
              <p>{ar ? 'لم يتم العثور على قنوات أو أفلام.' : 'No channels or movies found.'}</p>
            </div>
          )}
        </>
      )}
    </main>
  );
}
