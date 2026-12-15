import L from 'leaflet';
import type { LatLng } from '../types/sketchbook';

const DETAIL_ZOOM = 17;
const TOLERANCE_PX = 2; // about 2 metres on the ground

const simplified = new WeakMap<LatLng[], L.LatLng[]>();

/** Drops route points that make no visible difference. Remembered per route. */
export function simplifyRoute(path: LatLng[]): L.LatLng[] {
  let result = simplified.get(path);
  if (!result) {
    const points = path.map((p) => L.CRS.EPSG3857.latLngToPoint(L.latLng(p.lat, p.lng), DETAIL_ZOOM));
    result = L.LineUtil.simplify(points, TOLERANCE_PX).map((p) =>
      L.CRS.EPSG3857.pointToLatLng(p, DETAIL_ZOOM)
    );
    simplified.set(path, result);
  }
  return result;
}

interface HaloPolyline extends L.Polyline {
  halo: L.PolylineOptions;
}

/** A route with a pale outline, drawn as one line so its points are only worked out once. */
const HaloLine = L.Polyline.extend({
  initialize(this: HaloPolyline, path: L.LatLng[], options: L.PolylineOptions, halo: L.PolylineOptions) {
    (L.Polyline.prototype as unknown as { initialize: (p: L.LatLng[], o: object) => void })
      .initialize.call(this, path, options);
    this.halo = halo;
  },
  _updatePath(this: HaloPolyline) {
    const draw = (L.Polyline.prototype as unknown as { _updatePath: () => void })._updatePath;
    const line = this.options;
    this.options = { ...line, dashArray: undefined, _dashArray: undefined, ...this.halo } as L.PolylineOptions;
    draw.call(this);
    this.options = line;
    draw.call(this);
  },
}) as unknown as new (
  path: L.LatLng[],
  options: L.PolylineOptions,
  halo: L.PolylineOptions
) => L.Polyline;

export function createRouteLine(
  path: L.LatLng[],
  options: L.PolylineOptions,
  halo: L.PolylineOptions
): L.Polyline {
  return new HaloLine(path, options, halo);
}
