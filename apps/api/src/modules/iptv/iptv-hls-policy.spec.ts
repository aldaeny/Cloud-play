import { validateIptvHls } from './iptv-hls-policy';

const base = new URL('http://provider.example/live/');

const master = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=1280000,RESOLUTION=1280x720,CODECS="avc1.42c01e"\nmedia.m3u8';
const media = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:6,News\nseg0.ts\n#EXTINF:6,Sports\nseg1.ts\n#EXT-X-ENDLIST';
const aesMedia = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x00000000000000000000000000000001\n#EXTINF:6,News\nseg0.ts\n#EXT-X-ENDLIST';

describe('IPTV HLS policy', () => {
  it('validates a master playlist', () => {
    expect(validateIptvHls(master, base)).toEqual({ result: 'reachable_and_hls_valid', kind: 'master' });
  });
  it('validates a media playlist', () => {
    expect(validateIptvHls(media, base)).toEqual({ result: 'reachable_and_hls_valid', kind: 'media' });
  });
  it('allows AES-128 envelope encryption (not DRM)', () => {
    expect(validateIptvHls(aesMedia, base).result).toBe('reachable_and_hls_valid');
  });
  it('allows METHOD=NONE reset', () => {
    const m = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:6,S\nseg0.ts';
    expect(validateIptvHls(m, base).result).toBe('reachable_and_hls_valid');
  });
  it('rejects SAMPLE-AES (Apple DRM)', () => {
    const m = aesMedia.replace('METHOD=AES-128', 'METHOD=SAMPLE-AES');
    expect(validateIptvHls(m, base).result).toBe('drm_protected');
  });
  it('rejects FairPlay key format', () => {
    const m = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:6,S\nseg0.ts';
    expect(validateIptvHls(m, base).result).toBe('drm_protected');
  });
  it('rejects Widevine key format', () => {
    const m = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain",KEYFORMAT="com.widevine.alpha"\n#EXTINF:6,S\nseg0.ts';
    expect(validateIptvHls(m, base).result).toBe('drm_protected');
  });
  it('rejects unknown encryption methods', () => {
    const m = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-KEY:METHOD=FOO-128,URI="key.bin"\n#EXTINF:6,S\nseg0.ts';
    expect(validateIptvHls(m, base).result).toBe('drm_protected');
  });
  it('rejects AES-128 without a URI (malformed)', () => {
    const m = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-KEY:METHOD=AES-128,IV=0x01\n#EXTINF:6,S\nseg0.ts';
    expect(validateIptvHls(m, base).result).toBe('malformed_playlist');
  });
  it('rejects URI= without quotes', () => {
    const m = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-KEY:METHOD=AES-128,URI=key.bin\n#EXTINF:6,S\nseg0.ts';
    expect(validateIptvHls(m, base).result).toBe('malformed_playlist');
  });
  it('rejects non-EXTM3U', () => {
    expect(validateIptvHls('not a playlist', base).result).toBe('malformed_playlist');
  });
  it('rejects cross-origin segments', () => {
    const m = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,S\nhttps://other.example/seg.ts';
    expect(validateIptvHls(m, base).result).toBe('malformed_playlist');
  });
  it('rejects too-large playlists', () => {
    expect(validateIptvHls('#EXTM3U\n' + 'x'.repeat(3 * 1024 * 1024), base).result).toBe('too_large');
  });
  it('rejects unsupported codecs', () => {
    const m = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="dvh1.05.01"\nmedia.m3u8';
    expect(validateIptvHls(m, base).result).toBe('unsupported_codec');
  });
});
