// Sweet's built-in map: the main-thread side (Phase 4 Part A, step A1).
//
// - Map squares for the full-screen map / picker are drawn by the map worker
//   (fallback: drawn here, on the main thread, if the phone has no
//   OffscreenCanvas; only used when the user opened a map).
// - Location-card pictures are drawn ONCE by the worker and kept on the device
//   (Cache Storage), so scrolling a chat costs nothing afterwards. Without the
//   worker there's no card picture (the card shows a simple styled look
//   instead): a chat must never freeze on a low-end phone.
// Nothing here uses the internet except loading Sweet's own map files from
// the app itself.
import { drawView, filesNeeded, TILE, worldX, worldY, type MapFile, type MapPalette } from './render';

const CARD_CACHE = 'sweet-map-cards-v1';
// A Cache Storage key, never fetched. Bump the version whenever the drawing changes,
// or phones keep showing their old saved card pictures.
const CARD_KEY_BASE = '/__sweet-map-card/v1/';

// ---- colours from the theme ------------------------------------------------
function rgbVar(style: CSSStyleDeclaration, name: string, fallback: [number, number, number]): [number, number, number] {
  const parts = style.getPropertyValue(`--th-${name}`).trim().split(/[\s,]+/).map(Number);
  return parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite) ? [parts[0], parts[1], parts[2]] : fallback;
}
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = (c: number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;
const rgba = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/** Map colours from the theme in force at `el` (a chat can have its own theme). */
export function paletteFrom(el: Element | null): MapPalette {
  const style = getComputedStyle(el ?? document.documentElement);
  const bg = rgbVar(style, 'bg', [255, 240, 245]);
  const card = rgbVar(style, 'card', [255, 255, 255]);
  const ink = rgbVar(style, 'ink', [60, 40, 50]);
  const primary = rgbVar(style, 'primary', [236, 72, 153]);
  return {
    water: rgb(mix(bg, primary, 0.2)),
    land: rgb(mix(card, bg, 0.25)),
    river: rgb(mix(bg, primary, 0.38)),
    border: rgba(ink, 0.42),
    region: rgba(ink, 0.2),
    city: rgba(ink, 0.75),
    label: rgb(ink),
    halo: rgba(card, 0.85),
  };
}
export const paletteKey = (p: MapPalette) => Object.values(p).join('|');

// ---- worker ----------------------------------------------------------------
let worker: Worker | null | undefined;
let nextId = 1;
const waiting = new Map<number, { ok: (v: { bitmap?: ImageBitmap; blob?: Blob }) => void; fail: (e: Error) => void }>();

export function hasBackgroundDrawing(): boolean {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  if (!hasBackgroundDrawing()) return (worker = null);
  try {
    worker = new Worker(new URL('./map.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; bitmap?: ImageBitmap; blob?: Blob; error?: string }>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.error) w.fail(new Error(e.data.error));
      else w.ok(e.data);
    };
    worker.onerror = () => {
      for (const w of waiting.values()) w.fail(new Error('map worker failed'));
      waiting.clear();
    };
  } catch {
    worker = null;
  }
  return worker;
}

function ask(msg: Record<string, unknown>): Promise<{ bitmap?: ImageBitmap; blob?: Blob }> {
  const w = getWorker();
  if (!w) return Promise.reject(new Error('no map worker'));
  const id = nextId++;
  return new Promise((ok, fail) => {
    waiting.set(id, { ok, fail });
    w.postMessage({ id, ...msg });
  });
}

// ---- main-thread fallback (full-screen map only) ---------------------------
const mainFiles = new Map<string, Promise<MapFile | null>>();
function loadMain(name: string) {
  let p = mainFiles.get(name);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}map/${name}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    mainFiles.set(name, p);
    if (mainFiles.size > 40) mainFiles.delete([...mainFiles.keys()].find((k) => k !== 'w0.json')!);
  }
  return p;
}

/** Draws one 256-px map square onto `canvas` (sized by the caller). */
export async function drawTileInto(canvas: HTMLCanvasElement, z: number, x: number, y: number, scale: number, pal: MapPalette): Promise<void> {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  if (getWorker()) {
    const { bitmap } = await ask({ kind: 'tile', z, x, y, scale, pal });
    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
    }
    return;
  }
  const index = await loadMain('w0.json');
  if (!index) throw new Error('map data missing');
  const data = (await Promise.all(filesNeeded(z, x * TILE, y * TILE, TILE, TILE, index).map(loadMain))).filter(Boolean) as MapFile[];
  drawView(ctx, data, pal, z, x * TILE, y * TILE, TILE, TILE, scale);
}

// ---- location-card pictures ------------------------------------------------
const cardUrls = new Map<string, string>();
const cardInflight = new Map<string, Promise<string | null>>();

function rememberUrl(key: string, url: string) {
  cardUrls.set(key, url);
  if (cardUrls.size > 80) {
    const [oldKey, oldUrl] = cardUrls.entries().next().value as [string, string];
    cardUrls.delete(oldKey);
    URL.revokeObjectURL(oldUrl);
  }
}

/**
 * A picture of the map around a point (the pin is drawn by the card itself,
 * on top). Drawn once, then read from the device. null = no background
 * drawing on this phone, or the map data is missing (the card falls back).
 */
export function cardPicture(lat: number, lng: number, z: number, w: number, h: number, scale: number, pal: MapPalette): Promise<string | null> {
  const key = `${lat.toFixed(5)},${lng.toFixed(5)},${z},${w}x${h}@${scale}/${encodeURIComponent(paletteKey(pal))}`;
  const known = cardUrls.get(key);
  if (known) return Promise.resolve(known);
  let p = cardInflight.get(key);
  if (p) return p;
  p = (async () => {
    if (!hasBackgroundDrawing()) return null;
    const cacheKey = location.origin + CARD_KEY_BASE + key;
    try {
      const cache = 'caches' in window ? await caches.open(CARD_CACHE) : null;
      const hit = await cache?.match(cacheKey);
      let blob = hit ? await hit.blob() : null;
      if (!blob) {
        const ox = worldX(lng, z) - w / 2, oy = worldY(lat, z) - h / 2;
        blob = (await ask({ kind: 'view', z, ox, oy, w, h, scale, pal })).blob ?? null;
        if (!blob) return null;
        await cache?.put(cacheKey, new Response(blob, { headers: { 'Content-Type': 'image/png' } })).catch(() => {});
      }
      const url = URL.createObjectURL(blob);
      rememberUrl(key, url);
      return url;
    } catch {
      return null;
    } finally {
      cardInflight.delete(key);
    }
  })();
  cardInflight.set(key, p);
  return p;
}
