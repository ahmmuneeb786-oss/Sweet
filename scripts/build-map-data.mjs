// Builds Sweet's built-in world map (Phase 4 Part A, step A1) from Natural Earth
// (public domain, https://www.naturalearthdata.com, data v5.1.2).
//
//   node scripts/build-map-data.mjs <folder with the Natural Earth .geojson files>
//
// Output: public/map/ (format "Sweet map v1", see docs/encryption/FORMATS.md):
//   w0.json        zooms 0–3   (110 m data, whole world, one file)
//   w1.json        zooms 4–5   (50 m data, whole world, one file)
//   c/<x>_<y>.json zooms 6+    (10 m data, cut into 10°×10° squares; x = floor((lon+180)/10), y = floor((lat+90)/10))
// w0.json also lists which squares exist ("cells"), so the app never asks for a missing one.
//
// Inside a file: { v: 1, q, layers: { land, lake, river, b0, b1 }, city }
//   q      = coordinates are integers: degrees × q
//   layer  = list of [minZoom, parts]; a part is a flat list [x0, y0, dx1, dy1, …] (first point, then differences)
//   land/lake parts are rings (filled, even-odd); river/b0 (country borders)/b1 (region borders) parts are lines
//   city   = list of [name, x, y, minZoom, capital(1/0)]
import fs from 'node:fs';
import path from 'node:path';

const SRC = process.argv[2];
if (!SRC) { console.error('Usage: node scripts/build-map-data.mjs <natural earth geojson folder>'); process.exit(1); }
const OUT = path.resolve('public/map');
const CELL = 10;

const read = (name) => JSON.parse(fs.readFileSync(path.join(SRC, `${name}.geojson`), 'utf8')).features;
const prop = (f, k) => f.properties[k] ?? f.properties[k.toUpperCase()];
const minZoomOf = (f, fallback) => {
  const z = Number(prop(f, 'min_zoom'));
  return Number.isFinite(z) ? Math.round(z * 10) / 10 : fallback;
};

// ---- geometry helpers ------------------------------------------------------
function linesOf(geom) {
  if (!geom) return [];
  if (geom.type === 'LineString') return [geom.coordinates];
  if (geom.type === 'MultiLineString') return geom.coordinates;
  return [];
}
function ringsOf(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return geom.coordinates;
  if (geom.type === 'MultiPolygon') return geom.coordinates.flat();
  return [];
}

// Douglas–Peucker (iterative). Keeps the first and last point.
function simplify(pts, tol) {
  if (pts.length <= 2 || tol <= 0) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1, bestD = t2;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let d;
      if (len2 === 0) d = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
      }
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Sutherland–Hodgman: clip a ring to a rectangle (fills only, so edges along the cut are invisible).
function clipRing(ring, [x0, y0, x1, y1]) {
  let out = ring;
  const edges = [
    (p) => p[0] >= x0, (p) => p[0] <= x1, (p) => p[1] >= y0, (p) => p[1] <= y1,
  ];
  const cut = [
    (a, b) => { const t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (y0 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y0]; },
    (a, b) => { const t = (y1 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y1]; },
  ];
  for (let e = 0; e < 4 && out.length; e++) {
    const inp = out; out = [];
    for (let i = 0; i < inp.length; i++) {
      const cur = inp[i], prev = inp[(i + inp.length - 1) % inp.length];
      const ci = edges[e](cur), pi = edges[e](prev);
      if (ci) { if (!pi) out.push(cut[e](prev, cur)); out.push(cur); }
      else if (pi) out.push(cut[e](prev, cur));
    }
  }
  return out;
}

// Liang–Barsky per segment: clip a line to a rectangle, returns the pieces inside.
function clipLine(line, [x0, y0, x1, y1]) {
  const pieces = [];
  let cur = [];
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1];
    let t0 = 0, t1 = 1;
    const dx = bx - ax, dy = by - ay;
    const p = [-dx, dx, -dy, dy], q = [ax - x0, x1 - ax, ay - y0, y1 - ay];
    let ok = true;
    for (let k = 0; k < 4; k++) {
      if (p[k] === 0) { if (q[k] < 0) { ok = false; break; } }
      else {
        const r = q[k] / p[k];
        if (p[k] < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; }
        else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
      }
    }
    if (!ok) { if (cur.length > 1) pieces.push(cur); cur = []; continue; }
    const s = [ax + t0 * dx, ay + t0 * dy], e = [ax + t1 * dx, ay + t1 * dy];
    if (!cur.length) cur.push(s);
    cur.push(e);
    if (t1 < 1) { if (cur.length > 1) pieces.push(cur); cur = []; }
  }
  if (cur.length > 1) pieces.push(cur);
  return pieces;
}

