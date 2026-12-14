import {
  shapeCategory, shapeLiveStream, shapeVodStream, shapeSeries, shapeSeriesInfo,
  shapeVodInfo, shapeShortEpg, shapeAccountInfo, authFailure,
} from './xtream-shapers';

describe('Xtream response shapers', () => {
  it('shapeCategory maps id/name/parent', () => {
    expect(shapeCategory({ id: 'cat-1', name: 'News' })).toEqual({
      category_id: 'cat-1', category_name: 'News', parent_id: 0,
    });
    expect(shapeCategory({ id: 'cat-2', name: 'Sports', parentId: '1' }).parent_id).toBe(1);
  });

  it('shapeLiveStream produces a live stream object', () => {
    const s = shapeLiveStream(
      { id: 'ch-1', name: 'CNN', categoryId: 'cat-1', logo: 'https://x/cnn.png', epgChannelId: 'cnn', added: '2026-01-01' },
      1,
    );
    expect(s.stream_type).toBe('live');
    expect(s.stream_id).toBe('ch-1');
    expect(s.stream_icon).toBe('https://x/cnn.png');
    expect(s.epg_channel_id).toBe('cnn');
    expect(s.category_id).toBe('cat-1');
    expect(s.num).toBe(1);
  });

  it('shapeVodStream clamps rating and defaults container', () => {
    const s = shapeVodStream({ id: 't-1', name: 'Matrix', categoryId: 'm', rating: 4.5, containerExtension: 'mkv' }, 2);
    expect(s.stream_type).toBe('movie');
    expect(s.container_extension).toBe('mkv');
    expect(s.rating_5based).toBeLessThanOrEqual(5);
    const s2 = shapeVodStream({ id: 't-2', name: 'NoExt' }, 3);
    expect(s2.container_extension).toBe('mp4');
  });

  it('shapeSeries joins genres and maps ids', () => {
    const s = shapeSeries({ id: 's-1', name: 'Show', genre: ['Drama', 'Thriller'], releaseYear: 2024, rating: 4 }, 5);
    expect(s.series_id).toBe('s-1');
    expect(s.genre).toBe('Drama, Thriller');
    expect(s.releaseDate).toBe('2024');
  });

  it('shapeSeriesInfo groups episodes by season and sorts seasons', () => {
    const info = shapeSeriesInfo(
      { id: 's-1', name: 'Show', cover: 'https://x/cover.png', genre: ['Drama'] },
      [{ number: 2 }, { number: 1, name: 'First' }],
      [
        { id: 'e1', number: 1, title: 'Pilot', seasonNumber: 1 },
        { id: 'e2', number: 2, title: 'Ep2', seasonNumber: 1 },
        { id: 'e3', number: 1, title: 'S2E1', seasonNumber: 2 },
      ],
    );
    expect(info.seasons.map(s => s.season_number)).toEqual([1, 2]);
    expect(info.seasons[0].name).toBe('First');
    expect(Object.keys(info.episodes).sort()).toEqual(['1', '2']);
    expect(info.episodes['1'].map(e => e.id)).toEqual(['e1', 'e2']);
  });

  it('shapeVodInfo includes movie_data with playback_url', () => {
    const info = shapeVodInfo({ id: 't-1', name: 'Matrix', synopsis: 'A hacker...' }, 'https://srv/play');
    expect(info.movie_data.stream_id).toBe('t-1');
    expect(info.movie_data.playback_url).toBe('https://srv/play');
    expect(info.info.plot).toBe('A hacker...');
  });

  it('shapeShortEpg converts dates to unix stamps', () => {
    const start = new Date('2026-12-11T07:00:00.000Z');
    const stop = new Date('2026-12-11T07:30:00.000Z');
    const out = shapeShortEpg([{ id: 'p1', start, stop, title: 'News', description: 'desc' }]);
    expect(out.epg_listings[0].start).toBe(Math.floor(start.getTime() / 1000).toString());
    expect(out.epg_listings[0].title).toBe('News');
  });

  it('shapeAccountInfo never echoes the password', () => {
    const acct = { id: 'a', username: 'bob', status: 'active', maxConnections: 2, expiresAt: new Date('2027-01-01'), createdAt: new Date('2026-01-01'), activeCons: 1 };
    const info = shapeAccountInfo(acct, { url: 'srv.example', port: '8080', timezone: 'Asia/Baghdad' });
    expect(info.user_info.auth).toBe(1);
    expect(info.user_info.password).toBe('');
    expect(info.user_info.max_connections).toBe('2');
    expect(info.user_info.active_cons).toBe('1');
    expect(info.server_info.timezone).toBe('Asia/Baghdad');
  });

  it('authFailure returns auth:0', () => {
    expect(authFailure().user_info.auth).toBe(0);
  });
});
