// Phase 4 Part B (4b): send and open LOCKED files (photos now; voice, files, video later).
// The lock itself is crypto/media.ts (Media v1). This file adds what the app needs around it:
// making the blurred preview, uploading the locked bytes, downloading + opening them again,
// and the size limit. Storage is passed in so tests can use a fake one.
import { supabase, supabaseUrl, supabaseAnonKey } from '../supabase';
import { fromBase64Url, toBase64Url, toHex, randomBytes } from '../crypto';
import { CryptoError } from '../crypto/errors';
import { lockFile, newFileKey, unlockFile, MAX_MEDIA_BYTES } from '../crypto/media';
import type { MediaRef } from './codec';

export const LOCKED_BUCKET = 'locked-media';

/** Biggest REAL file the app sends. A locked file is a little bigger (padding up to ~12% + tags), and
 * Supabase's free plan refuses objects over 50 MB, so 44 MB real keeps every stored file under it. */
export const LOCKED_MEDIA_MAX_REAL_BYTES = 44_000_000;

export class MediaTooBigError extends Error {
  constructor() {
    super('That file is too big. The limit is 44 MB.');
    this.name = 'MediaTooBigError';
  }
}

export function assertSendableSize(bytes: number): void {
  if (bytes > LOCKED_MEDIA_MAX_REAL_BYTES || bytes > MAX_MEDIA_BYTES) throw new MediaTooBigError();
}

export type PerfLevel = 'full' | 'reduced' | 'minimal';
/** How often locking/unlocking hands the screen back (low-end phones must never freeze). */
export function yieldEveryFor(level: PerfLevel): number {
  return level === 'minimal' ? 2 : level === 'reduced' ? 8 : 16;
}

// ---- the file's id + key, made once per file (so a retry gives the identical locked file) ----

export interface FileIds {
  /** 16 random bytes, hex = the name in storage */
  fileIdHex: string;
  /** the file's own key, base64url */
  key: string;
}

export function newFileIds(): FileIds {
  return { fileIdHex: toHex(randomBytes(16)), key: toBase64Url(newFileKey()) };
}

/** A real file type for the lock: lower case, no parameters ("audio/webm;codecs=opus" -> "audio/webm"),
 * and never empty ("" -> "application/octet-stream"). */
export function normalizeMime(raw: string | null | undefined): string {
  const t = (raw ?? '').split(';')[0].trim().toLowerCase();
  return /^[a-z]{1,20}\/[a-z0-9][a-z0-9.+-]{0,126}$/.test(t) ? t : 'application/octet-stream';
}

/** The reference that goes inside the locked message for a file about to be sent. */
export function makeMediaRef(o: { chatId: string; ids: FileIds; size: number; mime?: string | null; width?: number; height?: number; preview?: string; duration?: number }): MediaRef {
  return {
    path: `${o.chatId}/${o.ids.fileIdHex}`,
    key: o.ids.key,
    size: o.size,
    mime: normalizeMime(o.mime),
    ...(o.width ? { width: o.width } : {}),
    ...(o.height ? { height: o.height } : {}),
    ...(o.preview ? { preview: o.preview } : {}),
    ...(o.duration !== undefined && Number.isFinite(o.duration) && o.duration >= 0 && o.duration <= 86400 ? { duration: o.duration } : {}),
  };
}

// ---- storage (injectable) ----

interface StorageApi {
  from(bucket: string): {
    upload(path: string, body: Blob, opts?: { contentType?: string; upsert?: boolean }): PromiseLike<{ data: unknown; error: { message?: string; statusCode?: string | number } | null }>;
    download(path: string): PromiseLike<{ data: Blob | null; error: { message?: string } | null }>;
  };
}

const defaultStorage = (): StorageApi => supabase.storage as unknown as StorageApi;

function isAlreadyThere(e: { message?: string; statusCode?: string | number }): boolean {
  return String(e.statusCode) === '409' || /already exists|duplicate/i.test(e.message ?? '');
}

export interface SendLockedOptions {
  chatId: string;
  mime: string;
  width?: number;
  height?: number;
  preview?: string;
  /** Hand the screen back every N pieces (see yieldEveryFor). */
  yieldEvery?: number;
  storage?: StorageApi;
}