function encode(pts, q) {
  const flat = [];
  let px = 0, py = 0;
  for (let i = 0; i < pts.length; i++) {
    const x = Math.round(pts[i][0] * q), y = Math.round(pts[i][1] * q);
    if (i > 0 && x === px && y === py) continue; // same point after rounding
    flat.push(i === 0 ? x : x - px, i === 0 ? y : y - py);
    px = x; py = y;
  }
  return flat;
}

// ---- building one level ----------------------------------------------------
function layerFrom(features, { kind, tol, q, rect, zoomFallback, filter }) {
  const out = [];
  for (const f of features) {
    if (filter && !filter(f)) continue;
    const z = minZoomOf(f, zoomFallback);
    const parts = [];
    if (kind === 'fill') {
      for (let ring of ringsOf(f.geometry)) {
        ring = simplify(ring, tol);
        if (rect) ring = clipRing(ring, rect);
        if (ring.length < 3) continue;
        const enc = encode(ring, q);
        if (enc.length >= 6) parts.push(enc);
      }
    } else {
      for (let line of linesOf(f.geometry)) {
        line = simplify(line, tol);
        const pieces = rect ? clipLine(line, rect) : [line];
        for (const piece of pieces) {
          const enc = encode(piece, q);
          if (enc.length >= 4) parts.push(enc);
        }
      }
    }
    if (parts.length) out.push([z, parts]);
  }
  return out;
}

function citiesFrom(features, { q, maxZoom, rect }) {
  return features
    .filter((f) => minZoomOf(f, 10) <= maxZoom)
    .filter((f) => {
      if (!rect) return true;
      const [x, y] = f.geometry.coordinates;
      return x >= rect[0] && x < rect[2] && y >= rect[1] && y < rect[3];
    })
    .sort((a, b) => minZoomOf(a, 10) - minZoomOf(b, 10) || (prop(b, 'pop_max') ?? 0) - (prop(a, 'pop_max') ?? 0))
    .map((f) => {
      const [x, y] = f.geometry.coordinates;
      return [String(prop(f, 'name') ?? ''), Math.round(x * q), Math.round(y * q), minZoomOf(f, 10), prop(f, 'featurecla') === 'Admin-0 capital' ? 1 : 0];
    });
}

const isEmpty = (file) => Object.values(file.layers).every((l) => !l.length) && !file.city.length;
const write = (rel, data) => {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data));
  return fs.statSync(p).size;
};

fs.rmSync(OUT, { recursive: true, force: true });
const places = read('ne_10m_populated_places_simple');

// Level 0 (zooms 0–3)
const w0 = {
  v: 1, q: 100,
  layers: {
    land: layerFrom(read('ne_110m_land'), { kind: 'fill', tol: 0.08, q: 100, zoomFallback: 0 }),
    lake: [], river: [],
    b0: layerFrom(read('ne_110m_admin_0_boundary_lines_land'), { kind: 'line', tol: 0.08, q: 100, zoomFallback: 0 }),
    b1: [],
  },
  city: citiesFrom(places, { q: 100, maxZoom: 3.9 }),
};

// Level 1 (zooms 4–5)
const w1 = {
  v: 1, q: 100,
  layers: {
    land: layerFrom(read('ne_50m_land'), { kind: 'fill', tol: 0.02, q: 100, zoomFallback: 0 }),
    lake: layerFrom(read('ne_50m_lakes'), { kind: 'fill', tol: 0.02, q: 100, zoomFallback: 3 }),
    river: layerFrom(read('ne_50m_rivers_lake_centerlines'), { kind: 'line', tol: 0.02, q: 100, zoomFallback: 3 }),
    b0: layerFrom(read('ne_50m_admin_0_boundary_lines_land'), { kind: 'line', tol: 0.02, q: 100, zoomFallback: 0 }),
    b1: [],
  },
  city: citiesFrom(places, { q: 100, maxZoom: 5.9 }),
};

