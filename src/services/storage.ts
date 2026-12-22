import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type HolidayTrip,
} from '../types/sketchbook';

interface WanderSketchDB extends DBSchema {
  trips: {
    key: string;
    value: HolidayTrip;
  };
  photoBlobs: {
    key: string;
    value: { id: string; blob: Blob };
  };
  settings: {
    key: string;
    value: { key: string; value: AppSettings };
  };
  geocodeCache: {
    key: string;
    value: { key: string; name: string; address?: string };
  };
}

let dbPromise: Promise<IDBPDatabase<WanderSketchDB>> | null = null;

function getDb(): Promise<IDBPDatabase<WanderSketchDB>> {
  if (!dbPromise) {
    dbPromise = openDB<WanderSketchDB>('wandersketch-db', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('trips')) {
          db.createObjectStore('trips', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('photoBlobs')) {
          db.createObjectStore('photoBlobs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('geocodeCache')) {
          db.createObjectStore('geocodeCache', { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

// Other tabs keep their own copy of every trip, and would save an old one over a newer one
let otherTabs: BroadcastChannel | undefined;
const tabChannel = () => (otherTabs ??= new BroadcastChannel('wandersketch-trips'));

/** Calls back with a trip another tab just saved. Returns how to stop listening. */
export function onTripSavedElsewhere(show: (trip: HolidayTrip) => void): () => void {
  const onMessage = async ({ data }: MessageEvent<string>) => {
    const trip = await (await getDb()).get('trips', data);
    if (trip) show(trip);
  };
  const channel = tabChannel();
  channel.addEventListener('message', onMessage);
  return () => channel.removeEventListener('message', onMessage);
}

export async function loadTrips(): Promise<HolidayTrip[]> {
  const db = await getDb();
  const trips = await db.getAll('trips');
  return trips.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveTrip(trip: HolidayTrip): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('trips', 'readwrite');
  const saved = tx.store.put({ ...trip, updatedAt: new Date().toISOString() });
  // Committing now lets the save finish even if the page is being closed
  tx.commit();
  // Told now because this page may be closing. Their read waits until this save is done.
  tabChannel().postMessage(trip.id);
  await Promise.all([saved, tx.done]);
}

export async function deleteTrip(tripId: string, photoIds: string[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['trips', 'photoBlobs'], 'readwrite');
  await tx.objectStore('trips').delete(tripId);
  for (const pid of photoIds) {
    await tx.objectStore('photoBlobs').delete(pid);
    await tx.objectStore('photoBlobs').delete(thumbKey(pid));
  }
  await tx.done;
}

export async function savePhotoBlobs(blobs: Record<string, Blob>): Promise<void> {
  const entries = Object.entries(blobs);
  if (entries.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('photoBlobs', 'readwrite');
  for (const [id, blob] of entries) {
    await tx.store.put({ id, blob });
  }
  await tx.done;
}

export async function deletePhotoBlobs(photoIds: string[]): Promise<void> {
  if (photoIds.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('photoBlobs', 'readwrite');
  for (const id of photoIds) {
    void tx.store.delete(id);
    void tx.store.delete(thumbKey(id));
  }
  await tx.done;
}

/** Asks the browser not to clear trips and photos when the disk gets full. It may say no. */
export async function protectStorage(): Promise<void> {
  try {
    if (!(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // Not supported here, and everything else still works
  }
}

export async function getPhotoBlob(photoId: string): Promise<Blob | undefined> {
  const db = await getDb();
  const rec = await db.get('photoBlobs', photoId);
  return rec?.blob;
}

/** Which of these photos are in this browser, without loading them. */
export async function storedPhotoIds(photoIds: string[]): Promise<Set<string>> {
  const db = await getDb();
  const tx = db.transaction('photoBlobs');
  const keys = await Promise.all(photoIds.map((id) => tx.store.getKey(id)));
  await tx.done;
  return new Set(keys.flatMap((key) => key ?? []));
}

// Previews share the photo store under their own key, which avoids a database upgrade
const thumbKey = (photoId: string) => `${photoId}#thumb`;

export async function getPhotoThumbs(photoIds: string[]): Promise<Map<string, Blob>> {
  const db = await getDb();
  const tx = db.transaction('photoBlobs');
  const found = await Promise.all(photoIds.map((id) => tx.store.get(thumbKey(id))));
  await tx.done;
  return new Map(photoIds.flatMap((id, i) => (found[i] ? [[id, found[i].blob] as const] : [])));
}

export async function savePhotoThumb(photoId: string, blob: Blob): Promise<void> {
  const db = await getDb();
  await db.put('photoBlobs', { id: thumbKey(photoId), blob });
}

export async function loadSettings(): Promise<AppSettings> {
  const db = await getDb();
  const rec = await db.get('settings', 'app');
  if (!rec) return { ...DEFAULT_SETTINGS };
  return { ...DEFAULT_SETTINGS, ...rec.value };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await getDb();
  await db.put('settings', { key: 'app', value: settings });
}

export async function getCachedGeocode(
  key: string
): Promise<{ name: string; address?: string } | undefined> {
  const db = await getDb();
  const rec = await db.get('geocodeCache', key);
  return rec ? { name: rec.name, address: rec.address } : undefined;
}

export async function setCachedGeocode(
  key: string,
  name: string,
  address?: string
): Promise<void> {
  const db = await getDb();
  await db.put('geocodeCache', { key, name, address });
}

export function downloadFile(trip: HolidayTrip, file: Blob, ending: string): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  const safeName = trip.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  a.href = url;
  a.download = `${safeName || 'wandersketch-trip'}${ending}`;
  a.click();
  // The browser may still be copying a big backup, so keep it available for a while
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
}

export function downloadTripBackup(trip: HolidayTrip): void {
  const json = JSON.stringify(trip, null, 2);
  downloadFile(trip, new Blob([json], { type: 'application/json' }), '.wandersketch.json');
}

export async function parseTripBackupFile(file: File): Promise<HolidayTrip> {
  const text = await file.text();
  const parsed = JSON.parse(text) as HolidayTrip;
  if (!parsed || typeof parsed.id !== 'string' || !Array.isArray(parsed.days)) {
    throw new Error('This file does not look like a valid WanderSketch trip backup.');
  }
  return {
    ...parsed,
    id: `trip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    updatedAt: new Date().toISOString(),
    online: undefined,
  };
}
