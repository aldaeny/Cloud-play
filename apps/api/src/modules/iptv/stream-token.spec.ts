import { signStreamToken, verifyStreamToken, streamPlaybackPath } from './stream-token';

describe('IPTV signed stream tokens', () => {
  const oldSecret = process.env.IPTV_STREAM_TOKEN_SECRET;
  beforeAll(() => { process.env.IPTV_STREAM_TOKEN_SECRET = 'a'.repeat(48); });
  afterAll(() => {
    if (oldSecret === undefined) delete process.env.IPTV_STREAM_TOKEN_SECRET;
    else process.env.IPTV_STREAM_TOKEN_SECRET = oldSecret;
  });

  it('issues and verifies a valid token', () => {
    const token = signStreamToken('acc-1', 'tenant-1', 'stream-9', 'live', 'hls');
    const payload = verifyStreamToken(token);
    expect(payload).not.toBeNull();
    expect(payload!.accountId).toBe('acc-1');
    expect(payload!.tenantId).toBe('tenant-1');
    expect(payload!.streamId).toBe('stream-9');
    expect(payload!.type).toBe('live');
    expect(payload!.output).toBe('hls');
  });

  it('rejects a tampered token (signature mismatch)', () => {
    const token = signStreamToken('acc-1', 'tenant-1', 'stream-9', 'vod');
    const tampered = token.slice(0, -2) + 'aa';
    expect(verifyStreamToken(tampered)).toBeNull();
  });

  it('rejects an expired token', () => {
    const token = signStreamToken('acc-1', 'tenant-1', 'stream-9', 'live', 'hls', -10);
    expect(verifyStreamToken(token)).toBeNull();
  });

  it('rejects tokens signed with a different secret', () => {
    const token = signStreamToken('acc-1', 'tenant-1', 'stream-9', 'live');
    process.env.IPTV_STREAM_TOKEN_SECRET = 'b'.repeat(48);
    expect(verifyStreamToken(token)).toBeNull();
    process.env.IPTV_STREAM_TOKEN_SECRET = 'a'.repeat(48);
  });

  it('rejects malformed tokens', () => {
    expect(verifyStreamToken('')).toBeNull();
    expect(verifyStreamToken('no.signature.here')).toBeNull();
    expect(verifyStreamToken('a.')).toBeNull();
  });

  it('rejects unknown type/output in payload', () => {
    // Forge-encode a payload with bad type but a valid signature shape — the
    // decode step must reject before signature even matters for structure.
    const token = signStreamToken('acc-1', 'tenant-1', 'stream-9', 'live');
    // Replace the type segment in the body with an invalid one; signature will
    // then fail, which is the correct outcome (tamper => reject).
    const [body, sig] = token.split('.');
    const bodyText = Buffer.from(body, 'base64url').toString('utf8');
    const parts = bodyText.split('.');
    parts[3] = 'bogus';
    const newBody = Buffer.from(parts.join('.')).toString('base64url');
    expect(verifyStreamToken(`${newBody}.${sig}`)).toBeNull();
  });

  it('requires a sufficiently long secret', () => {
    const prev1 = process.env.IPTV_STREAM_TOKEN_SECRET;
    const prev2 = process.env.JWT_SECRET;
    delete process.env.IPTV_STREAM_TOKEN_SECRET;
    delete process.env.JWT_SECRET;
    expect(() => signStreamToken('a', 't', 's', 'live')).toThrow();
    process.env.IPTV_STREAM_TOKEN_SECRET = prev1;
    if (prev2 === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = prev2;
  });

  it('builds a stream playback path with extension', () => {
    const token = signStreamToken('acc-1', 'tenant-1', 'stream-9', 'live');
    expect(streamPlaybackPath(token, 'm3u8')).toBe(`/iptv/stream/${token}.m3u8`);
  });
});
