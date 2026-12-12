// Sweet's built-in map: background drawing (Phase 4 Part A, step A1).
// Loads the packed map files from the app itself (public/map, no internet
// company involved) and draws on an OffscreenCanvas, so the screen never waits.
import { drawView, filesNeeded, TILE, type MapFile, type MapPalette } from './render';

type Req =
  | { id: number; kind: 'tile'; z: number; x: number; y: number; scale: number; pal: MapPalette }
  | { id: number; kind: 'view'; z: number; ox: number; oy: number; w: number; h: number; scale: number; pal: MapPalette };

const BASE = new URL(`${import.meta.env.BASE_URL}map/`, self.location.origin).href;
const MAX_FILES = 60; // ~ a few MB of parsed data at most
const files = new Map<string, Promise<MapFile | null>>();

function load(name: string): Promise<MapFile | null> {
  let p = files.get(name);
  if (p) {
    files.delete(name); // re-insert = most recently used
    files.set(name, p);
    return p;
  }
  p = fetch(BASE + name)
    .then((r) => (r.ok ? (r.json() as Promise<MapFile>) : null))
    .then((f) => (f && f.v === 1 ? f : null))
    .catch(() => null);
  files.set(name, p);
  // w0.json is the index; never drop it.
  while (files.size > MAX_FILES) {
    const oldest = [...files.keys()].find((k) => k !== 'w0.json');
    if (!oldest) break;
    files.delete(oldest);
  }
  return p;
}

async function draw(z: number, ox: number, oy: number, w: number, h: number, scale: number, pal: MapPalette) {
  const index = await load('w0.json');
  if (!index) throw new Error('map data missing');
  const names = filesNeeded(z, ox, oy, w, h, index);
  const data = (await Promise.all(names.map(load))).filter((f): f is MapFile => !!f);
  const canvas = new OffscreenCanvas(Math.round(w * scale), Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  drawView(ctx, data, pal, z, ox, oy, w, h, scale);
  return canvas;
}

self.onmessage = async (e: MessageEvent<Req>) => {
  const r = e.data;
  try {
    if (r.kind === 'tile') {
      const canvas = await draw(r.z, r.x * TILE, r.y * TILE, TILE, TILE, r.scale, r.pal);
      const bitmap = canvas.transferToImageBitmap();
      (self as unknown as Worker).postMessage({ id: r.id, bitmap }, [bitmap]);
    } else {
      const canvas = await draw(r.z, r.ox, r.oy, r.w, r.h, r.scale, r.pal);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      (self as unknown as Worker).postMessage({ id: r.id, blob });
    }
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: r.id, error: String(err) });
  }
};
