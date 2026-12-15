import type { HolidayTrip, LatLng, TimelineStop } from '../types/sketchbook';
import { getCachedGeocode, setCachedGeocode } from './storage';

interface NominatimResponse {
  name?: string;
  display_name?: string;
  address?: {
    tourism?: string;
    amenity?: string;
    shop?: string;
    leisure?: string;
    historic?: string;
    building?: string;
    railway?: string;
    station?: string;
    road?: string;
    neighbourhood?: string;
    suburb?: string;
    quarter?: string;
    city?: string;
    town?: string;
    village?: string;
    country?: string;
  };
}

function coordKey(coords: LatLng): string {
  return `${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

function pickBestPlaceName(data: NominatimResponse): { name: string; address?: string } | null {
  const addr = data.address;
  const primary =
    data.name?.trim() ||
    addr?.tourism ||
    addr?.historic ||
    addr?.amenity ||
    addr?.leisure ||
    addr?.station ||
    addr?.railway ||
    addr?.shop ||
    addr?.building ||
    addr?.road ||
    addr?.neighbourhood ||
    addr?.suburb ||
    addr?.city ||
    addr?.town ||
    addr?.village;

  if (!primary) return null;

  const locality = addr?.neighbourhood || addr?.suburb || addr?.quarter || addr?.city || addr?.town;
  const addressParts = [addr?.road, locality, addr?.country].filter(
    (p): p is string => Boolean(p && p !== primary)
  );

  return {
    name: primary,
    address: addressParts.length > 0 ? addressParts.join(', ') : data.display_name,
  };
}

export async function reverseGeocodeCoords(
  coords: LatLng,
  signal?: AbortSignal
): Promise<{ name: string; address?: string } | null> {
  const key = coordKey(coords);
  const cached = await getCachedGeocode(key);
  if (cached) return cached;

  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
    coords.lat
  )}&lon=${encodeURIComponent(coords.lng)}&zoom=17&addressdetails=1`;

  const res = await fetch(url, {
    signal,
    headers: {
      Accept: 'application/json',
    },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as NominatimResponse;
  const best = pickBestPlaceName(data);
  if (best) {
    await setCachedGeocode(key, best.name, best.address);
  }
  return best;
}

/**
 * Politely reverse-geocodes all unnamed stops in a trip using OpenStreetMap Nominatim
 * (with local IndexedDB cache and 1.1s spacing between uncached network calls).
 */
export async function geocodeUnnamedStopsInTrip(
  trip: HolidayTrip,
  onProgress?: (done: number, total: number, currentName?: string) => void,
  signal?: AbortSignal
): Promise<HolidayTrip> {
  const unnamedTargets: Array<{ dayIndex: number; entryIndex: number; stop: TimelineStop }> = [];

  trip.days.forEach((day, dayIndex) => {
    day.entries.forEach((entry, entryIndex) => {
      if (entry.kind === 'stop' && entry.stop.isUnnamed) {
        unnamedTargets.push({ dayIndex, entryIndex, stop: entry.stop });
      }
    });
  });

  if (unnamedTargets.length === 0) return trip;

  const updatedDays = trip.days.map((d) => ({
    ...d,
    entries: d.entries.map((e) =>
      e.kind === 'stop' ? { kind: 'stop' as const, stop: { ...e.stop } } : { kind: 'route' as const, route: { ...e.route } }
    ),
  }));

  let networkCalls = 0;

  for (let i = 0; i < unnamedTargets.length; i++) {
    if (signal?.aborted) break;
    const { dayIndex, entryIndex, stop } = unnamedTargets[i];
    const key = coordKey(stop.coords);
    const cached = await getCachedGeocode(key);

    let result = cached ?? null;
    if (!result) {
      if (networkCalls > 0) {
        await sleep(1100, signal);
      }
      try {
        result = await reverseGeocodeCoords(stop.coords, signal);
        networkCalls++;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') break;
      }
    }

    if (result) {
      const targetEntry = updatedDays[dayIndex].entries[entryIndex];
      if (targetEntry.kind === 'stop') {
        targetEntry.stop.name = result.name;
        if (!targetEntry.stop.address && result.address) {
          targetEntry.stop.address = result.address;
        }
        targetEntry.stop.isUnnamed = false;
      }
    }

    onProgress?.(i + 1, unnamedTargets.length, result?.name);
  }

  // Refresh route fromPlaceName / toPlaceName & default day titles where helpful
  for (const day of updatedDays) {
    for (let i = 0; i < day.entries.length; i++) {
      const entry = day.entries[i];
      if (entry.kind !== 'route') continue;
      for (let prev = i - 1; prev >= 0; prev--) {
        if (day.entries[prev].kind === 'stop') {
          entry.route.fromPlaceName = (day.entries[prev] as { kind: 'stop'; stop: TimelineStop }).stop.name;
          break;
        }
      }
      for (let next = i + 1; next < day.entries.length; next++) {
        if (day.entries[next].kind === 'stop') {
          entry.route.toPlaceName = (day.entries[next] as { kind: 'stop'; stop: TimelineStop }).stop.name;
          break;
        }
      }
    }
  }

  return {
    ...trip,
    days: updatedDays,
    updatedAt: new Date().toISOString(),
  };
}
