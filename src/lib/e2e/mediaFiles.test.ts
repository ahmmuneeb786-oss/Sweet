import { beforeAll, describe, expect, it, vi } from 'vitest';
import { initCrypto, toHex, utf8 } from '../crypto';
import { paddedPlainSize } from '../crypto/padme';
import { MEDIA_HEADER_BYTES, PIECE_BYTES } from '../crypto/media';
import { isCryptoError } from '../crypto/errors';

vi.mock('../supabase', () => ({ supabase: {}, supabaseUrl: 'https://p.supabase.co', supabaseAnonKey: 'anon-key' }));

import {
  LOCKED_MEDIA_MAX_REAL_BYTES,
  MediaTooBigError,
  assertSendableSize,
  downloadAndUnlock,
  lockAndUpload,
  makeMediaRef,
  newFileIds,
  normalizeMime,
  previewDataUrl,
  previewSize,
  readPhotoInfo,
  safeDownloadName,
  streamLockedFile,
  yieldEveryFor,
} from './mediaFiles';

beforeAll(initCrypto);

/** A fake storage: remembers uploads, says "already exists" on a second upload of the same path. */
function fakeStorage(opts: { failUpload?: string } = {}) {
  const files = new Map<string, { blob: Blob; contentType?: string }>();
  const api = {
    from(bucket: string) {
      return {
        async upload(path: string, body: Blob, o?: { contentType?: string; upsert?: boolean }) {
          if (bucket !== 'locked-media') return { data: null, error: { message: 'wrong bucket' } };
          if (opts.failUpload) return { data: null, error: { message: opts.failUpload } };
          if (files.has(path)) return { data: null, error: { message: 'The resource already exists', statusCode: '409' } };
          files.set(path, { blob: body, contentType: o?.contentType });
          return { data: { path }, error: null };
        },
        async download(path: string) {
          const f = files.get(path);
          return f ? { data: f.blob, error: null } : { data: null, error: { message: 'Object not found' } };
        },
      };
    },
  };
  return { api, files };
}

const CHAT = '11111111-1111-4111-8111-111111111111_22222222-2222-4222-8222-222222222222';
const photo = (n: number) => new Blob([Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 0xff)], { type: 'image/jpeg' });
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