// Level 2 (zooms 6+), in squares
const src10 = {
  land: read('ne_10m_land'),
  lake: read('ne_10m_lakes'),
  river: read('ne_10m_rivers_lake_centerlines'),
  b0: read('ne_10m_admin_0_boundary_lines_land'),
  b1: read('ne_10m_admin_1_states_provinces_lines'),
};
// Simplify once for the whole world (cheaper), then cut per square.
const TOL2 = 0.003, Q2 = 1000;
const pre = {};
for (const [k, feats] of Object.entries(src10)) {
  pre[k] = feats.map((f) => ({
    properties: f.properties,
    geometry: f.geometry && {
      type: f.geometry.type,
      coordinates: f.geometry.type === 'Polygon' ? f.geometry.coordinates.map((r) => simplify(r, TOL2))
        : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates.map((p) => p.map((r) => simplify(r, TOL2)))
        : f.geometry.type === 'LineString' ? simplify(f.geometry.coordinates, TOL2)
        : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates.map((l) => simplify(l, TOL2))
        : f.geometry.coordinates,
    },
  }));
}
const bboxOf = (geom) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const walk = (c) => { if (typeof c[0] === 'number') { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); } else c.forEach(walk); };
  if (geom) walk(geom.coordinates);
  return [x0, y0, x1, y1];
};
for (const k of Object.keys(pre)) for (const f of pre[k]) f.bbox = bboxOf(f.geometry);

// Land polygons are huge (Eurasia is one): split them into rings with their own boxes once.
const landRings = [];
for (const f of pre.land) for (const r of ringsOf(f.geometry)) landRings.push({ ring: r, bbox: bboxOf({ coordinates: r }) });

const cells = [];
let total = 0;
const hits = (b, r) => b[0] <= r[2] && b[2] >= r[0] && b[1] <= r[3] && b[3] >= r[1];
for (let cx = 0; cx < 360 / CELL; cx++) {
  for (let cy = 0; cy < 180 / CELL; cy++) {
    const rect = [cx * CELL - 180, cy * CELL - 90, (cx + 1) * CELL - 180, (cy + 1) * CELL - 90];
    const pick = (k) => pre[k].filter((f) => hits(f.bbox, rect));
    const land = [];
    for (const { ring, bbox } of landRings) {
      if (!hits(bbox, rect)) continue;
      const c = clipRing(ring, rect);
      if (c.length >= 3) { const e = encode(c, Q2); if (e.length >= 6) land.push(e); }
    }
    const file = {
      v: 1, q: Q2,
      layers: {
        land: land.length ? [[0, land]] : [],
        lake: layerFrom(pick('lake'), { kind: 'fill', tol: 0, q: Q2, rect, zoomFallback: 6 }),
        river: layerFrom(pick('river'), { kind: 'line', tol: 0, q: Q2, rect, zoomFallback: 6 }),
        b0: layerFrom(pick('b0'), { kind: 'line', tol: 0, q: Q2, rect, zoomFallback: 0 }),
        b1: layerFrom(pick('b1'), { kind: 'line', tol: 0, q: Q2, rect, zoomFallback: 6 }),
      },
      city: citiesFrom(places, { q: Q2, maxZoom: 99, rect }),
    };
    if (isEmpty(file)) continue;
    cells.push(`${cx}_${cy}`);
    total += write(`c/${cx}_${cy}.json`, file);
  }
}

w0.cells = cells;
w0.cell = CELL;
const s0 = write('w0.json', w0);
const s1 = write('w1.json', w1);
fs.writeFileSync(path.join(OUT, 'LICENSE.txt'),
  'Map data: Natural Earth (https://www.naturalearthdata.com), public domain. Packed for Sweet by scripts/build-map-data.mjs.\n');
const mb = (n) => (n / 1024 / 1024).toFixed(2) + ' MB';
console.log(`w0 ${mb(s0)}, w1 ${mb(s1)}, ${cells.length} squares ${mb(total)}, total ${mb(s0 + s1 + total)}`);
