import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import type {
  DayEntry,
  LatLng,
  SketchPhoto,
  TimelineRoute,
  TimelineStop,
  TransportMode,
} from '../types/sketchbook';
import { createPhotoPin, createStopPin, loadPinImage } from './mapPins';
import { createRouteLine, simplifyRoute } from './mapRoutes';
import { createMapTiles } from './mapTiles';
import { clusterPins } from '../utils/clusterPins';
import { groupStops } from '../utils/groupStops';
import { readableColor, trackColor } from '../utils/readableColor';
import { isOnFoot } from '../utils/track';
import {
  formatDistance,
  formatDuration,
  formatTimeRange,
  TRANSPORT_META,
} from '../utils/transportMeta';

interface SketchMapProps {
  entries: DayEntry[];
  photos: Record<string, SketchPhoto>;
  photoUrls: Record<string, string>;
  unmatchedPhotoIds?: string[];
  rawPathPoints?: Array<{ lat: number; lng: number; time: string }>;
  selectedEntryId?: string | null;
  onSelectEntry?: (id: string) => void;
  onSelectPhoto?: (photoId: string) => void;
  distanceUnit: 'km' | 'mi';
  /** Extra controls shown on the map, beside the fit button */
  controls?: ReactNode;
}

// Shared so an omitted prop does not look like a change on every render
const NO_PHOTOS: string[] = [];
const NO_PATH: Array<{ lat: number; lng: number; time: string }> = [];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stopSummary(number: number, stop: TimelineStop): string {
  return `
    <div style="min-width: 180px; padding: 2px 0;">
      <strong>${number}. ${escapeHtml(stop.name)}</strong><br/>
      <span style="color: #56627A;">${formatTimeRange(stop.startTime, stop.endTime)}</span>
      ${
        stop.note
          ? `<div style="font: 500 19px/1.2 Caveat, cursive; margin-top: 4px;">${escapeHtml(stop.note)}</div>`
          : ''
      }
    </div>`;
}