/**
 * Lock `file` with the given ids and upload it. Returns the reference that goes INSIDE the locked
 * message. Safe to call again with the same ids and the same bytes after an interruption: that makes the
 * identical locked file, and "already exists" counts as done. NEVER reuse ids for different bytes.
 */
export async function lockAndUpload(file: Blob, ids: FileIds, o: SendLockedOptions): Promise<MediaRef> {
  assertSendableSize(file.size);
  const key = fromBase64Url(ids.key);
  const fileId = Uint8Array.from(ids.fileIdHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const locked = await lockFile(file, key, { chatId: o.chatId, fileId, yieldEvery: o.yieldEvery });
  const path = `${o.chatId}/${ids.fileIdHex}`;
  const { error } = await (o.storage ?? defaultStorage()).from(LOCKED_BUCKET).upload(path, locked.blob, { contentType: 'application/octet-stream', upsert: false });
  if (error && !isAlreadyThere(error)) throw new Error(error.message || 'Upload failed');
  return {
    path,
    key: ids.key,
    size: file.size,
    mime: o.mime,
    ...(o.width ? { width: o.width } : {}),
    ...(o.height ? { height: o.height } : {}),
    ...(o.preview ? { preview: o.preview } : {}),
  };
}

export interface DownloadOptions {
  yieldEvery?: number;
  storage?: StorageApi;
  /** Called while the file arrives (done, total bytes; total is 0 when the server doesn't say). Giving this or a signal reads the file as a stream. */
  onProgress?: (done: number, total: number) => void;
  /** Cancels the download (the promise rejects with an AbortError). */
  signal?: AbortSignal;
  /** TESTS: replace fetch and the sign-in lookup used by the streaming download. */
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
}

async function defaultToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Reads a locked file from storage as a stream, so a big video can show "Downloading 45%" and be cancelled. */
export async function streamLockedFile(path: string, o: DownloadOptions): Promise<Blob> {
  const token = await (o.getToken ?? defaultToken)();
  if (!token) throw new Error('Not signed in');
  const url = `${supabaseUrl}/storage/v1/object/authenticated/${LOCKED_BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;
  const res = await (o.fetchImpl ?? fetch)(url, { headers: { Authorization: `Bearer ${token}`, apikey: supabaseAnonKey }, signal: o.signal });
  if (!res.ok) throw new Error(res.status === 404 || res.status === 400 ? 'Object not found' : 'Download failed');
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body) {
    const whole = await res.blob();
    o.onProgress?.(whole.size, total || whole.size);
    return whole;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let done = 0;
  for (;;) {
    if (o.signal?.aborted) {
      await reader.cancel().catch(() => {});
      throw new DOMException('Download cancelled', 'AbortError');
    }
    const { done: finished, value } = await reader.read();
    if (finished) break;
    chunks.push(value);
    done += value.length;
    o.onProgress?.(done, total);
  }
  return new Blob(chunks as BlobPart[]);
}

/** Download a locked file and open it. Throws CryptoError MEDIA_CORRUPT if it was changed. */
export async function downloadAndUnlock(ref: MediaRef, opts: DownloadOptions = {}): Promise<Blob> {
  const chatId = ref.path.split('/')[0];
  let data: Blob;
  if (opts.onProgress || opts.signal) {
    data = await streamLockedFile(ref.path, opts);
  } else {
    const r = await (opts.storage ?? defaultStorage()).from(LOCKED_BUCKET).download(ref.path);
    if (r.error || !r.data) throw new Error(r.error?.message || 'Download failed');
    data = r.data;
  }
  const plain = await unlockFile(data, fromBase64Url(ref.key), { chatId, yieldEvery: opts.yieldEvery });
  // The size written inside the lock must match the file we got (a swapped file fails here too).
  if (plain.size !== ref.size) throw new CryptoError('MEDIA_CORRUPT', "This file was changed and can't be opened");
  return new Blob([plain], { type: ref.mime });
}

/** A file name that is safe to save: no folders, no control or reserved characters, not empty, not huge. */
export function safeDownloadName(name: string, mime?: string): string {
  let n = (name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  if (!n) n = 'file';
  if (!/\.[A-Za-z0-9]{1,8}$/.test(n)) {
    const ext = mime === 'application/pdf' ? '.pdf' : '';
    n += ext;
  }
  return n;
}

// ---- the blurred preview (Q4-1) ----

const PREVIEW_MAX_SIDE = 32;
const PREVIEW_MAX_CHARS = 3000;

/** Size of the preview picture for a photo of w x h (longest side `max`, never zero). */
export function previewSize(w: number, h: number, max = PREVIEW_MAX_SIDE): { w: number; h: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

export interface PhotoInfo {
  width?: number;
  height?: number;
  /** JPEG bytes as base64, small enough for the lock (<= 3000 characters), or undefined. */
  preview?: string;
}

export interface VideoInfo extends PhotoInfo {
  /** Length in seconds. */
  duration?: number;
}

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

/** A tiny JPEG (base64) of a picture or a video frame, <= 3000 characters; undefined if it can't be made. */
async function smallPreviewFrom(source: CanvasImageSource, width: number, height: number): Promise<string | undefined> {
  for (const side of [PREVIEW_MAX_SIDE, 24, 16]) {
    const s = previewSize(width, height, side);
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(s.w, s.h) : Object.assign(document.createElement('canvas'), { width: s.w, height: s.h });
    const g = (canvas as HTMLCanvasElement).getContext('2d');
    if (!g) return undefined;
    g.drawImage(source, 0, 0, s.w, s.h);
    const blob: Blob | null =
      'convertToBlob' in canvas
        ? await (canvas as OffscreenCanvas).convertToBlob({ type: 'image/jpeg', quality: 0.5 })
        : await new Promise((res) => (canvas as HTMLCanvasElement).toBlob(res, 'image/jpeg', 0.5));
    if (!blob) return undefined;
    const b64 = await blobToBase64(blob);
    if (b64.length <= PREVIEW_MAX_CHARS) return b64;
  }
  return undefined;
}

/** Width, height and a tiny blurred-able preview of a photo. Never throws: a photo can always be sent without them. */
export async function readPhotoInfo(photo: Blob): Promise<PhotoInfo> {
  try {
    if (typeof createImageBitmap !== 'function') return {};
    const bmp = await createImageBitmap(photo);
    const info: PhotoInfo = { width: bmp.width, height: bmp.height };
    try {
      info.preview = await smallPreviewFrom(bmp, bmp.width, bmp.height);
    } finally {
      bmp.close?.();
    }
    return info;
  } catch {
    return {};
  }
}

function waitFor(el: HTMLVideoElement, event: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const t = setTimeout(() => { el.removeEventListener(event, on); resolve(false); }, ms);
    const on = () => { clearTimeout(t); el.removeEventListener(event, on); resolve(true); };
    el.addEventListener(event, on);
  });
}

/**
 * Length, size and a tiny preview (a frame near the start) of a video. Never throws: a video can always be
 * sent without them. A video recorded in the browser (webm) often says its length is "infinite": it is then
 * measured by jumping to the end. Gives up after a few seconds.
 */
export async function readVideoInfo(video: Blob): Promise<VideoInfo> {
  if (typeof document === 'undefined') return {};
  const url = URL.createObjectURL(video);
  const el = document.createElement('video');
  try {
    el.muted = true;
    el.preload = 'metadata';
    el.playsInline = true;
    el.src = url;
    if (!(await waitFor(el, 'loadedmetadata', 4000))) return {};
    const info: VideoInfo = {};
    if (el.videoWidth > 0 && el.videoHeight > 0) {
      info.width = el.videoWidth;
      info.height = el.videoHeight;
    }
    let duration = el.duration;
    if (!Number.isFinite(duration)) {
      // webm from the recorder: jump far past the end; the browser then learns the real length
      el.currentTime = 1e101;
      await waitFor(el, 'durationchange', 1500);
      duration = el.duration;
    }
    if (Number.isFinite(duration) && duration >= 0 && duration <= 86400) info.duration = Math.round(duration * 100) / 100;
    if (info.width && info.height) {
      const at = Number.isFinite(duration) && duration > 0 ? Math.min(0.1, duration / 10) : 0;
      el.currentTime = at;
      await waitFor(el, 'seeked', 2000);
      info.preview = await smallPreviewFrom(el, info.width, info.height);
    }
    return info;
  } catch {
    return {};
  } finally {
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
  }
}

/** The preview as something an <img> can show. */
export function previewDataUrl(preview: string | undefined): string | null {
  return preview ? `data:image/jpeg;base64,${preview}` : null;
}
