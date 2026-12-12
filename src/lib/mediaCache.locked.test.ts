// A locked photo on the phone (Phase 4 4b): the media cache downloads it from the private bucket, opens
// it, saves the unlocked copy on the device, and NEVER treats its local id as a web address.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const files = new Map<string, Blob>();
  const storage = {
    from(_bucket: string) {
      return {
        async upload(path: string, body: Blob) {
          if (files.has(path)) return { data: null, error: { message: 'already exists', statusCode: '409' } };
          files.set(path, body);
          return { data: { path }, error: null };
        },
        async download(path: string) {
          const f = files.get(path);
          return f ? { data: f, error: null } : { data: null, error: { message: 'Object not found' } };
        },
      };
    },
  };
  return { files, storage };
});

vi.mock('./supabase', () => ({ supabase: { storage: fake.storage }, supabaseUrl: 'https://p.supabase.co' }));

import { initCrypto } from './crypto';
import { acquireMediaUrl, releaseMediaUrl } from './mediaCache';
import { lockAndUpload, newFileIds } from './e2e/mediaFiles';
import { clearMediaRefs, lockedSrc, registerMediaRef } from './e2e/lockedSrc';
import { resolveMediaUrl } from './signedMedia';

// A tiny Cache Storage (the real one only exists in browsers).
const saved = new Map<string, Blob>();
const fakeCaches = {
  async open() {
    return {
      async match(src: string) {
        const b = saved.get(src);
        return b ? new Response(b) : undefined;
      },
      async put(src: string, res: Response) {
        saved.set(src, await res.blob());
      },
    };
  },
};

const fetchSpy = vi.fn(async () => {
  throw new Error('NETWORK: a locked photo must never be fetched like a web page');
});

beforeAll(async () => {
  await initCrypto();
  (globalThis as unknown as { window: unknown }).window = globalThis;
  (globalThis as unknown as { caches: unknown }).caches = fakeCaches;
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  fetchSpy.mockClear();
  fake.files.clear();
  saved.clear();
  clearMediaRefs();
});

const CHAT = '11111111-1111-4111-8111-111111111111_22222222-2222-4222-8222-222222222222';
const photo = (n: number) => new Blob([Uint8Array.from({ length: n }, (_, i) => (i * 13 + 5) & 0xff)], { type: 'image/jpeg' });

async function sendPhoto(n: number) {
  const ids = newFileIds();
  const file = photo(n);
  const ref = await lockAndUpload(file, ids, { chatId: CHAT, mime: 'image/jpeg', storage: fake.storage as never });
  return { ref, file, src: lockedSrc(ref.path) };
}

describe('media cache with locked photos', () => {
  it('downloads, opens, shows from a local object link, and saves the unlocked copy', async () => {
    const { ref, file, src } = await sendPhoto(120_000);
    registerMediaRef(src, ref);
    const url = await acquireMediaUrl(src);
    expect(url.startsWith('blob:')).toBe(true);
    const copy = saved.get(src)!;
    expect(copy.size).toBe(file.size);
    expect(Buffer.from(await copy.arrayBuffer()).equals(Buffer.from(await file.arrayBuffer()))).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    releaseMediaUrl(src);
  });

  it('without its key it can not be opened, and nothing goes to the network', async () => {
    const { src } = await sendPhoto(5_000);
    await expect(acquireMediaUrl(src)).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a changed file on the server is refused and nothing is saved', async () => {
    const { ref, src } = await sendPhoto(70_000);
    registerMediaRef(src, ref);
    const raw = new Uint8Array(await fake.files.get(ref.path)!.arrayBuffer());
    raw[100] ^= 1;
    fake.files.set(ref.path, new Blob([raw]));
    await expect(acquireMediaUrl(src)).rejects.toThrow();
    expect(saved.has(src)).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a file missing on the server (offline, never saved) is "unavailable", never a web request', async () => {
    const { ref, src } = await sendPhoto(9_000);
    registerMediaRef(src, ref);
    fake.files.clear();
    await expect(acquireMediaUrl(src)).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the local id has no web address: resolving it as a link is refused', async () => {
    await expect(resolveMediaUrl(lockedSrc('chat-1/' + '0'.repeat(32)))).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
