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
  /** Result of looking this leg up against OpenStreetMap's public transport lines */
  lineMatch?: TransitLineMatch;
  /** How the leg was before GPS cleanup, for undo */
  beforeCleanup?: Pick<TimelineRoute, 'path' | 'distanceMeters'>;
  /** The separate legs this one was joined from, for undo */
  joinedFrom?: TimelineRoute[];
  /** Set when this is one part of a recorded ride that used more than one line */
  change?: RideChange;
}

/** Where a part belongs in the ride it was split from. */
export interface RideChange {
  /** Id of the whole ride, which its first part has too */
  rideId: string;
  /** 0 for the first part */
  part: number;
  /** Where the traveller changed to this line, e.g. "Change at Karasuma Oike" */
  at?: string;
  /** The ride as it was recorded, kept on the first part so it can be put back */
  whole?: TimelineRoute;
}

/** One way a ride may have gone, using several lines. */
export interface TransitWay {
  id: string;
  /** The parts, each with its own lines looked up but not drawn on them yet */
  parts: TimelineRoute[];
}

/** A timed GPS point from the Timeline. */
export interface PathPoint extends LatLng {
  time: string;
  /** How far off the phone said it may be, when the export says so */
  accuracyMeters?: number;
}

/** What GPS cleanup changed in a trip. */
export interface CleanupSummary {
  strayPoints: number;
  tidiedRides: number;
  joinedLegs: number;
}

/** A real public transport line this leg may have been on, cut to the part that was ridden. */
export interface TransitLineCandidate {
  osmId: number;
  line: string;
  color?: string;
  operator?: string;
  path: LatLng[];
  stops: TransitStop[];
  /** Average metres between the GPS trail and the line's track; lower is better */
  offTrackMeters: number;
}

export interface TransitLineMatch {
  /** matched: one line picked. choose: several lines fit, waiting on the user. none: nothing fits */
  status: 'matched' | 'choose' | 'none';
  candidates: TransitLineCandidate[];
  chosenOsmId?: number;
  /** The user picked this line, so the same trip on another day can reuse it */
  pickedByUser?: boolean;
  /** The user said none of the lines is right, so do not look again by itself */
  dismissed?: boolean;
  /** Ways to make this ride with a change of line, when no single line fits */
  ways?: TransitWay[];
  chosenWay?: string;
  /** Changes of line have been looked for */
  changesChecked?: boolean;
  /** The leg as it was before a line was applied, so it can be put back */
  original?: Pick<TimelineRoute, 'path' | 'transitLine' | 'transitColor' | 'transitStops'>;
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
  rawPathPoints: PathPoint[];
  /** GPS points removed by cleanup, kept for undo */
  strayPoints?: PathPoint[];
  stats: DayStats;
}

/** This computer's link to the trip's copy in Google Drive. */
export interface OnlineCopy {
  fileId: string;
  /** Which save this computer has. A different one in Drive means another computer saved since. */
  saveId: string;
  savedAt: string;
  /** Edited here since then */
  changed?: boolean;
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
  /** Set while GPS cleanup is applied */
  cleanup?: CleanupSummary;
  online?: OnlineCopy;
  days: SketchbookDay[];
  photos: Record<string, SketchPhoto>;
}

export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;
  googleClientId: string;
  distanceUnit: 'km' | 'mi';
  autoReverseGeocode: boolean;
  autoMatchTransitLines: boolean;
}

export interface ParsedTimelineData {
  stops: TimelineStop[];
  routes: TimelineRoute[];
  pathPoints: PathPoint[];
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
  autoMatchTransitLines: true,
};
