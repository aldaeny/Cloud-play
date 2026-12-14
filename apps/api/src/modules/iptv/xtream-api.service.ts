/**
 * Xtream-compatible server API service.
 *
 * Implements the consumer-facing `player_api.php`, `get.php` and the EPG feed
 * for `xmltv.php`. Reads the unified catalog from existing Prisma models:
 *   - live  : ExternalChannel (+ ProviderGroup categories, ChannelSource URLs)
 *   - vod   : Title(MOVIE, PUBLISHED) (+ MediaAsset container extension)
 *   - series: Title(SERIES) (+ Season/Episode)
 *   - epg   : EPGChannel / EPGProgram
 *
 * Authentication is IPTVAccount-based (Xtream username/password, argon2id),
 * with concurrent-connection enforcement. Stream URLs are never returned to the
 * client: `get.php` issues a short-lived HMAC token and redirects to the secure
 * `/iptv/stream/:token` proxy, which re-resolves the (encrypted, server-side)
 * upstream URL and proxies bytes with HLS rewriting.
 */
import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../../prisma.service';
import { XtreamServersService } from '../admin/xtream-servers.service';
import { IptvAccountService, AuthenticatedAccount } from './iptv-account.service';
import { signStreamToken, verifyStreamToken, StreamType, StreamOutput } from './stream-token';
import {
  shapeCategory, shapeLiveStream, shapeVodStream, shapeSeries, shapeSeriesInfo,
  shapeVodInfo, shapeShortEpg, shapeAccountInfo,
  DomainCategory, DomainLiveStream, DomainVodStream, DomainSeries, DomainEpgProgram, ServerInfo,
} from './xtream-shapers';
import { currentProgram } from './epg-time';
import { serializeXmltv, XmltvDocument, XmltvProgramme } from './xmltv-parser';

const PUBLISHED = 'PUBLISHED';

