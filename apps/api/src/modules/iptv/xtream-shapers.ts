/**
 * Pure shapers that convert Cloud Play domain rows into the documented
 * Xtream Codes `player_api.php` response structures. No DB, no I/O — every
 * function is a pure mapping, which makes them fully unit-testable with
 * synthetic accounts/channels/titles and lets the controller stay thin.
 *
 * Reference structures (compatible subset):
 *  - account auth → { user_info, server_info }
 *  - get_live_categories / get_vod_categories / get_series_categories → [{category_id, category_name, parent_id}]
 *  - get_live_streams → [{num, name, stream_type, stream_id, stream_icon, epg_channel_id, added, category_id, ...}]
 *  - get_vod_streams → [{num, name, stream_type, stream_id, stream_icon, rating, rating_5based, added, category_id, container_extension, ...}]
 *  - get_series → [{num, name, series_id, cover, plot, genre, releaseDate, rating, category_id, ...}]
 *  - get_series_info → { info, seasons, episodes }
 *  - get_vod_info → { info, movie_data }
 *  - get_short_epg → { epg_listings: [...] }
 *
 * IDs are passed through verbatim (UUIDs are accepted by modern clients); the
 * server never echoes provider credentials or upstream URLs here.
 */

export interface DomainCategory {
  id: string;
  name: string;
  parentId?: string | null;
}

export interface DomainLiveStream {
  id: string;
  name: string;
  categoryId?: string | null;
  logo?: string | null;
  epgChannelId?: string | null;
  added?: string | null;
}

export interface DomainVodStream {
  id: string;
  name: string;
  categoryId?: string | null;
  posterUrl?: string | null;
  rating?: number | null;
  ratingCount?: number | null;
  releaseYear?: number | null;
  added?: string | null;
  containerExtension?: string | null;
  synopsis?: string | null;
}

export interface DomainSeries {
  id: string;
  name: string;
  categoryId?: string | null;
  cover?: string | null;
  plot?: string | null;
  genre?: string[] | null;
  releaseYear?: number | null;
  rating?: number | null;
  cast?: string | null;
  director?: string | null;
  youtubeTrailer?: string | null;
  lastModified?: string | null;
}

export interface DomainSeason { number: number; name?: string; cover?: string | null; }
export interface DomainEpisode {
  id: string; number: number; title: string; containerExtension?: string | null;
  seasonNumber: number; plot?: string | null; durationSec?: number | null;
}

export interface DomainEpgProgram {
  id: string; start: Date; stop: Date; title: string; description?: string | null;
  category?: string | null; icon?: string | null;
}

export interface DomainAccount {
  id: string; username: string; status: string; maxConnections: number;
  expiresAt: Date | null; createdAt: Date; activeCons: number; isTrial?: boolean;
}

export interface ServerInfo {
  url: string; port: string; httpsPort?: string; protocol?: string; timezone: string;
}

const safe = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const addedStamp = (d?: Date | string | null): string =>
  d ? Math.floor(new Date(d).getTime() / 1000).toString() : Math.floor(Date.now() / 1000).toString();

export function shapeCategory(c: DomainCategory) {
  return {
    category_id: String(c.id),
    category_name: safe(c.name),
    parent_id: c.parentId ? Number(c.parentId) || 0 : 0,
  };
}

export function shapeLiveStream(s: DomainLiveStream, num: number) {
  return {
    num,
    name: safe(s.name),
    stream_type: 'live',
    stream_id: String(s.id),
    stream_icon: safe(s.logo),
    epg_channel_id: s.epgChannelId ? String(s.epgChannelId) : null,
    added: s.added ? addedStamp(s.added) : addedStamp(),
    category_id: s.categoryId ? String(s.categoryId) : null,
    custom_sid: '',
    tv_archive: 0,
    direct_source: 0,
    tv_archive_duration: 0,
  };
}

export function shapeVodStream(s: DomainVodStream, num: number) {
  const rating = typeof s.rating === 'number' && s.rating > 0 ? s.rating : 0;
  return {
    num,
    name: safe(s.name),
    stream_type: 'movie',
    stream_id: String(s.id),
    stream_icon: safe(s.posterUrl),
    rating: rating.toString(),
    rating_5based: Math.round(rating * 5) / 1 >= 0 ? Math.min(5, Math.round(rating * 5) / 1) : 0,
    added: s.added ? addedStamp(s.added) : addedStamp(),
    category_id: s.categoryId ? String(s.categoryId) : null,
    container_extension: safe(s.containerExtension, 'mp4'),
    custom_sid: '',
    direct_source: 0,
  };
}

export function shapeSeries(s: DomainSeries, num: number) {
  const rating = typeof s.rating === 'number' && s.rating > 0 ? s.rating : 0;
  return {
    num,
    name: safe(s.name),
    series_id: String(s.id),
    cover: safe(s.cover),
    plot: safe(s.plot),
    cast: safe(s.cast),
    director: safe(s.director),
    genre: Array.isArray(s.genre) ? s.genre.join(', ') : safe(s.genre),
    releaseDate: s.releaseYear ? String(s.releaseYear) : 'N/A',
    release_date: s.releaseYear ? String(s.releaseYear) : 'N/A',
    last_modified: s.lastModified ? addedStamp(s.lastModified) : addedStamp(),
    rating: rating.toString(),
    rating_5based: Math.min(5, Math.round(rating * 5) / 1),
    category_id: s.categoryId ? String(s.categoryId) : null,
    youtube_trailer: safe(s.youtubeTrailer),
    episode_run_time: '',
    category_ids: s.categoryId ? [String(s.categoryId)] : [],
  };
}

