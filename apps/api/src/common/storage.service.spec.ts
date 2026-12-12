import { StorageService } from './storage.service';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * Integration test for the local filesystem storage backend.
 *
 * Exercises upload/download/delete/stream/objectExists/checkConnectivity
 * against a real temp directory — no mocks. Validates path traversal
 * prevention and Range request support for VOD seeking.
 */
describe('StorageService local filesystem backend (real I/O)', () => {
  let dir: string;
  let env: NodeJS.ProcessEnv;
  let service: StorageService;

  beforeEach(() => {
    env = { ...process.env };
    dir = mkdtempSync(join(tmpdir(), 'cp-storage-test-'));
    process.env.STORAGE_MODE = 'local';
    process.env.STORAGE_LOCAL_DIR = dir;
    process.env.STORAGE_ACCESS_KEY = '';
    process.env.STORAGE_SECRET_KEY = '';
    service = new StorageService();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    for (const k of ['STORAGE_MODE', 'STORAGE_LOCAL_DIR', 'STORAGE_ACCESS_KEY', 'STORAGE_SECRET_KEY']) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
  });

  it('reports local mode when STORAGE_MODE=local', () => {
    expect(service.isLocalMode()).toBe(true);
  });

  it('auto-detects local mode when S3 credentials are absent', () => {
    delete process.env.STORAGE_MODE;
    expect(service.isLocalMode()).toBe(true);
  });

  it('uses S3 mode when credentials are present and mode is not local', () => {
    process.env.STORAGE_MODE = 's3';
    process.env.STORAGE_ACCESS_KEY = 'minioadmin';
    process.env.STORAGE_SECRET_KEY = 'minioadmin';
    expect(service.isLocalMode()).toBe(false);
  });

  it('uploads and downloads a binary buffer round-trip', async () => {
    const payload = Buffer.from('Hello Cloud Play local storage!');
    await service.uploadFile('videos/clip1/source.mp4', payload, 'video/mp4');
    const downloaded = await service.downloadFile('videos/clip1/source.mp4');
    expect(downloaded.equals(payload)).toBe(true);
  });

  it('preserves nested directory creation on upload', async () => {
    const payload = Buffer.from('nested');
    await service.uploadFile('a/b/c/deep.json', payload, 'application/json');
    expect(existsSync(join(dir, 'a/b/c/deep.json'))).toBe(true);
  });

  it('detects existing objects', async () => {
    await service.uploadFile('exists.txt', Buffer.from('yes'), 'text/plain');
    expect(await service.objectExists('exists.txt')).toBe(true);
    expect(await service.objectExists('missing.txt')).toBe(false);
  });

  it('deletes objects', async () => {
    await service.uploadFile('doomed.txt', Buffer.from('bye'), 'text/plain');
    expect(await service.objectExists('doomed.txt')).toBe(true);
    await service.deleteObject('doomed.txt');
    expect(await service.objectExists('doomed.txt')).toBe(false);
  });

  it('throws OBJECT_NOT_FOUND when downloading missing object', async () => {
    await expect(service.downloadFile('nope.bin')).rejects.toThrow('OBJECT_NOT_FOUND');
  });

  it('throws OBJECT_NOT_FOUND when streaming missing object', async () => {
    await expect(service.streamObject('nope.bin')).rejects.toThrow('OBJECT_NOT_FOUND');
  });

  it('blocks path traversal attempts', async () => {
    await expect(service.uploadFile('../../etc/evil', Buffer.from('x'), 'text/plain')).rejects.toThrow('PATH_TRAVERSAL_BLOCKED');
    await expect(service.downloadFile('../../etc/passwd')).rejects.toThrow('PATH_TRAVERSAL_BLOCKED');
    await expect(service.deleteObject('../../../root/.ssh/id_rsa')).rejects.toThrow('PATH_TRAVERSAL_BLOCKED');
  });

  it('streams a full file without Range header (200)', async () => {
    const payload = Buffer.from('0123456789ABCDEF');
    await service.uploadFile('stream-full.bin', payload, 'application/octet-stream');
    const result = await service.streamObject('stream-full.bin');
    expect(result.status).toBe(200);
    expect(result.headers['content-length']).toBe(payload.length);
    expect(result.headers['accept-ranges']).toBe('bytes');
    const chunks: Buffer[] = [];
    for await (const c of result.body) chunks.push(Buffer.from(c));
    expect(Buffer.concat(chunks).equals(payload)).toBe(true);
  });

  it('streams a partial range (206 Partial Content)', async () => {
    const payload = Buffer.from('0123456789ABCDEF');
    await service.uploadFile('stream-range.bin', payload, 'application/octet-stream');
    const result = await service.streamObject('stream-range.bin', 'bytes=4-7');
    expect(result.status).toBe(206);
    expect(result.headers['content-length']).toBe(4);
    expect(result.headers['content-range']).toBe('bytes 4-7/16');
    const chunks: Buffer[] = [];
    for await (const c of result.body) chunks.push(Buffer.from(c));
    expect(Buffer.concat(chunks).equals(payload.subarray(4, 8))).toBe(true);
  });

  it('streams a suffix range from offset to end', async () => {
    const payload = Buffer.from('0123456789ABCDEF');
    await service.uploadFile('stream-suffix.bin', payload, 'application/octet-stream');
    const result = await service.streamObject('stream-suffix.bin', 'bytes=8-');
    expect(result.status).toBe(206);
    expect(result.headers['content-length']).toBe(8);
    expect(result.headers['content-range']).toBe('bytes 8-15/16');
    const chunks: Buffer[] = [];
    for await (const c of result.body) chunks.push(Buffer.from(c));
    expect(Buffer.concat(chunks).equals(payload.subarray(8))).toBe(true);
  });

  it('respects downloadBounded size limit', async () => {
    await service.uploadFile('big.bin', Buffer.alloc(2048, 0x41), 'application/octet-stream');
    await expect(service.downloadBounded('big.bin', 1024)).rejects.toThrow('OBJECT_TOO_LARGE');
    const ok = await service.downloadBounded('big.bin', 4096);
    expect(ok.length).toBe(2048);
  });

  it('returns presigned upload/download as relative API paths in local mode', async () => {
    const up = await service.getPresignedUploadUrl('media/clip.mp4', 'video/mp4');
    expect(up.uploadUrl).toBe('/api/media/local-upload/media%2Fclip.mp4');
    expect(up.objectKey).toBe('media/clip.mp4');
    const dl = await service.getPresignedDownloadUrl('media/clip.mp4');
    expect(dl.downloadUrl).toBe('/api/media/local-download/media%2Fclip.mp4');
  });

  it('reports connectivity when the local directory is writable', async () => {
    expect(await service.checkConnectivity()).toBe(true);
  });

  it('guesses content types from extension', async () => {
    await service.uploadFile('manifest.m3u8', Buffer.from('#EXTM3U'), 'application/octet-stream');
    const result = await service.streamObject('manifest.m3u8');
    expect(result.headers['content-type']).toBe('application/vnd.apple.mpegurl');
    // Drain the stream so the file handle is released before afterEach cleanup.
    result.body.resume();
    await new Promise<void>(resolve => result.body.on('end', resolve));
  });
});
