import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Maximize2 } from 'lucide-react';
import type {
  DayEntry,
  LatLng,
  SketchPhoto,
  TimelineRoute,
  TimelineStop,
  TransportMode,
} from '../types/sketchbook';
import { clusterPins } from '../utils/clusterPins';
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
  heightClass?: string;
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
  heightClass = 'h-[360px] lg:h-[420px]',
}: SketchMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const photoLayerRef = useRef<L.LayerGroup | null>(null);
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

  const modesPresent = useMemo(() => {
    const set = new Set<TransportMode>();
    for (const e of entries) {
      if (e.kind === 'route') set.add(e.route.mode);
    }
    return Array.from(set);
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
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;
    photoLayerRef.current = L.layerGroup().addTo(map);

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
        color: '#6E655D',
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
      const color = route.transitColor || meta.color;
      const pts: LatLng[] =
        route.path.length >= 2 ? route.path : [route.startCoords, route.endCoords];
      const latlngs: L.LatLngExpression[] = pts.map((p) => [p.lat, p.lng]);

      const isSelected = selectedEntryId === route.id;

      // Subtle paper-halo casing under line for crisp readability
      L.polyline(latlngs, {
        color: '#FAF6EE',
        weight: (isSelected ? meta.weight + 4 : meta.weight + 2.5),
        opacity: 0.85,
        interactive: false,
      }).addTo(group);

      const line = L.polyline(latlngs, {
        color,
        weight: isSelected ? meta.weight + 2 : meta.weight,
        opacity: isSelected ? 1 : 0.88,
        dashArray: meta.dashArray,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);

      const tooltipHtml = `
        <div style="font-family: Lora, serif; font-size: 12px; line-height: 1.35;">
          <strong style="color:${color}">${meta.emoji} ${escapeHtml(
            route.transitLine || meta.label
          )}</strong><br/>
          <span>${formatDistance(route.distanceMeters, distanceUnit)} · ${formatDuration(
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
            fillColor: '#FAF6EE',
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

    // 3. Numbered ink stop pins
    let stopNum = 0;
    for (const entry of entries) {
      if (entry.kind !== 'stop') continue;
      stopNum++;
      const stop: TimelineStop = entry.stop;
      const isSelected = selectedEntryId === stop.id;
      const pos: L.LatLngExpression = [stop.coords.lat, stop.coords.lng];

      const icon = L.divIcon({
        className: 'sketch-stop-pin',
        html: `
          <div style="
            width: ${isSelected ? 34 : 28}px;
            height: ${isSelected ? 34 : 28}px;
            border-radius: 9999px;
            background: ${isSelected ? '#C85A32' : '#2B2623'};
            color: #FAF6EE;
            border: 2.5px solid #FAF6EE;
            box-shadow: 0 3px 8px rgba(43,38,35,0.35);
            display: flex;
            align-items: center;
            justify-content: center;
            font-family: 'Fraunces', serif;
            font-weight: 700;
            font-size: ${isSelected ? 14 : 12}px;
            transform: translate(-50%, -50%);
            transition: all 0.15s ease;
          ">${stopNum}</div>
        `,
        iconSize: [0, 0],
      });

      const marker = L.marker(pos, { icon, zIndexOffset: isSelected ? 500 : 200 }).addTo(group);
      marker.bindPopup(`
        <div style="min-width: 170px;">
          <div style="font-family: 'Fraunces', serif; font-weight: 600; font-size: 14px; margin-bottom: 2px;">
            ${stopNum}. ${escapeHtml(stop.name)}
          </div>
          <div style="font-size: 11px; color: #6E655D;">
            ${formatTimeRange(stop.startTime, stop.endTime)} · ${formatDuration(stop.durationMinutes)}
          </div>
          ${
            stop.note
              ? `<div style="margin-top: 6px; font-family: 'Caveat', cursive; font-size: 16px; color: #2B2623;">"${escapeHtml(
                  stop.note
                )}"</div>`
              : ''
          }
        </div>
      `);
      marker.on('click', () => onSelectEntryRef.current?.(stop.id));

      entryBoundsRef.current.set(stop.id, L.latLngBounds([pos]));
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

  // Render photo pins: only those in view, with overlapping photos grouped into one
  useEffect(() => {
    const map = mapRef.current;
    const layer = photoLayerRef.current;
    if (!map || !layer) return;

    const draw = () => {
      layer.clearLayers();
      const view = map.getBounds().pad(0.15);
      const byId = new Map(pinnedPhotos.map((p) => [p.photo.id, p]));
      const visible = pinnedPhotos.flatMap(({ photo, coords }) => {
        if (!view.contains([coords.lat, coords.lng])) return [];
        const { x, y } = map.project([coords.lat, coords.lng]);
        return [{ id: photo.id, x, y }];
      });

      for (const { ids } of clusterPins(visible)) {
        const coverId = ids.find((id) => photoUrls[id]);
        if (!coverId) continue;
        const { photo, coords } = byId.get(coverId)!;
        const border = photo.coordsEstimated
          ? '1px dashed rgba(43,38,35,0.7)'
          : '1px solid rgba(43,38,35,0.35)';
        const badge =
          ids.length > 1
            ? `<span style="
                position: absolute; top: -8px; right: -10px; min-width: 18px; padding: 0 4px;
                border-radius: 9999px; background: #C85A32; color: #FAF6EE;
                font: 700 11px/18px 'Fraunces', serif; text-align: center;
              ">${ids.length}</span>`
            : '';
        const icon = L.divIcon({
          className: 'sketch-photo-pin',
          html: `
            <div style="
              position: relative;
              width: 30px;
              height: 34px;
              background: #FFFDF9;
              padding: 2px 2px 7px 2px;
              border: ${border};
              box-shadow: 0 3px 8px rgba(43,38,35,0.28);
              transform: translate(-50%, -100%) rotate(${photo.tiltDeg}deg);
              cursor: pointer;
            ">
              <img src="${photoUrls[coverId]}" style="width: 100%; height: 100%; object-fit: cover; display: block;" />
              ${badge}
            </div>
          `,
          iconSize: [0, 0],
        });
        L.marker([coords.lat, coords.lng], { icon, zIndexOffset: 100 })
          .on('click', () => {
            const bounds = L.latLngBounds(
              ids.map((id) => {
                const c = byId.get(id)!.coords;
                return [c.lat, c.lng] as L.LatLngTuple;
              })
            );
            const zoom = Math.min(map.getBoundsZoom(bounds, false, L.point(60, 60)), 18);
            if (ids.length > 1 && zoom > map.getZoom()) map.flyTo(bounds.getCenter(), zoom, { duration: 0.5 });
            else onSelectPhotoRef.current?.(coverId);
          })
          .addTo(layer);
      }
    };

    draw();
    map.on('moveend', draw);
    return () => {
      map.off('moveend', draw);
    };
  }, [pinnedPhotos, photoUrls]);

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
    <div className="ink-box tape-strip overflow-hidden">
      <div className={`sketch-map relative w-full ${heightClass}`}>
        <div ref={containerRef} className="h-full w-full z-0" />
        <button
          type="button"
          onClick={handleFitAll}
          title="Fit full day route"
          className="no-print absolute top-3 right-3 z-[400] flex items-center gap-1.5 rounded-full border border-[#2B2623]/25 bg-[#FAF6EE]/95 px-2.5 py-1 text-xs font-medium text-[#2B2623] shadow-sm hover:bg-[#F2E9D8] cursor-pointer"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          <span>Fit Route</span>
        </button>
      </div>

      {/* Interactive Transport Legend */}
      {modesPresent.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[#2B2623]/15 bg-[#F6EFE2] px-3 py-2">
          <span className="mr-1 text-[11px] uppercase tracking-wider text-[#6E655D] font-mono-ticket">
            Routes:
          </span>
          {modesPresent.map((mode) => {
            const meta = TRANSPORT_META[mode];
            const isHidden = hiddenModes.has(mode);
            return (
              <button
                key={mode}
                type="button"
                onClick={() => toggleMode(mode)}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition cursor-pointer ${
                  isHidden
                    ? 'border-[#2B2623]/15 bg-transparent text-[#6E655D]/60 line-through'
                    : 'border-[#2B2623]/20 bg-[#FAF6EE] text-[#2B2623]'
                }`}
              >
                <span
                  className="inline-block h-1.5 w-4 rounded-full"
                  style={{
                    backgroundColor: meta.color,
                    opacity: isHidden ? 0.3 : 1,
                  }}
                />
                <span>
                  {meta.emoji} {meta.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