@Injectable()
export class XtreamApiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: XtreamServersService,
    private readonly accounts: IptvAccountService,
  ) {}

  // ─── player_api.php ────────────────────────────────────────────────────────

  /** Dispatch a player_api.php request. Returns the JSON body + HTTP status. */
  async handlePlayerApi(account: AuthenticatedAccount, query: Record<string, string>, req: Request): Promise<{ status: number; body: unknown }> {
    const { action } = query;

    // No action → account info handshake.
    if (!action) {
      const activeCons = await this.accounts.activeConnectionCount(account.id);
      return { status: 200, body: shapeAccountInfo(
        { id: account.id, username: account.username, status: account.status,
          maxConnections: account.maxConnections, expiresAt: account.expiresAt,
          createdAt: new Date(0), activeCons },
        this.serverInfo(req),
      )};
    }

    // Every catalog action requires a live connection registration (enforces limits).
    if (action !== 'get_short_epg' && action !== 'get_simple_data_table') {
      const conn = await this.accounts.registerConnection(account, req);
      if (!conn) return { status: 200, body: { user_info: { auth: 1, status: 'Active', max_connections: account.maxConnections, active_cons: account.maxConnections, connection_error: 'max_connections_reached' }, server_info: {} } };
    }

    const tenantId = account.tenantId;
    const cat = query.category_id ?? undefined;

    switch (action) {
      case 'get_live_categories':
        return { status: 200, body: (await this.liveCategories(tenantId)).map(shapeCategory) };
      case 'get_live_streams':
        return { status: 200, body: (await this.liveStreams(tenantId, cat)).map((s, i) => shapeLiveStream(s, i + 1)) };
      case 'get_vod_categories':
        return { status: 200, body: (await this.vodCategories(tenantId)).map(shapeCategory) };
      case 'get_vod_streams':
        return { status: 200, body: (await this.vodStreams(tenantId, cat)).map((s, i) => shapeVodStream(s, i + 1)) };
      case 'get_series_categories':
        return { status: 200, body: (await this.seriesCategories(tenantId)).map(shapeCategory) };
      case 'get_series':
        return { status: 200, body: (await this.seriesList(tenantId, cat)).map((s, i) => shapeSeries(s, i + 1)) };
      case 'get_vod_info': {
        const info = await this.vodInfo(tenantId, query.vod_id);
        if (!info) return { status: 200, body: { info: {} } };
        return { status: 200, body: shapeVodInfo(info) };
      }
      case 'get_series_info': {
        const info = await this.seriesInfo(tenantId, query.series_id);
        if (!info) return { status: 200, body: { info: {}, seasons: [], episodes: {} } };
        return { status: 200, body: shapeSeriesInfo(info.series, info.seasons, info.episodes) };
      }
      case 'get_short_epg':
      case 'get_simple_data_table': {
        const programmes = await this.shortEpg(tenantId, query.stream_id);
        return { status: 200, body: shapeShortEpg(programmes) };
      }
      default:
        return { status: 200, body: [] };
    }
  }

  // ─── get.php ────────────────────────────────────────────────────────────────

  /** Resolve a stream request to a signed, proxied playback URL. */
  async handleGet(account: AuthenticatedAccount, query: Record<string, string>): Promise<{ status: number; location?: string; body?: unknown }> {
    const type = this.parseType(query.type);
    const output = this.parseOutput(query.output);
    // Xtream clients use either `id` or `stream_id` for get.php — accept both
    // for maximum player compatibility (TiviMate, IPTV Smarters, etc.).
    const streamId = query.id ?? query.stream_id;
    if (!streamId) return { status: 400, body: { error: 'STREAM_ID_REQUIRED' } };

    // Verify the stream exists and the account can access it (tenant-scoped).
    const exists = await this.streamExists(account.tenantId, streamId, type);
    if (!exists) return { status: 404, body: { error: 'STREAM_NOT_FOUND' } };

    const token = signStreamToken(account.id, account.tenantId, streamId, type, output);
    // HLS output always serves a manifest (.m3u8) — for both live and VOD.
    // TS output serves MPEG-TS (.ts). When no output is specified (defaults to
    // 'hls'), VOD serves .m3u8 (the HLS manifest from object storage); only
    // explicit non-HLS VOD requests get .mp4 for direct download.
    const ext = output === 'ts' ? 'ts' : 'm3u8';
    return { status: 302, location: `/iptv/stream/${token}.${ext}` };
  }

  // ─── xmltv.php ───────────────────────────────────────────────────────────────

  async handleXmltv(account: AuthenticatedAccount): Promise<{ status: number; body: string; contentType: string }> {
    const channels = await this.prisma.ePGChannel.findMany({
      where: { tenantId: account.tenantId },
      include: { programs: { orderBy: { start: 'asc' }, take: 2000 } },
    });
    const doc: XmltvDocument = {
      channels: channels.map(c => ({
        id: c.xmltvId,
        displayNames: [{ lang: c.lang || 'ar', value: c.displayName }],
        icon: c.icon ?? undefined,
      })),
      programmes: channels.flatMap(c =>
        c.programs.map<XmltvProgramme>(p => ({
          channel: c.xmltvId, start: p.start, stop: p.stop,
          titles: [{ lang: p.language || 'ar', value: p.title }],
          subTitles: p.subTitle ? [{ lang: 'en', value: p.subTitle }] : [],
          descriptions: p.desc ? [{ lang: 'en', value: p.desc }] : [],
          categories: p.category ? [{ lang: 'en', value: p.category }] : [],
          icon: p.icon ?? undefined,
        })),
      ),
    };
    return { status: 200, body: serializeXmltv(doc), contentType: 'application/xml' };
  }

  // ─── catalog reads ──────────────────────────────────────────────────────────

  async liveCategories(tenantId: string): Promise<DomainCategory[]> {
    const groups = await this.prisma.providerGroup.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, take: 500 });
    return groups.map(g => ({ id: g.id, name: g.name }));
  }

  async liveStreams(tenantId: string, categoryId?: string): Promise<DomainLiveStream[]> {
    const where = { tenantId, enabled: true, ...(categoryId ? { groupId: categoryId } : {}) };
    const rows = await this.prisma.externalChannel.findMany({
      where, orderBy: { name: 'asc' }, take: 5000,
      include: { sources: { where: { enabled: true }, orderBy: { priority: 'asc' }, take: 1, select: { serverId: true } } },
    });
    return rows.map(r => ({
      id: r.id, name: r.name, categoryId: r.groupId, logo: null,
      epgChannelId: null, added: r.createdAt?.toISOString(),
    }));
  }

  async vodCategories(tenantId: string): Promise<DomainCategory[]> {
    const rows = await this.prisma.title.findMany({
      where: { tenantId, kind: 'MOVIE', state: PUBLISHED }, select: { genres: true }, take: 5000,
    });
    const seen = new Map<string, string>();
    let i = 0;
    for (const g of rows.flatMap(r => r.genres)) {
      if (g && !seen.has(g)) { seen.set(g, `genre-${i++}`); }
    }
    return [...seen.entries()].map(([name, id]) => ({ id, name }));
  }

  async vodStreams(tenantId: string, categoryId?: string): Promise<DomainVodStream[]> {
    const genre = categoryId?.startsWith('genre-') ? categoryId.slice(6) : categoryId;
    const rows = await this.prisma.title.findMany({
      where: { tenantId, kind: 'MOVIE', state: PUBLISHED, ...(genre ? { genres: { has: genre } } : {}) },
      orderBy: { titleEn: 'asc' }, take: 5000,
      include: { mediaAssets: { take: 1, select: { sourceKey: true } } },
    });
    return rows.map(r => ({
      id: r.id, name: r.titleEn || r.titleAr, categoryId: r.genres[0] ? `genre-${r.genres.indexOf(r.genres[0])}` : null,
      posterUrl: r.posterUrl, rating: r.ratingAverage, ratingCount: r.ratingCount,
      releaseYear: r.releaseYear, added: r.createdAt?.toISOString(),
      containerExtension: this.extFromKey(r.mediaAssets[0]?.sourceKey), synopsis: r.synopsisEn || r.synopsisAr,
    }));
  }

  async seriesCategories(tenantId: string): Promise<DomainCategory[]> {
    const rows = await this.prisma.title.findMany({
      where: { tenantId, kind: 'SERIES', state: PUBLISHED }, select: { genres: true }, take: 5000,
    });
    const seen = new Map<string, string>(); let i = 0;
    for (const g of rows.flatMap(r => r.genres)) if (g && !seen.has(g)) seen.set(g, `sgenre-${i++}`);
    return [...seen.entries()].map(([name, id]) => ({ id, name }));
  }

  async seriesList(tenantId: string, categoryId?: string): Promise<DomainSeries[]> {
    const genre = categoryId?.startsWith('sgenre-') ? categoryId.slice(7) : categoryId;
    const rows = await this.prisma.title.findMany({
      where: { tenantId, kind: 'SERIES', state: PUBLISHED, ...(genre ? { genres: { has: genre } } : {}) },
      orderBy: { titleEn: 'asc' }, take: 5000,
    });
    return rows.map(r => ({
      id: r.id, name: r.titleEn || r.titleAr, categoryId: r.genres[0] ?? null,
      cover: r.posterUrl, plot: r.synopsisEn || r.synopsisAr, genre: r.genres,
      releaseYear: r.releaseYear, rating: r.ratingAverage, lastModified: r.createdAt?.toISOString(),
    }));
  }

  async seriesInfo(tenantId: string, seriesId: string) {
    const title = await this.prisma.title.findFirst({ where: { id: seriesId, tenantId, kind: 'SERIES' } });
    if (!title) return null;
    const seasons = await this.prisma.season.findMany({
      where: { titleId: seriesId }, orderBy: { number: 'asc' },
      include: { episodes: { where: { state: PUBLISHED }, orderBy: { number: 'asc' }, take: 1000 } },
    });
    const episodes = seasons.flatMap(s =>
      s.episodes.map(e => ({
        id: e.id, number: e.number, title: e.titleEn || e.titleAr, seasonNumber: s.number,
        plot: title.synopsisEn || title.synopsisAr, durationSec: e.runtimeSec ?? 0,
      })),
    );
    return {
      series: {
        id: title.id, name: title.titleEn || title.titleAr, cover: title.posterUrl,
        plot: title.synopsisEn || title.synopsisAr, genre: title.genres,
        releaseYear: title.releaseYear, rating: title.ratingAverage, categoryId: title.genres[0] ?? null,
      } as DomainSeries,
      seasons: seasons.map(s => ({ number: s.number, name: `Season ${s.number}` })),
      episodes,
    };
  }

  async vodInfo(tenantId: string, vodId: string) {
    const title = await this.prisma.title.findFirst({
      where: { id: vodId, tenantId, kind: 'MOVIE' },
      include: { mediaAssets: { take: 1, select: { sourceKey: true } } },
    });
    if (!title) return null;
    return {
      id: title.id, name: title.titleEn || title.titleAr, posterUrl: title.posterUrl,
      rating: title.ratingAverage, releaseYear: title.releaseYear, added: title.createdAt?.toISOString(),
      containerExtension: this.extFromKey(title.mediaAssets[0]?.sourceKey),
      synopsis: title.synopsisEn || title.synopsisAr, categoryId: title.genres[0] ?? null,
    } as DomainVodStream;
  }

  async shortEpg(tenantId: string, streamId: string): Promise<DomainEpgProgram[]> {
    // streamId is a live channel id; map to EPGChannel via xmltvId convention
    // (operator sets EPGChannel.xmltvId = channel id during sync).
    const channel = await this.prisma.ePGChannel.findFirst({
      where: { tenantId, xmltvId: streamId },
      include: { programs: { orderBy: { start: 'asc' }, take: 500 } },
    });
    if (!channel) return [];
    const now = new Date();
    const cur = currentProgram(now, channel.programs.map(p => ({ start: p.start, stop: p.stop, title: p.title })));
    const idx = cur ? channel.programs.findIndex(p => p.id === (cur as { id?: string }).id) : -1;
    const window = idx >= 0 ? channel.programs.slice(idx, idx + 10) : channel.programs.slice(0, 10);
    return window.map(p => ({
      id: p.id, start: p.start, stop: p.stop, title: p.title,
      description: p.desc ?? undefined, category: p.category ?? undefined, icon: p.icon ?? undefined,
    }));
  }

  // ─── stream existence + proxy support ───────────────────────────────────────

  private async streamExists(tenantId: string, streamId: string, type: StreamType): Promise<boolean> {
    if (type === 'live') {
      const c = await this.prisma.externalChannel.findFirst({ where: { id: streamId, tenantId }, select: { id: true } });
      return !!c;
    }
    const kind = type === 'series' || type === 'series_episode' ? 'SERIES' : 'MOVIE';
    const t = await this.prisma.title.findFirst({ where: { id: streamId, tenantId, kind }, select: { id: true } });
    return !!t;
  }

  /**
   * Resolve the upstream URL for a stream (server-side only). Used by the proxy.
   * Live: decrypt the active ChannelSource's ExternalServer endpoint.
   * VOD/series: return the MediaAsset HLS key (object storage path).
   */
  async resolveUpstream(tenantId: string, streamId: string, type: StreamType): Promise<{ url: string; kind: 'live' | 'vod' } | null> {
    if (type === 'live') {
      const channel = await this.prisma.externalChannel.findFirst({
        where: { id: streamId, tenantId }, include: { sources: { where: { enabled: true }, orderBy: { priority: 'asc' }, take: 1, include: { server: { select: { endpointEncrypted: true } } } } },
      });
      const src = channel?.sources[0];
      if (!src?.server?.endpointEncrypted) return null;
      try {
        return { url: this.vault.decryptSecret(src.server.endpointEncrypted), kind: 'live' };
      } catch {
        // Endpoint credential is malformed or undecryptable — cannot resolve upstream.
        return null;
      }
    }
    const title = await this.prisma.title.findFirst({
      where: { id: streamId, tenantId }, include: { mediaAssets: { take: 1, select: { hlsManifestKey: true, sourceKey: true } } },
    });
    const asset = title?.mediaAssets[0];
    if (!asset) return null;
    return { url: asset.hlsManifestKey || asset.sourceKey, kind: 'vod' };
  }

  // ─── helpers ────────────────────────────────────────────────────────────────

  serverInfo(req: Request): ServerInfo {
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || process.env.IPTV_SERVER_URL || 'localhost';
    const [url, port = '8080'] = String(host).split(':');
    return { url, port, httpsPort: port, protocol: req.protocol || 'http', timezone: process.env.EPG_TIMEZONE || 'Asia/Baghdad' };
  }

  private parseType(v?: string): StreamType {
    if (v === 'vod' || v === 'movie') return 'vod';
    if (v === 'series') return 'series';
    if (v === 'series_episode') return 'series_episode';
    return 'live';
  }
  private parseOutput(v?: string): StreamOutput {
    if (v === 'ts' || v === 'mpegts') return 'ts';
    return 'hls';
  }
  private extFromKey(key?: string | null): string | null {
    if (!key) return null;
    const m = /\.([a-z0-9]{2,4})$/i.exec(key);
    return m ? m[1].toLowerCase() : null;
  }
}

export { verifyStreamToken };