describe('send and open a locked photo', () => {
  it('round-trips, with the real type and size', async () => {
    const { api } = fakeStorage();
    const ids = newFileIds();
    const file = photo(150_000);
    const ref = await lockAndUpload(file, ids, { chatId: CHAT, mime: 'image/jpeg', width: 800, height: 600, preview: 'AAEC', storage: api });
    expect(ref).toMatchObject({ path: `${CHAT}/${ids.fileIdHex}`, key: ids.key, size: 150_000, mime: 'image/jpeg', width: 800, height: 600, preview: 'AAEC' });
    const back = await downloadAndUnlock(ref, { storage: api });
    expect(back.type).toBe('image/jpeg');
    expect(toHex(await bytesOf(back))).toBe(toHex(await bytesOf(file)));
  });

  it('the server gets only locked bytes: private name, plain content type, a size class', async () => {
    const { api, files } = fakeStorage();
    const marker = utf8('SWEET-PHOTO-MARKER-0123456789');
    const ids = newFileIds();
    await lockAndUpload(new Blob([marker]), ids, { chatId: CHAT, mime: 'image/png', storage: api });
    const [[path, f]] = [...files];
    expect(path).toBe(`${CHAT}/${ids.fileIdHex}`); // only the chat id + a random name: no user id, no real name, no extension
    expect(f.contentType).toBe('application/octet-stream');
    expect(toHex(await bytesOf(f.blob))).not.toContain(toHex(marker));
    const plain = paddedPlainSize(8 + marker.length);
    expect(f.blob.size).toBe(MEDIA_HEADER_BYTES + plain + 16 * Math.ceil(plain / PIECE_BYTES));
  });

  it('a retry with the same ids makes the identical file; "already exists" counts as done', async () => {
    const { api, files } = fakeStorage();
    const ids = newFileIds();
    const file = photo(70_000);
    const a = await lockAndUpload(file, ids, { chatId: CHAT, mime: 'image/jpeg', storage: api });
    const first = toHex(await bytesOf([...files.values()][0].blob));
    const b = await lockAndUpload(file, ids, { chatId: CHAT, mime: 'image/jpeg', storage: api }); // would be 409
    expect(b).toEqual(a);
    expect(files.size).toBe(1);
    expect(toHex(await bytesOf([...files.values()][0].blob))).toBe(first);
  });

  it('two different photos never share an id or key', () => {
    const a = newFileIds();
    const b = newFileIds();
    expect(a.fileIdHex).not.toBe(b.fileIdHex);
    expect(a.key).not.toBe(b.key);
    expect(a.fileIdHex).toMatch(/^[0-9a-f]{32}$/);
    expect(a.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('a real upload error is passed on (not hidden)', async () => {
    const { api } = fakeStorage({ failUpload: 'new row violates row-level security policy' });
    await expect(lockAndUpload(photo(100), newFileIds(), { chatId: CHAT, mime: 'image/jpeg', storage: api })).rejects.toThrow(/row-level security/);
  });

  it('refuses a file over the 44 MB limit before doing any work', async () => {
    expect(() => assertSendableSize(LOCKED_MEDIA_MAX_REAL_BYTES)).not.toThrow();
    expect(() => assertSendableSize(LOCKED_MEDIA_MAX_REAL_BYTES + 1)).toThrow(MediaTooBigError);
    const { api } = fakeStorage();
    const huge = { size: LOCKED_MEDIA_MAX_REAL_BYTES + 1 } as unknown as Blob;
    await expect(lockAndUpload(huge, newFileIds(), { chatId: CHAT, mime: 'video/mp4', storage: api })).rejects.toThrow(MediaTooBigError);
  });
});

describe('opening goes wrong = an error, never a wrong picture', () => {
  async function stored() {
    const { api, files } = fakeStorage();
    const ids = newFileIds();
    const ref = await lockAndUpload(photo(90_000), ids, { chatId: CHAT, mime: 'image/jpeg', storage: api });
    return { api, files, ref };
  }

  it('wrong key', async () => {
    const { api, ref } = await stored();
    const bad = { ...ref, key: newFileIds().key };
    await expect(downloadAndUnlock(bad, { storage: api })).rejects.toSatisfy((e) => isCryptoError(e, 'MEDIA_CORRUPT'));
  });

  it('the stored file was changed', async () => {
    const { api, files, ref } = await stored();
    const f = files.get(ref.path)!;
    const raw = await bytesOf(f.blob);
    raw[MEDIA_HEADER_BYTES + 500] ^= 1;
    files.set(ref.path, { blob: new Blob([raw]) });
    await expect(downloadAndUnlock(ref, { storage: api })).rejects.toSatisfy((e) => isCryptoError(e, 'MEDIA_CORRUPT'));
  });

  it('the stored file was moved into another chat folder', async () => {
    const { api, files, ref } = await stored();
    const moved = { ...ref, path: `${CHAT}x/${ref.path.split('/')[1]}` };
    files.set(moved.path, files.get(ref.path)!);
    await expect(downloadAndUnlock(moved, { storage: api })).rejects.toSatisfy((e) => isCryptoError(e, 'MEDIA_CORRUPT'));
  });

  it('the size in the message does not match the file', async () => {
    const { api, ref } = await stored();
    await expect(downloadAndUnlock({ ...ref, size: ref.size + 1 }, { storage: api })).rejects.toSatisfy((e) => isCryptoError(e, 'MEDIA_CORRUPT'));
  });

  it('the file is missing on the server', async () => {
    const { api, ref } = await stored();
    await expect(downloadAndUnlock({ ...ref, path: `${CHAT}/${'0'.repeat(32)}` }, { storage: api })).rejects.toThrow(/not found/i);
  });
});

describe('preview + performance helpers', () => {
  it('preview size keeps the shape, longest side at most 32, never zero, never bigger than the photo', () => {
    expect(previewSize(4000, 3000)).toEqual({ w: 32, h: 24 });
    expect(previewSize(3000, 4000)).toEqual({ w: 24, h: 32 });
    expect(previewSize(10000, 10)).toEqual({ w: 32, h: 1 });
    expect(previewSize(20, 10)).toEqual({ w: 20, h: 10 });
    expect(previewSize(1, 1)).toEqual({ w: 1, h: 1 });
  });

  it('reading a photo never throws (no image support = just no preview)', async () => {
    expect(await readPhotoInfo(new Blob(['not an image']))).toEqual({});
  });

  it('preview data url', () => {
    expect(previewDataUrl('AAEC')).toBe('data:image/jpeg;base64,AAEC');
    expect(previewDataUrl(undefined)).toBeNull();
  });

  it('lock speed follows the performance level (low-end hands the screen back most often)', () => {
    expect(yieldEveryFor('full')).toBe(16);
    expect(yieldEveryFor('reduced')).toBe(8);
    expect(yieldEveryFor('minimal')).toBe(2);
  });
});

describe('file types + the reference for voice notes and documents (4c)', () => {
  it('cleans a type: no parameters, lower case, never empty', () => {
    expect(normalizeMime('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeMime('Audio/OGG; codecs=opus')).toBe('audio/ogg');
    expect(normalizeMime('')).toBe('application/octet-stream');
    expect(normalizeMime(undefined)).toBe('application/octet-stream');
    expect(normalizeMime('not a type')).toBe('application/octet-stream');
    expect(normalizeMime('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  });

  it('a recorder type with parameters becomes a reference the lock accepts', async () => {
    const ids = newFileIds();
    const ref = makeMediaRef({ chatId: CHAT, ids, size: 5000, mime: 'audio/webm;codecs=opus', duration: 7.5 });
    expect(ref).toEqual({ path: `${CHAT}/${ids.fileIdHex}`, key: ids.key, size: 5000, mime: 'audio/webm', duration: 7.5 });
    const { encodePayload, decodePayload } = await import('./codec');
    expect(decodePayload(encodePayload({ type: 'voice', content: 'Voice Note', replyToId: null, media: ref })).media).toEqual(ref);
  });

  it('a document without a type still works, and a bad length is simply left out', () => {
    const ids = newFileIds();
    const ref = makeMediaRef({ chatId: CHAT, ids, size: 10, mime: '', duration: -3 });
    expect(ref.mime).toBe('application/octet-stream');
    expect('duration' in ref).toBe(false);
    expect('width' in ref).toBe(false);
  });

  it('a voice note and a document round-trip through the lock with their real bytes', async () => {
    const { api } = fakeStorage();
    for (const [mime, size] of [['audio/webm', 31_000], ['application/pdf', 2_500_000]] as const) {
      const ids = newFileIds();
      const file = photo(size);
      const ref = await lockAndUpload(file, ids, { chatId: CHAT, mime, storage: api });
      const back = await downloadAndUnlock(ref, { storage: api });
      expect(back.type).toBe(mime);
      expect(toHex(await bytesOf(back))).toBe(toHex(await bytesOf(file)));
    }
  });
});

describe('saving a document under its real name', () => {
  it('keeps a normal name, with accents and spaces', () => {
    expect(safeDownloadName('Résumé final (2).pdf')).toBe('Résumé final (2).pdf');
    expect(safeDownloadName('Report 2026.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('Report 2026.docx');
  });

  it('removes folders, reserved characters and leading dots (a name can not climb out of the downloads folder)', () => {
    const bad = safeDownloadName('../../Windows/System32/evil.exe');
    expect(bad).not.toContain('/');
    expect(bad.startsWith('.')).toBe(false);
    expect(bad).toBe('_.._Windows_System32_evil.exe');
    expect(safeDownloadName('a/b' + String.fromCharCode(92) + 'c:d*e?f"g<h>i|j.txt')).toBe('a_b_c_d_e_f_g_h_i_j.txt');
    expect(safeDownloadName('.hidden')).toBe('hidden');
    expect(safeDownloadName('line' + String.fromCharCode(10) + 'break' + String.fromCharCode(0) + '.txt')).toBe('line_break_.txt');
  });

  it('never empty, never huge, adds .pdf for a PDF without an ending', () => {
    expect(safeDownloadName('')).toBe('file');
    expect(safeDownloadName('   ')).toBe('file');
    expect(safeDownloadName('x'.repeat(500) + '.pdf').length).toBeLessThanOrEqual(124);
    expect(safeDownloadName('invoice', 'application/pdf')).toBe('invoice.pdf');
    expect(safeDownloadName('invoice', 'text/plain')).toBe('invoice');
  });
});

describe('streaming download of a locked file (4d: progress + cancel)', () => {
  /** A fake server file that arrives in pieces. */
  function streamOf(bytes: Uint8Array, piece: number, opts: { length?: boolean; pauseAfter?: number } = {}) {
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        if (opts.pauseAfter !== undefined && at >= opts.pauseAfter) await new Promise((r) => setTimeout(r, 30));
        if (at >= bytes.length) return c.close();
        c.enqueue(bytes.slice(at, at + piece));
        at += piece;
      },
    });
    return new Response(body, { status: 200, headers: opts.length === false ? {} : { 'content-length': String(bytes.length) } });
  }
  const token = async () => 'user-token';

  it('asks for the right address with the signed-in user (no link, no secret in the address)', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string> });
      return streamOf(new Uint8Array(10), 4);
    }) as unknown as typeof fetch;
    await streamLockedFile(`${CHAT}/abcdef`, { fetchImpl, getToken: token });
    expect(seen[0].url).toBe(`https://p.supabase.co/storage/v1/object/authenticated/locked-media/${encodeURIComponent(CHAT)}/abcdef`);
    expect(seen[0].headers.Authorization).toBe('Bearer user-token');
    expect(seen[0].headers.apikey).toBe('anon-key');
  });

  it('reports progress while the file arrives and returns every byte', async () => {
    const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i & 0xff);
    const calls: [number, number][] = [];
    const out = await streamLockedFile('c/x', { fetchImpl: (async () => streamOf(bytes, 300)) as unknown as typeof fetch, getToken: token, onProgress: (d, t) => calls.push([d, t]) });
    expect(calls.map((c) => c[0])).toEqual([300, 600, 900, 1000]);
    expect(calls.every((c) => c[1] === 1000)).toBe(true);
    expect(toHex(await bytesOf(out))).toBe(toHex(bytes));
  });

  it('works when the server gives no length (total 0), still reports bytes', async () => {
    const calls: [number, number][] = [];
    await streamLockedFile('c/x', { fetchImpl: (async () => streamOf(new Uint8Array(50), 20, { length: false })) as unknown as typeof fetch, getToken: token, onProgress: (d, t) => calls.push([d, t]) });
    expect(calls[calls.length - 1]).toEqual([50, 0]);
  });

  it('can be cancelled half way (the promise rejects with an AbortError, nothing is returned)', async () => {
    const ctrl = new AbortController();
    const bytes = new Uint8Array(100_000);
    const run = streamLockedFile('c/x', {
      fetchImpl: (async () => streamOf(bytes, 1000, { pauseAfter: 3000 })) as unknown as typeof fetch,
      getToken: token,
      signal: ctrl.signal,
      onProgress: (d) => { if (d >= 3000) ctrl.abort(); },
    });
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('a missing file and a failed download are different, readable errors', async () => {
    const notFound = (async () => new Response('x', { status: 404 })) as unknown as typeof fetch;
    const broken = (async () => new Response('x', { status: 500 })) as unknown as typeof fetch;
    await expect(streamLockedFile('c/x', { fetchImpl: notFound, getToken: token })).rejects.toThrow(/not found/i);
    await expect(streamLockedFile('c/x', { fetchImpl: broken, getToken: token })).rejects.toThrow(/Download failed/);
  });

  it('refuses to ask when nobody is signed in', async () => {
    await expect(streamLockedFile('c/x', { fetchImpl: (async () => streamOf(new Uint8Array(1), 1)) as unknown as typeof fetch, getToken: async () => null })).rejects.toThrow(/signed in/);
  });

  it('the whole thing end to end: lock a 3 MB "video", stream it down with progress, open it', async () => {
    const { api, files } = fakeStorage();
    const ids = newFileIds();
    const file = photo(3_000_000);
    const ref = await lockAndUpload(file, ids, { chatId: CHAT, mime: 'video/webm', storage: api });
    const stored = new Uint8Array(await files.get(ref.path)!.blob.arrayBuffer());
    const progress: number[] = [];
    const back = await downloadAndUnlock(ref, {
      fetchImpl: (async () => streamOf(stored, 65_536)) as unknown as typeof fetch,
      getToken: token,
      onProgress: (d, t) => progress.push(d / t),
    });
    expect(back.type).toBe('video/webm');
    expect(back.size).toBe(3_000_000);
    expect(toHex(await bytesOf(back))).toBe(toHex(await bytesOf(file)));
    expect(progress[progress.length - 1]).toBe(1);
    expect(progress.every((v, i) => i === 0 || v >= progress[i - 1])).toBe(true);
  });

  it('a changed file that arrives through the stream is still refused', async () => {
    const { api, files } = fakeStorage();
    const ref = await lockAndUpload(photo(200_000), newFileIds(), { chatId: CHAT, mime: 'video/mp4', storage: api });
    const stored = new Uint8Array(await files.get(ref.path)!.blob.arrayBuffer());
    stored[5000] ^= 1;
    await expect(downloadAndUnlock(ref, { fetchImpl: (async () => streamOf(stored, 50_000)) as unknown as typeof fetch, getToken: token, onProgress: () => {} })).rejects.toSatisfy((e) => isCryptoError(e, 'MEDIA_CORRUPT'));
  });
});
