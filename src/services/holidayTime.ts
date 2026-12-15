import tzLookup from '@photostructure/tz-lookup';
import type { LatLng, SketchPhoto, UtcOffset } from '../types/sketchbook';

/**
 * Trips are shown in the time of the place, not of the laptop. Holiday times are stored without
 * a zone ("2025-06-10T16:00:00"), so `new Date()` shows the same clock time on any computer.
 * Times that still end in "Z" or "+02:00" are real instants that have not been localised yet.
 */
const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
const offsetCache = new Map<string, number>();

export function isInstant(time: string): boolean {
  return HAS_ZONE.test(time);
}

function offsetMinutes(ms: number, zone: string): number {
  // Zone rules only change on the quarter hour, so one lookup per quarter hour is enough
  const slot = Math.floor(ms / (HOUR_MS / 4));
  const key = `${zone}|${slot}`;
  const cached = offsetCache.get(key);
  if (cached !== undefined) return cached;

  let format = formatters.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(zone, format);
  }
  const start = slot * (HOUR_MS / 4);
  const part: Record<string, number> = {};
  for (const p of format.formatToParts(start)) part[p.type] = Number(p.value);
  const wall = Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
  const minutes = Math.round((wall - start) / MINUTE_MS);
  offsetCache.set(key, minutes);
  return minutes;
}

export function offsetAt(instant: string, coords: LatLng): number {
  return offsetMinutes(new Date(instant).getTime(), tzLookup(coords.lat, coords.lng));
}

function shift(instant: string, minutes: number): string {
  return new Date(new Date(instant).getTime() + minutes * MINUTE_MS).toISOString().slice(0, 19);
}

/** The time on the clock at a place. Times that are already local are returned unchanged. */
export function toHolidayTime(time: string, coords: LatLng): string {
  return isInstant(time) ? shift(time, offsetAt(time, coords)) : time;
}

/** Drops the zone from a Date built from wall-clock parts, such as a camera's EXIF time. */
export function wallClock(date: Date): string {
  return shift(date.toISOString(), -date.getTimezoneOffset());
}

/** Lists each change of UTC offset along a journey, so times without a place can be localised. */
export function collectOffsets(samples: Array<{ time: string; coords: LatLng }>): UtcOffset[] {
  const sorted = samples
    .filter((s) => isInstant(s.time))
    .map((s) => ({ at: new Date(s.time).getTime(), minutes: offsetAt(s.time, s.coords) }))
    .sort((a, b) => a.at - b.at);
  return sorted.filter((s, i) => i === 0 || s.minutes !== sorted[i - 1].minutes);
}

/** Gives a photo its local time from its own location, else from where the Timeline was then. */
export function localizePhoto(photo: SketchPhoto, offsets: UtcOffset[]): SketchPhoto {
  if (!photo.takenAt || !isInstant(photo.takenAt)) return photo;
  if (photo.coords) return { ...photo, takenAt: toHolidayTime(photo.takenAt, photo.coords) };
  if (offsets.length === 0) return photo;
  const ms = new Date(photo.takenAt).getTime();
  const current = offsets.filter((o) => o.at <= ms).pop() ?? offsets[0];
  return { ...photo, takenAt: shift(photo.takenAt, current.minutes) };
}

/** The reverse, for trips saved with real instants: turns a local photo time into an instant. */
export function photoToInstant(photo: SketchPhoto, offsets: UtcOffset[]): SketchPhoto {
  if (!photo.takenAt || isInstant(photo.takenAt) || offsets.length === 0) return photo;
  const wallMs = new Date(`${photo.takenAt}Z`).getTime();
  const current = offsets.filter((o) => o.at + o.minutes * MINUTE_MS <= wallMs).pop() ?? offsets[0];
  return { ...photo, takenAt: new Date(wallMs - current.minutes * MINUTE_MS).toISOString() };
}