export function SketchMap({
  entries,
  photos,
  photoUrls,
  unmatchedPhotoIds = NO_PHOTOS,
  rawPathPoints = NO_PATH,
  selectedEntryId,
  onSelectEntry,
  onSelectPhoto,
  distanceUnit,
  controls,
}: SketchMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const stopLayerRef = useRef<L.LayerGroup | null>(null);
  const photoLayerRef = useRef<L.LayerGroup | null>(null);
  const stopPinsRef = useRef<L.CircleMarker[]>([]);
  const pinImagesRef = useRef(new Map<string, HTMLCanvasElement | null>());
  const onSelectEntryRef = useRef(onSelectEntry);
  const onSelectPhotoRef = useRef(onSelectPhoto);
  onSelectEntryRef.current = onSelectEntry;
  onSelectPhotoRef.current = onSelectPhoto;
  const entryBoundsRef = useRef<Map<string, L.LatLngBounds>>(new Map());
  const allBoundsRef = useRef<L.LatLngBounds | null>(null);

  const [hiddenModes, setHiddenModes] = useState<Set<TransportMode>>(new Set());

  const pinnedPhotos = useMemo(() => {
    const ids = new Set(unmatchedPhotoIds);
    for (const e of entries) {
      if (e.kind === 'stop') for (const id of e.stop.photoIds) ids.add(id);
    }
    return [...ids].flatMap((id) => {
      const photo = photos[id];
      return photo?.coords ? [{ photo, coords: photo.coords }] : [];
    });
  }, [entries, unmatchedPhotoIds, photos]);

  const distanceByMode = useMemo(() => {
    const totals = new Map<TransportMode, number>();
    for (const e of entries) {
      if (e.kind !== 'route') continue;
      totals.set(e.route.mode, (totals.get(e.route.mode) ?? 0) + (e.route.distanceMeters || 0));
    }
    return [...totals].sort((a, b) => b[1] - a[1]);
  }, [entries]);

  const toggleMode = (mode: TransportMode) => {
    setHiddenModes((prev) => {
      const next = new Set(prev);
      if (next.has(mode)) next.delete(mode);
      else next.add(mode);
      return next;
    });
  };

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      zoomControl: true,
      scrollWheelZoom: true,
      attributionControl: true,
      // Draw routes on one canvas: hundreds of separate SVG lines make panning stutter
      preferCanvas: true,
    });

    createMapTiles().addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;
    photoLayerRef.current = L.layerGroup().addTo(map);
    stopLayerRef.current = L.layerGroup().addTo(map);

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      photoLayerRef.current = null;
      stopLayerRef.current = null;
    };
  }, []);

  // Render routes and stops
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    entryBoundsRef.current.clear();

    const boundsPoints: L.LatLngExpression[] = [];

    // 1. Faint raw path breadcrumbs (if there are no explicit routes)
    const hasRoutes = entries.some((e) => e.kind === 'route');
    if (!hasRoutes && rawPathPoints.length >= 2) {
      const latlngs: L.LatLngExpression[] = rawPathPoints.map((p) => [p.lat, p.lng]);
      L.polyline(latlngs, {
        color: '#56627A',
        weight: 3,
        opacity: 0.55,
        dashArray: '4, 6',
      }).addTo(group);
      boundsPoints.push(...latlngs);
    }

    // 2. Route polylines
    for (const entry of entries) {
      if (entry.kind !== 'route') continue;
      const route: TimelineRoute = entry.route;
      if (hiddenModes.has(route.mode)) continue;

      const meta = TRANSPORT_META[route.mode];
      const color = trackColor(route.transitColor || meta.color);
      const pts: LatLng[] =
        route.path.length >= 2 ? route.path : [route.startCoords, route.endCoords];
      const latlngs = simplifyRoute(pts);

      const isSelected = selectedEntryId === route.id;

      // Subtle paper-halo casing under line for crisp readability
      const line = createRouteLine(
        latlngs,
        {
          color,
          weight: isSelected ? meta.weight + 2 : meta.weight,
          opacity: 1,
          dashArray: meta.dashArray,
          lineCap: isOnFoot(route.mode) ? 'butt' : 'round',
          lineJoin: 'round',
        },
        {
          color: '#FFFFFF',
          weight: isSelected ? meta.weight + 7 : meta.weight + 4,
          opacity: 1,
        }
      ).addTo(group);

      const tooltipHtml = `
        <div style="font-family: Overpass, sans-serif; font-size: 14px; line-height: 1.35;">
          <strong style="color:${readableColor(color)}">${escapeHtml(
            route.transitLine || meta.label
          )}</strong><br/>
          <span>${formatDistance(route.distanceMeters, distanceUnit)}, ${formatDuration(
            route.durationMinutes
          )}</span>
        </div>
      `;
      line.bindTooltip(tooltipHtml, { sticky: true });
      line.on('click', () => onSelectEntryRef.current?.(route.id));

      // Draw tiny station dots along public transit routes
      if (route.transitStops && route.transitStops.length > 0) {
        for (const ts of route.transitStops) {
          if (!ts.coords) continue;
          L.circleMarker([ts.coords.lat, ts.coords.lng], {
            radius: 4,
            color,
            weight: 2,
            fillColor: '#FFFFFF',
            fillOpacity: 1,
          })
            .bindTooltip(`<strong>${escapeHtml(ts.name)}</strong>`, { direction: 'top' })
            .addTo(group);
        }
      }

      const routeBounds = L.latLngBounds(latlngs);
      entryBoundsRef.current.set(route.id, routeBounds);
      boundsPoints.push(...latlngs);
    }

    // 3. Stops, so the map shows them all. Their pins are drawn below.
    for (const entry of entries) {
      if (entry.kind !== 'stop') continue;
      const pos: L.LatLngTuple = [entry.stop.coords.lat, entry.stop.coords.lng];
      entryBoundsRef.current.set(entry.stop.id, L.latLngBounds([pos]));
      boundsPoints.push(pos);
    }

    // Include photo locations when choosing what the map shows
    for (const { coords } of pinnedPhotos) boundsPoints.push([coords.lat, coords.lng]);

    if (boundsPoints.length > 0) {
      const allBounds = L.latLngBounds(boundsPoints);
      allBoundsRef.current = allBounds;
      if (!selectedEntryId) {
        map.fitBounds(allBounds, { padding: [36, 36], maxZoom: 15 });
      }
    } else {
      allBoundsRef.current = null;
      map.setView([35.0116, 135.7681], 12);
    }
  }, [entries, pinnedPhotos, rawPathPoints, hiddenModes, selectedEntryId, distanceUnit]);

  // Render stop pins, grouping the ones that would cover each other at this zoom
  useEffect(() => {
    const map = mapRef.current;
    const layer = stopLayerRef.current;
    if (!map || !layer) return;
    const stops = entries.flatMap((e) => (e.kind === 'stop' ? [e.stop] : []));
    const byId = new Map(stops.map((s) => [s.id, s]));

    const draw = () => {
      layer.clearLayers();
      const points = stops.map((s, i) => {
        const { x, y } = map.project([s.coords.lat, s.coords.lng]);
        return { id: s.id, number: i + 1, x, y };
      });
      stopPinsRef.current = groupStops(points).map((group) => {
        const [first] = group.stops;
        const { lat, lng } = byId.get(first.id)!.coords;
        const isSelected = group.stops.some((s) => s.id === selectedEntryId);
        const pin = createStopPin([lat, lng], group.label, isSelected).addTo(layer);
        pin.on('click', () => {
          if (group.stops.length === 1) {
            onSelectEntryRef.current?.(first.id);
            return;
          }
          const bounds = L.latLngBounds(
            group.stops.map((s) => {
              const c = byId.get(s.id)!.coords;
              return [c.lat, c.lng] as L.LatLngTuple;
            })
          );
          const zoom = Math.min(map.getBoundsZoom(bounds, false, L.point(80, 80)), 18);
          if (zoom > map.getZoom()) map.flyTo(bounds.getCenter(), zoom, { duration: 0.5 });
        });
        pin.bindPopup(group.stops.map((s) => stopSummary(s.number, byId.get(s.id)!)).join(''), {
          maxHeight: 220,
        });
        return pin;
      });
    };

    draw();
    map.on('zoomend', draw);
    return () => {
      map.off('zoomend', draw);
    };
  }, [entries, selectedEntryId]);

  // Render photo pins: only those in view, with overlapping photos grouped into one
  useEffect(() => {
    const map = mapRef.current;
    const layer = photoLayerRef.current;
    if (!map || !layer) return;
    let cancelled = false;
    let redrawTimer: ReturnType<typeof setTimeout> | undefined;
    const images = pinImagesRef.current;
    const byId = new Map(pinnedPhotos.map((p) => [p.photo.id, p]));

    const draw = () => {
      layer.clearLayers();
      const view = map.getBounds().pad(0.15);
      const visible = pinnedPhotos.flatMap(({ photo, coords }) => {
        if (!view.contains([coords.lat, coords.lng])) return [];
        const { x, y } = map.project([coords.lat, coords.lng]);
        return [{ id: photo.id, x, y }];
      });

      for (const { ids } of clusterPins(visible)) {
        const coverId = ids.find((id) => photoUrls[id]);
        if (!coverId) continue;
        const { photo, coords } = byId.get(coverId)!;
        const image = images.get(coverId);
        if (image === undefined) {
          images.set(coverId, null);
          loadPinImage(photoUrls[coverId])
            .then((sprite) => {
              images.set(coverId, sprite);
              if (cancelled) return;
              // Several pins usually finish together, so redraw once for all of them
              clearTimeout(redrawTimer);
              redrawTimer = setTimeout(draw, 60);
            })
            .catch(() => {});
        }
        if (!image) continue;

        createPhotoPin([coords.lat, coords.lng], {
          image,
          tiltDeg: photo.tiltDeg,
          estimated: Boolean(photo.coordsEstimated),
          count: ids.length,
        })
          .on('click', () => {
            const bounds = L.latLngBounds(
              ids.map((id) => {
                const c = byId.get(id)!.coords;
                return [c.lat, c.lng] as L.LatLngTuple;
              })
            );
            const zoom = Math.min(map.getBoundsZoom(bounds, false, L.point(60, 60)), 18);
            if (ids.length > 1 && zoom > map.getZoom()) {
              map.flyTo(bounds.getCenter(), zoom, { duration: 0.5 });
            } else {
              onSelectPhotoRef.current?.(coverId);
            }
          })
          .addTo(layer);
      }
      for (const pin of stopPinsRef.current) pin.bringToFront();
    };

    draw();
    map.on('moveend', draw);
    return () => {
      cancelled = true;
      clearTimeout(redrawTimer);
      map.off('moveend', draw);
    };
  }, [pinnedPhotos, photoUrls, entries, selectedEntryId]);

  // Smoothly pan/zoom when selectedEntryId changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedEntryId) return;
    const b = entryBoundsRef.current.get(selectedEntryId);
    if (!b) return;
    if (b.getNorthEast().equals(b.getSouthWest())) {
      map.flyTo(b.getCenter(), Math.max(map.getZoom(), 15), { duration: 0.6 });
    } else {
      map.flyToBounds(b, { padding: [48, 48], maxZoom: 15, duration: 0.6 });
    }
  }, [selectedEntryId]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (map && allBoundsRef.current) {
      map.flyToBounds(allBoundsRef.current, { padding: [36, 36], maxZoom: 15, duration: 0.5 });
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="sketch-map relative min-h-0 flex-1">
        <div ref={containerRef} className="z-0 h-full w-full" />
        <div className="no-print absolute top-3 right-3 z-[400] flex gap-2">
          {controls}
          <button
            type="button"
            onClick={handleFitAll}
            title="Show the whole route"
            className="btn px-3 text-sm"
          >
            Fit route
          </button>
        </div>
      </div>

      {/* How far by each way of travelling; press one to hide it on the map */}
      {distanceByMode.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-line px-4 pt-2 pb-1.5 text-sm">
          {distanceByMode.map(([mode, meters]) => {
            const meta = TRANSPORT_META[mode];
            const isHidden = hiddenModes.has(mode);
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={!isHidden}
                title={isHidden ? 'Show on the map' : 'Hide on the map'}
                onClick={() => toggleMode(mode)}
                className={`flex items-center gap-2 hover:text-act ${isHidden ? 'text-muted line-through' : ''}`}
              >
                <span
                  className="inline-block h-1.5 w-5"
                  style={{ backgroundColor: meta.color, opacity: isHidden ? 0.3 : 1 }}
                />
                <span>
                  <span className="font-semibold">{meta.shortLabel}</span>{' '}
                  {formatDistance(meters, distanceUnit)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
