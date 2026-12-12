// Sweet's built-in map: drawing (Phase 4 Part A, step A1).
// Pure drawing code: no network, no DOM. Runs inside the map worker (on an
// OffscreenCanvas) or, as a fallback, on the main thread. Data format:
// "Sweet map v1" (scripts/build-map-data.mjs, docs/encryption/FORMATS.md).

export type Feature = [minZoom: number, parts: number[][]];
export type City = [name: string, x: number, y: number, minZoom: number, capital: number];
export interface MapFile {
  v: 1;
  q: number;
  layers: { land: Feature[]; lake: Feature[]; river: Feature[]; b0: Feature[]; b1: Feature[] };
  city: City[];
  /** w0.json only: which 10° squares exist, and their size. */
  cells?: string[];
  cell?: number;
}

/** Colours as CSS strings (worked out from the app theme on the main thread). */
export interface MapPalette {
  water: string;
  land: string;
  river: string;
  border: string;
  region: string;
  city: string;
  label: string;
  halo: string;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const TILE = 256;
export const MAX_DATA_ZOOM = 10;

/** Which data level draws zoom z: 0 = w0, 1 = w1, 2 = the 10° squares. */
export function levelFor(z: number): 0 | 1 | 2 {
  return z <= 3 ? 0 : z <= 5 ? 1 : 2;
}

// ---- Web Mercator ----------------------------------------------------------
const MAX_LAT = 85.05112878;
export function worldX(lng: number, z: number): number {
  return ((lng + 180) / 360) * TILE * 2 ** z;
}
export function worldY(lat: number, z: number): number {
  const s = Math.sin((Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
}
export function lngOf(px: number, z: number): number {
  return (px / (TILE * 2 ** z)) * 360 - 180;
}
export function latOf(py: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * py) / (TILE * 2 ** z);
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

/** The lng/lat box of a rectangle of world pixels at zoom z. */
export function boundsOf(x0: number, y0: number, x1: number, y1: number, z: number) {
  return { west: lngOf(x0, z), east: lngOf(x1, z), north: latOf(y0, z), south: latOf(y1, z) };
}

/** The 10° squares (that exist) covering a box. */
export function cellsFor(b: { west: number; east: number; north: number; south: number }, cell: number, exists: Set<string>): string[] {
  const out: string[] = [];
  const cx0 = Math.max(0, Math.floor((b.west + 180) / cell));
  const cx1 = Math.min(360 / cell - 1, Math.floor((b.east + 180 - 1e-9) / cell));
  const cy0 = Math.max(0, Math.floor((b.south + 90) / cell));
  const cy1 = Math.min(180 / cell - 1, Math.floor((b.north + 90 - 1e-9) / cell));
  for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
    const key = `${cx}_${cy}`;
    if (exists.has(key)) out.push(key);
  }
  return out;
}

// ---- drawing ---------------------------------------------------------------
/**
 * Draws the part of the world whose top-left world pixel is (ox, oy) at zoom
 * z onto a w×h (CSS pixel) area, scaled by `scale` (device pixel ratio).
 * Used for map squares (w = h = 256) and for location-card pictures.
 */
export function drawView(ctx: Ctx, files: MapFile[], pal: MapPalette, z: number, ox: number, oy: number, w: number, h: number, scale: number) {
  const W = TILE * 2 ** z;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = pal.water;
  ctx.fillRect(0, 0, w, h);

  // Data is in degrees; turn it into this view's pixels. The world repeats
  // sideways, so a view near the date line also draws the copy next to it.
  const shifts = [0];
  if (ox < 0) shifts.push(-W);
  if (ox + w > W) shifts.push(W);

  const trace = (part: number[], q: number, close: boolean, shift: number) => {
    let x = 0, y = 0;
    for (let i = 0; i < part.length; i += 2) {
      x += part[i]; y += part[i + 1];
      const lng = x / q, lat = y / q;
      const px = ((lng + 180) / 360) * W - ox + shift;
      const s = Math.sin((Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180);
      const py = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * W - oy;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    if (close) ctx.closePath();
  };

  const fill = (layer: 'land' | 'lake', colour: string) => {
    ctx.fillStyle = colour;
    for (const f of files) for (const [mz, parts] of f.layers[layer]) {
      if (mz > z + 1) continue;
      for (const shift of shifts) {
        ctx.beginPath();
        for (const p of parts) trace(p, f.q, true, shift);
        ctx.fill('evenodd');
      }
    }
  };
  const stroke = (layer: 'river' | 'b0' | 'b1', colour: string, width: number, zoomSlack: number, dash?: number[]) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash(dash ?? []);
    for (const f of files) for (const [mz, parts] of f.layers[layer]) {
      if (mz > z + zoomSlack) continue;
      for (const shift of shifts) {
        ctx.beginPath();
        for (const p of parts) trace(p, f.q, false, shift);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
  };

  fill('land', pal.land);
  fill('lake', pal.water);
  stroke('river', pal.river, z >= 8 ? 1.4 : 1, 1);
  stroke('b1', pal.region, 0.8, 1, [3, 3]);
  stroke('b0', pal.border, z >= 6 ? 1.3 : 1, 99);

  // Cities: dot + name. Natural Earth's min zoom decides which ones show, so
  // the same cities appear on every square (labels that cross a square's edge
  // are drawn by both squares, at the same place).
  const fontSize = z >= 8 ? 12 : 11;
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  const margin = 120;
  // Most important first (capitals, then by Natural Earth's min zoom); a name
  // that would overlap one already placed is left out, so names never pile up.
  const todo: { name: string; px: number; py: number; mz: number; capital: number }[] = [];
  for (const f of files) for (const [name, cx, cy, mz, capital] of f.city) {
    if (mz > z) continue;
    for (const shift of shifts) {
      const px = ((cx / f.q + 180) / 360) * W - ox + shift;
      const py = worldY(cy / f.q, z) - oy;
      if (px < -margin || px > w + margin || py < -20 || py > h + 20) continue;
      todo.push({ name, px, py, mz, capital });
    }
  }
  todo.sort((a, b) => b.capital - a.capital || a.mz - b.mz || a.px - b.px || a.py - b.py);
  const placed: number[][] = [];
  for (const { name, px, py, capital } of todo) {
    const box = [px - 4, py - fontSize / 2 - 2, px + 7 + ctx.measureText(name).width, py + fontSize / 2 + 2];
    if (placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) continue;
    placed.push(box);
    ctx.fillStyle = pal.city;
    ctx.beginPath();
    ctx.arc(px, py, capital ? 3.2 : 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = pal.halo;
    ctx.strokeText(name, px + 5, py);
    ctx.fillStyle = pal.label;
    ctx.fillText(name, px + 5, py);
  }
  ctx.restore();
}

/** Which files a view needs: the level file, or the 10° squares it covers. */
export function filesNeeded(z: number, ox: number, oy: number, w: number, h: number, index: MapFile): string[] {
  const level = levelFor(z);
  if (level === 0) return ['w0.json'];
  if (level === 1) return ['w1.json'];
  const W = TILE * 2 ** z;
  // Extra room for city names that start just outside the view.
  const pad = 130;
  const x0 = Math.max(0, ox - pad), x1 = Math.min(W, ox + w + pad);
  const y0 = Math.max(0, oy - 20), y1 = Math.min(W, oy + h + 20);
  const exists = new Set(index.cells ?? []);
  const cell = index.cell ?? 10;
  const keys = new Set(cellsFor(boundsOf(x0, y0, x1, y1, z), cell, exists));
  // Wrapped copies near the date line.
  if (ox < 0) cellsFor(boundsOf(W + ox - pad, y0, W, y1, z), cell, exists).forEach((k) => keys.add(k));
  if (ox + w > W) cellsFor(boundsOf(0, y0, ox + w - W + pad, y1, z), cell, exists).forEach((k) => keys.add(k));
  return [...keys].map((k) => `c/${k}.json`);
}