export function shapeSeriesInfo(
  series: DomainSeries,
  seasons: DomainSeason[],
  episodes: DomainEpisode[],
) {
  const rating = typeof series.rating === 'number' && series.rating > 0 ? series.rating : 0;
  const episodesBySeason: Record<string, Array<Record<string, unknown>>> = {};
  for (const ep of episodes) {
    const key = String(ep.seasonNumber);
    (episodesBySeason[key] ??= []).push({
      id: String(ep.id),
      episode_num: String(ep.number),
      title: safe(ep.title),
      container_extension: safe(ep.containerExtension, 'mp4'),
      info: { movie_image: safe(series.cover), plot: safe(ep.plot), duration_secs: ep.durationSec ?? 0 },
      season: ep.seasonNumber,
    });
  }
  return {
    info: {
      name: safe(series.name),
      cover: safe(series.cover),
      plot: safe(series.plot),
      cast: safe(series.cast),
      director: safe(series.director),
      genre: Array.isArray(series.genre) ? series.genre.join(', ') : safe(series.genre),
      releaseDate: series.releaseYear ? String(series.releaseYear) : 'N/A',
      rating: rating.toString(),
      rating_5based: Math.min(5, Math.round(rating * 5) / 1),
      youtube_trailer: safe(series.youtubeTrailer),
      episode_run_time: '',
      category_id: series.categoryId ? String(series.categoryId) : null,
    },
    seasons: seasons
      .slice()
      .sort((a, b) => a.number - b.number)
      .map(s => ({
        season_number: s.number,
        name: safe(s.name, `Season ${s.number}`),
        cover: safe(s.cover),
      })),
    episodes: episodesBySeason,
  };
}

export function shapeVodInfo(vod: DomainVodStream, playbackUrl?: string) {
  const rating = typeof vod.rating === 'number' && vod.rating > 0 ? vod.rating : 0;
  return {
    info: {
      movie_image: safe(vod.posterUrl),
      bitrate: 0,
      duration: '',
      rating: rating.toString(),
      rating_5based: Math.min(5, Math.round(rating * 5) / 1),
      releasedate: vod.releaseYear ? String(vod.releaseYear) : 'N/A',
      tmdb_id: '',
      youtube_trailer: '',
      plot: safe(vod.synopsis),
      cast: '',
      director: '',
      genre: '',
      container_extension: safe(vod.containerExtension, 'mp4'),
    },
    movie_data: {
      stream_id: String(vod.id),
      name: safe(vod.name),
      added: vod.added ? addedStamp(vod.added) : addedStamp(),
      category_id: vod.categoryId ? String(vod.categoryId) : null,
      container_extension: safe(vod.containerExtension, 'mp4'),
      direct_source: 0,
      playback_url: playbackUrl ?? null,
    },
  };
}

export function shapeShortEpg(programmes: DomainEpgProgram[]) {
  const toStamp = (d: Date) => Math.floor(d.getTime() / 1000).toString();
  return {
    epg_listings: programmes.map(p => ({
      id: String(p.id),
      start: toStamp(p.start),
      end: toStamp(p.stop),
      title: safe(p.title),
      description: safe(p.description),
      category: safe(p.category),
      programme_image: safe(p.icon),
    })),
  };
}

export function shapeAccountInfo(account: DomainAccount, server: ServerInfo) {
  const expDate = account.expiresAt
    ? Math.floor(account.expiresAt.getTime() / 1000).toString()
    : 'null';
  return {
    user_info: {
      username: safe(account.username),
      password: '', // never echoed
      message: account.status === 'active' ? '' : account.status,
      auth: 1,
      status: account.status === 'active' ? 'Active' : 'Banned',
      exp_date: expDate,
      is_trial: account.isTrial ? '1' : '0',
      active_cons: String(account.activeCons),
      created_at: Math.floor(account.createdAt.getTime() / 1000).toString(),
      max_connections: String(account.maxConnections),
      allowed_output_formats: ['m3u8', 'ts', 'rtmp'],
    },
    server_info: {
      url: safe(server.url),
      port: safe(server.port),
      https_port: safe(server.httpsPort, server.port),
      server_protocol: safe(server.protocol, 'http'),
      rtmp_port: '1935',
      timezone: safe(server.timezone, 'Asia/Baghdad'),
      timestamp_now: Math.floor(Date.now() / 1000),
      time_now: new Date().toISOString(),
    },
  };
}

/** The auth-failure body returned for bad credentials (auth:0). */
export function authFailure(message = 'Invalid credentials') {
  return { user_info: { auth: 0, status: 'Banned', message }, server_info: {} };
}
