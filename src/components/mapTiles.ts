import L from 'leaflet';

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const QUIET_LOOK = 'grayscale(0.85) brightness(1.12) contrast(0.86)';

/**
 * Map images made pale and quiet, so routes stand out, as each one arrives. A CSS filter
 * over the whole map looks the same but is recalculated on every frame of a pan or zoom.
 */
const QuietTiles = L.GridLayer.extend({
  createTile(this: L.GridLayer, coords: L.Coords, done: L.DoneCallback) {
    const size = this.getTileSize();
    const canvas = document.createElement('canvas');
    canvas.width = size.x;
    canvas.height = size.y;
    const image = new Image();
    image.onload = () => {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.filter = QUIET_LOOK;
        ctx.drawImage(image, 0, 0, size.x, size.y);
      }
      done(undefined, canvas);
    };
    image.onerror = () => done(new Error('Map image failed to load'), canvas);
    image.src = L.Util.template(TILE_URL, { x: coords.x, y: coords.y, z: coords.z });
    return canvas;
  },
}) as unknown as new (options: L.GridLayerOptions) => L.GridLayer;

export function createMapTiles(): L.GridLayer {
  return new QuietTiles({
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  });
}
