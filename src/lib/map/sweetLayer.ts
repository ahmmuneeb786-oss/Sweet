// Leaflet layer that shows Sweet's built-in map (Phase 4 Part A, step A1).
// Replaces OpenStreetMap's tile servers: every square is drawn on this device
// from the map files inside the app, so no outside company learns which part
// of the world anyone looks at.
import L from 'leaflet';
import { drawTileInto } from './mapClient';
import { MAX_DATA_ZOOM, type MapPalette } from './render';

export const SWEET_MAP_MAX_ZOOM = MAX_DATA_ZOOM + 2; // the last 2 zoom steps enlarge the most detailed squares

export function sweetMapLayer(getPalette: () => MapPalette): L.GridLayer {
  const Layer = L.GridLayer.extend({
    createTile(this: L.GridLayer, coords: L.Coords, done: L.DoneCallback) {
      const tile = document.createElement('canvas');
      const size = this.getTileSize();
      const scale = Math.min(2, window.devicePixelRatio || 1);
      tile.width = Math.round(size.x * scale);
      tile.height = Math.round(size.y * scale);
      const n = 2 ** coords.z;
      if (coords.y < 0 || coords.y >= n) {
        setTimeout(() => done(undefined, tile));
        return tile;
      }
      const x = ((coords.x % n) + n) % n; // the world repeats sideways
      drawTileInto(tile, coords.z, x, coords.y, scale, getPalette()).then(
        () => done(undefined, tile),
        (e) => done(e instanceof Error ? e : new Error(String(e)), tile),
      );
      return tile;
    },
  });
  const SweetLayer = Layer as unknown as new (options: L.GridLayerOptions) => L.GridLayer;
  return new SweetLayer({
    minZoom: 1,
    maxZoom: SWEET_MAP_MAX_ZOOM,
    maxNativeZoom: MAX_DATA_ZOOM,
    keepBuffer: 1,
    updateWhenZooming: false,
  });
}
