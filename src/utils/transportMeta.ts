import type { TransportMode, WeatherSticker } from '../types/sketchbook';

export interface TransportMetaInfo {
  mode: TransportMode;
  label: string;
  shortLabel: string;
  color: string;
  dashArray?: string;
  weight: number;
  isPublicTransit: boolean;
}

export const TRANSPORT_META: Record<TransportMode, TransportMetaInfo> = {
  WALKING: {
    mode: 'WALKING',
    label: 'Walk',
    shortLabel: 'Walk',
    color: '#C2410C',
    dashArray: '4, 7',
    weight: 4,
    isPublicTransit: false,
  },
  SUBWAY: {
    mode: 'SUBWAY',
    label: 'Subway',
    shortLabel: 'Subway',
    color: '#2563A6',
    dashArray: undefined,
    weight: 5,
    isPublicTransit: true,
  },
  TRAIN: {
    mode: 'TRAIN',
    label: 'Train',
    shortLabel: 'Train',
    color: '#1E6B45',
    dashArray: undefined,
    weight: 5,
    isPublicTransit: true,
  },
  TRAM: {
    mode: 'TRAM',
    label: 'Tram',
    shortLabel: 'Tram',
    color: '#9A6700',
    dashArray: undefined,
    weight: 4.5,
    isPublicTransit: true,
  },
  BUS: {
    mode: 'BUS',
    label: 'Bus',
    shortLabel: 'Bus',
    color: '#8A3B6B',
    dashArray: undefined,
    weight: 4.5,
    isPublicTransit: true,
  },
  FERRY: {
    mode: 'FERRY',
    label: 'Ferry',
    shortLabel: 'Ferry',
    color: '#1F7A8C',
    dashArray: '2, 6',
    weight: 4.5,
    isPublicTransit: true,
  },
  CAR: {
    mode: 'CAR',
    label: 'Car',
    shortLabel: 'Car',
    color: '#7F5539',
    dashArray: undefined,
    weight: 3.5,
    isPublicTransit: false,
  },
  CYCLING: {
    mode: 'CYCLING',
    label: 'Cycling',
    shortLabel: 'Bike',
    color: '#4D7C0F',
    dashArray: '6, 5',
    weight: 4,
    isPublicTransit: false,
  },
  FLYING: {
    mode: 'FLYING',
    label: 'Flight',
    shortLabel: 'Flight',
    color: '#4A5568',
    dashArray: '12, 8',
    weight: 3.5,
    isPublicTransit: false,
  },
  OTHER: {
    mode: 'OTHER',
    label: 'Other travel',
    shortLabel: 'Other',
    color: '#56627A',
    dashArray: '6, 6',
    weight: 3.5,
    isPublicTransit: false,
  },
};

export const ALL_TRANSPORT_MODES: TransportMode[] = [
  'WALKING',
  'SUBWAY',
  'TRAIN',
  'TRAM',
  'BUS',
  'FERRY',
  'CYCLING',
  'CAR',
  'FLYING',
  'OTHER',
];

export const WEATHER_STICKERS: Array<{ id: WeatherSticker; emoji: string; label: string }> = [
  { id: 'sunny', emoji: '☀️', label: 'Sunny' },
  { id: 'partly-cloudy', emoji: '⛅', label: 'Partly cloudy' },
  { id: 'breezy', emoji: '🍃', label: 'Breezy' },
  { id: 'rainy', emoji: '🌧️', label: 'Rainy' },
  { id: 'snowy', emoji: '❄️', label: 'Snowy' },
  { id: 'starry', emoji: '🌙', label: 'Clear evening' },
];

export function formatDistance(meters: number, unit: 'km' | 'mi' = 'km'): string {
  if (!Number.isFinite(meters) || meters <= 0) return unit === 'mi' ? '0 mi' : '0 m';
  if (unit === 'mi') {
    const miles = meters / 1609.344;
    if (miles < 0.1) {
      const feet = Math.round(meters * 3.28084);
      return `${feet} ft`;
    }
    return miles < 10 ? `${miles.toFixed(1)} mi` : `${Math.round(miles)} mi`;
  }
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  const km = meters / 1000;
  return km < 100 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

export function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '< 1 min';
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} min`;
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins === 0 ? `${hrs} hr` : `${hrs} hr ${mins} min`;
}

// Creating a formatter is slow, so share one between all the cards
const clockFormat = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });

export function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return clockFormat.format(d);
}

export function formatTimeRange(startIso: string, endIso: string): string {
  const s = formatClockTime(startIso);
  const e = formatClockTime(endIso);
  if (s && e && s !== e) return `${s} to ${e}`;
  return s || e || '';
}

export function formatFriendlyDate(yyyyMmDd: string): string {
  const parts = yyyyMmDd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return yyyyMmDd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** "Tuesday 14 October", in the order the reader's language uses. */
export function formatLongDate(yyyyMmDd: string): string {
  const parts = yyyyMmDd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return yyyyMmDd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}

export function formatShortDate(yyyyMmDd: string): string {
  const parts = yyyyMmDd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return yyyyMmDd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}
