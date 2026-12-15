import type { TransportMode, WeatherSticker } from '../types/sketchbook';

export interface TransportMetaInfo {
  mode: TransportMode;
  label: string;
  shortLabel: string;
  color: string;
  softBg: string;
  dashArray?: string;
  weight: number;
  isPublicTransit: boolean;
  emoji: string;
}

export const TRANSPORT_META: Record<TransportMode, TransportMetaInfo> = {
  WALKING: {
    mode: 'WALKING',
    label: 'Walking',
    shortLabel: 'Walk',
    color: '#C85A32',
    softBg: '#F9ECE6',
    dashArray: '4, 7',
    weight: 4,
    isPublicTransit: false,
    emoji: '🚶',
  },
  SUBWAY: {
    mode: 'SUBWAY',
    label: 'Subway / Metro',
    shortLabel: 'Subway',
    color: '#2563A6',
    softBg: '#E8F0F8',
    dashArray: undefined,
    weight: 5,
    isPublicTransit: true,
    emoji: '🚇',
  },
  TRAIN: {
    mode: 'TRAIN',
    label: 'Train',
    shortLabel: 'Train',
    color: '#2D6A4F',
    softBg: '#E6F2EC',
    dashArray: undefined,
    weight: 5,
    isPublicTransit: true,
    emoji: '🚆',
  },
  TRAM: {
    mode: 'TRAM',
    label: 'Tram / Streetcar',
    shortLabel: 'Tram',
    color: '#C98A1B',
    softBg: '#FBF3E2',
    dashArray: '10, 4, 2, 4',
    weight: 4.5,
    isPublicTransit: true,
    emoji: '🚊',
  },
  BUS: {
    mode: 'BUS',
    label: 'Bus',
    shortLabel: 'Bus',
    color: '#8A3B6B',
    softBg: '#F5EBF1',
    dashArray: '10, 6',
    weight: 4.5,
    isPublicTransit: true,
    emoji: '🚌',
  },
  FERRY: {
    mode: 'FERRY',
    label: 'Ferry / Boat',
    shortLabel: 'Ferry',
    color: '#1F7A8C',
    softBg: '#E5F3F5',
    dashArray: '2, 6',
    weight: 4.5,
    isPublicTransit: true,
    emoji: '⛴️',
  },
  CAR: {
    mode: 'CAR',
    label: 'Car / Taxi',
    shortLabel: 'Car',
    color: '#7F5539',
    softBg: '#F3ECE7',
    dashArray: undefined,
    weight: 3.5,
    isPublicTransit: false,
    emoji: '🚗',
  },
  CYCLING: {
    mode: 'CYCLING',
    label: 'Cycling',
    shortLabel: 'Bike',
    color: '#6B8E23',
    softBg: '#EFF4E4',
    dashArray: '6, 5',
    weight: 4,
    isPublicTransit: false,
    emoji: '🚲',
  },
  FLYING: {
    mode: 'FLYING',
    label: 'Flight',
    shortLabel: 'Flight',
    color: '#4A5568',
    softBg: '#EDF0F4',
    dashArray: '12, 8',
    weight: 3.5,
    isPublicTransit: false,
    emoji: '✈️',
  },
  OTHER: {
    mode: 'OTHER',
    label: 'Transit',
    shortLabel: 'Other',
    color: '#6E655D',
    softBg: '#F0EDE8',
    dashArray: '6, 6',
    weight: 3.5,
    isPublicTransit: false,
    emoji: '🧭',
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
  { id: 'partly-cloudy', emoji: '⛅', label: 'Partly Cloudy' },
  { id: 'breezy', emoji: '🍃', label: 'Crisp & Breezy' },
  { id: 'rainy', emoji: '🌧️', label: 'Rainy' },
  { id: 'snowy', emoji: '❄️', label: 'Snowy' },
  { id: 'starry', emoji: '🌙', label: 'Clear Evening' },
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
  return mins === 0 ? `${hrs} hr` : `${hrs}h ${mins}m`;
}

// Creating a formatter is slow, so share one between all the cards
const clockFormat = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' });

export function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return clockFormat.format(d);
}

export function formatTimeRange(startIso: string, endIso: string): string {
  const s = formatClockTime(startIso);
  const e = formatClockTime(endIso);
  if (s && e && s !== e) return `${s} – ${e}`;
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

export function formatShortDate(yyyyMmDd: string): string {
  const parts = yyyyMmDd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return yyyyMmDd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}
