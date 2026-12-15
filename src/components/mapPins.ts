import L from 'leaflet';

/**
 * Map pins painted on the routes' canvas. As separate page elements, a few hundred pins make
 * panning and zooming stutter, especially on computers without a graphics card.
 */
interface PinShape {
  /** Clickable area relative to the pin's map position, in pixels */
  box: { left: number; top: number; width: number; height: number };
  paint: (ctx: CanvasRenderingContext2D, x: number, y: number) => void;
}

interface CanvasPin extends L.CircleMarker {
  shape: PinShape;
  _point: L.Point;
  _pxBounds: L.Bounds;
  _renderer: L.Canvas & { _drawing: boolean; _ctx: CanvasRenderingContext2D; _bounds: L.Bounds };
}

const PinLayer = L.CircleMarker.extend({
  initialize(this: CanvasPin, position: L.LatLngExpression, shape: PinShape) {
    (L.CircleMarker.prototype as unknown as { initialize: (p: L.LatLngExpression, o: object) => void })
      .initialize.call(this, position, { radius: 1 });
    this.shape = shape;
  },
  _updateBounds(this: CanvasPin) {
    const { left, top, width, height } = this.shape.box;
    const corner = this._point.add([left, top]);
    this._pxBounds = L.bounds(corner, corner.add([width, height]));
  },
  _updatePath(this: CanvasPin) {
    if (!this._renderer._drawing || !this._renderer._bounds.intersects(this._pxBounds)) return;
    const ctx = this._renderer._ctx;
    ctx.save();
    // Routes leave their own transparency and dashes set on the shared canvas
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    this.shape.paint(ctx, this._point.x, this._point.y);
    ctx.restore();
  },
  _containsPoint(this: CanvasPin, point: L.Point) {
    return this._pxBounds.contains(point);
  },
}) as unknown as new (position: L.LatLngExpression, shape: PinShape) => L.CircleMarker;

export function createStopPin(
  position: L.LatLngExpression,
  stopNumber: number,
  isSelected: boolean
): L.CircleMarker {
  const radius = isSelected ? 17 : 14;
  return new PinLayer(position, {
    box: { left: -radius - 4, top: -radius - 4, width: radius * 2 + 8, height: radius * 2 + 12 },
    paint(ctx, x, y) {
      // Soft drop shadow without a canvas blur, which is slow
      ctx.fillStyle = 'rgba(43,38,35,0.14)';
      for (const [grow, drop] of [[3, 3], [1, 2]]) {
        ctx.beginPath();
        ctx.arc(x, y + drop, radius + grow, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = '#FAF6EE';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, radius - 2.5, 0, Math.PI * 2);
      ctx.fillStyle = isSelected ? '#C85A32' : '#2B2623';
      ctx.fill();
      ctx.fillStyle = '#FAF6EE';
      ctx.font = `700 ${isSelected ? 14 : 12}px Fraunces, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(stopNumber), x, y + 0.5);
    },
  });
}

const PHOTO_W = 30;
const PHOTO_H = 34;
const SPRITE_SCALE = 2;

/** Shrinks a photo to pin size once, so redrawing the map never touches the full preview. */
export async function loadPinImage(url: string): Promise<HTMLCanvasElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const width = PHOTO_W - 6;
  const height = PHOTO_H - 11;
  const sprite = document.createElement('canvas');
  sprite.width = width * SPRITE_SCALE;
  sprite.height = height * SPRITE_SCALE;
  const scale = Math.max(sprite.width / image.naturalWidth, sprite.height / image.naturalHeight);
  const w = image.naturalWidth * scale;
  const h = image.naturalHeight * scale;
  const ctx = sprite.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (sprite.width - w) / 2, (sprite.height - h) / 2, w, h);
  }
  return sprite;
}

export function createPhotoPin(
  position: L.LatLngExpression,
  options: { image: HTMLCanvasElement; tiltDeg: number; estimated: boolean; count: number }
): L.CircleMarker {
  const { image, tiltDeg, estimated, count } = options;
  return new PinLayer(position, {
    box: { left: -PHOTO_W / 2 - 4, top: -PHOTO_H - 10, width: PHOTO_W + 18, height: PHOTO_H + 16 },
    paint(ctx, x, y) {
      ctx.translate(x, y - PHOTO_H / 2);
      ctx.rotate((tiltDeg * Math.PI) / 180);
      const left = -PHOTO_W / 2;
      const top = -PHOTO_H / 2;
      ctx.fillStyle = 'rgba(43,38,35,0.1)';
      ctx.fillRect(left - 2, top + 1, PHOTO_W + 4, PHOTO_H + 4);
      ctx.fillRect(left - 1, top + 1, PHOTO_W + 2, PHOTO_H + 2);
      ctx.fillStyle = '#FFFDF9';
      ctx.fillRect(left, top, PHOTO_W, PHOTO_H);
      ctx.strokeStyle = estimated ? 'rgba(43,38,35,0.7)' : 'rgba(43,38,35,0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash(estimated ? [3, 2] : []);
      ctx.strokeRect(left + 0.5, top + 0.5, PHOTO_W - 1, PHOTO_H - 1);
      ctx.drawImage(image, left + 3, top + 3, PHOTO_W - 6, PHOTO_H - 11);

      if (count > 1) {
        const label = String(count);
        ctx.font = '700 11px Fraunces, serif';
        const width = Math.max(18, ctx.measureText(label).width + 8);
        const right = PHOTO_W / 2 + 10;
        ctx.beginPath();
        ctx.roundRect(right - width, top - 8, width, 18, 9);
        ctx.fillStyle = '#C85A32';
        ctx.fill();
        ctx.fillStyle = '#FAF6EE';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, right - width / 2, top + 1.5);
      }
    },
  });
}
