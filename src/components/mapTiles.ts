import L from 'leaflet';

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const PAPER_LOOK = 'sepia(0.26) saturate(0.8) contrast(0.95) brightness(1.03)';

/**
 * Map images with the paper-atlas colours painted into each one as it arrives. A CSS filter
 * over the whole map looks the same but is recalculated on every frame of a pan or zoom.
 */
const PaperTiles = L.GridLayer.extend({
  createTile(this: L.GridLayer, coords: L.Coords, done: L.DoneCallback) {
    const size = this.getTileSize();
    const canvas = document.createElement('canvas');
    canvas.width = size.x;
    canvas.height = size.y;
    const image = new Image();
    image.onload = () => {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.filter = PAPER_LOOK;
        ctx.drawImage(image, 0, 0, size.x, size.y);
      }
      done(undefined, canvas);
    };
    image.onerror = () => done(new Error('Map image failed to load'), canvas);
    image.src = L.Util.template(TILE_URL, { x: coords.x, y: coords.y, z: coords.z });
    return canvas;
  },
}) as unknown as new (options: L.GridLayerOptions) => L.GridLayer;

export function createPaperTiles(): L.GridLayer {
  return new PaperTiles({
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  });
}
