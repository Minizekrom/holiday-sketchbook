export type TransportMode =
  | 'WALKING'
  | 'SUBWAY'
  | 'TRAIN'
  | 'TRAM'
  | 'BUS'
  | 'FERRY'
  | 'CAR'
  | 'CYCLING'
  | 'FLYING'
  | 'OTHER';

export interface LatLng {
  lat: number;
  lng: number;
}

/** From `at` (epoch ms) onwards, local time was `minutes` ahead of UTC. */
export interface UtcOffset {
  at: number;
  minutes: number;
}

export interface TransitStop {
  name: string;
  coords?: LatLng;
  time?: string;
}

export interface TimelineStop {
  id: string;
  name: string;
  address?: string;
  placeId?: string;
  semanticType?: string;
  coords: LatLng;
  /** Local time at the stop, without a zone */
  startTime: string;
  endTime: string;
  /** Real start, to keep the order right when a day crosses time zones */
  startUtc?: string;
  durationMinutes: number;
  note?: string;
  photoIds: string[];
  isUnnamed?: boolean;
}

export interface TimelineRoute {
  id: string;
  mode: TransportMode;
  rawActivityType?: string;
  startTime: string;
  endTime: string;
  startUtc?: string;
  durationMinutes: number;
  distanceMeters: number;
  startCoords: LatLng;
  endCoords: LatLng;
  path: LatLng[];
  transitLine?: string;
  transitColor?: string;
  transitStops?: TransitStop[];
  fromPlaceName?: string;
  toPlaceName?: string;
  note?: string;
}

export interface SketchPhoto {
  id: string;
  fileName: string;
  takenAt?: string;
  coords?: LatLng;
  /** True when coords were worked out from the Timeline instead of the photo itself */
  coordsEstimated?: boolean;
  caption?: string;
  aiGeneratedCaption?: boolean;
  source: 'upload' | 'google-picker' | 'demo';
  mimeType: string;
  demoDataUrl?: string;
  width?: number;
  height?: number;
  tiltDeg: number;
  assignedDayDate?: string;
  assignedStopId?: string;
}

export type DayEntry =
  | { kind: 'stop'; stop: TimelineStop }
  | { kind: 'route'; route: TimelineRoute };

export interface DayStats {
  totalDistanceMeters: number;
  walkingMeters: number;
  transitMeters: number;
  drivingMeters: number;
  flightMeters: number;
  cyclingMeters: number;
  stopCount: number;
  photoCount: number;
  modesUsed: TransportMode[];
  distanceByMode: Partial<Record<TransportMode, number>>;
}

export type WeatherSticker = 'sunny' | 'partly-cloudy' | 'rainy' | 'snowy' | 'starry' | 'breezy';

export interface SketchbookDay {
  date: string; // YYYY-MM-DD
  dayNumber: number;
  title: string;
  summary: string;
  weatherSticker?: WeatherSticker;
  entries: DayEntry[];
  unmatchedPhotoIds: string[];
  rawPathPoints: Array<{ lat: number; lng: number; time: string }>;
  stats: DayStats;
}

export interface HolidayTrip {
  id: string;
  title: string;
  subtitle?: string;
  dateStart: string;
  dateEnd: string;
  createdAt: string;
  updatedAt: string;
  isDemo?: boolean;
  /** Missing on trips saved before times were stored as holiday-local */
  utcOffsets?: UtcOffset[];
  days: SketchbookDay[];
  photos: Record<string, SketchPhoto>;
}

export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;
  googleClientId: string;
  distanceUnit: 'km' | 'mi';
  autoReverseGeocode: boolean;
}

export interface ParsedTimelineData {
  stops: TimelineStop[];
  routes: TimelineRoute[];
  pathPoints: Array<{ lat: number; lng: number; time: string }>;
  detectedFormats: string[];
  utcOffsets: UtcOffset[];
  minDate?: string;
  maxDate?: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  googleClientId: '',
  distanceUnit: 'km',
  autoReverseGeocode: true,
};
