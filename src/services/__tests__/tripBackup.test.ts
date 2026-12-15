import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HolidayTrip, SketchPhoto } from '../../types/sketchbook';
import { createTripBackup, restoreTripBackup } from '../tripBackup';

const store = vi.hoisted(() => ({ blobs: new Map<string, Blob>(), failAfter: Infinity }));
vi.mock('../storage', () => ({
  getPhotoBlob: async (id: string) => store.blobs.get(id),
  savePhotoBlobs: async (blobs: Record<string, Blob>) => {
    for (const [id, blob] of Object.entries(blobs)) {
      if (store.blobs.size >= store.failAfter) throw new DOMException('full', 'QuotaExceededError');
      store.blobs.set(id, blob);
    }
  },
  deletePhotoBlobs: async (ids: string[]) => ids.forEach((id) => store.blobs.delete(id)),
}));

const photo = (id: string): SketchPhoto => ({
  id,
  fileName: 'IMG/01.jpg',
  caption: `caption ${id}`,
  source: 'upload',
  mimeType: 'image/jpeg',
  tiltDeg: 1,
  assignedStopId: 's1',
});

const trip = (): HolidayTrip => ({
  id: 'trip-1',
  title: 'Rome',
  dateStart: '2025-06-10',
  dateEnd: '2025-06-10',
  createdAt: 'x',
  updatedAt: 'x',
  utcOffsets: [{ at: 1, minutes: 120 }],
  days: [
    {
      date: '2025-06-10',
      dayNumber: 1,
      title: 'Day',
      summary: 'My notes',
      entries: [
        {
          kind: 'stop',
          stop: {
            id: 's1',
            name: 'Colosseum',
            note: 'Hot!',
            coords: { lat: 41.89, lng: 12.49 },
            startTime: '2025-06-10T16:00:00',
            endTime: '2025-06-10T17:00:00',
            durationMinutes: 60,
            photoIds: ['a'],
          },
        },
      ],
      unmatchedPhotoIds: ['b'],
      rawPathPoints: [],
      stats: {} as never,
    },
  ],
  photos: { a: photo('a'), b: photo('b') },
});

describe('full trip backup', () => {
  beforeEach(() => {
    store.blobs.clear();
    store.failAfter = Infinity;
    store.blobs.set('a', new Blob(['photo a'], { type: 'image/jpeg' }));
    store.blobs.set('b', new Blob(['photo b'], { type: 'image/jpeg' }));
  });

  it('restores notes, stops and photos as an independent copy', async () => {
    const { file, missingCount } = await createTripBackup(trip());
    expect(missingCount).toBe(0);
    const restored = await restoreTripBackup(file);

    expect(restored.id).not.toBe('trip-1');
    expect(restored.utcOffsets).toEqual([{ at: 1, minutes: 120 }]);
    expect(restored.days[0].summary).toBe('My notes');
    const entry = restored.days[0].entries[0];
    if (entry.kind !== 'stop') throw new Error('expected a stop');
    expect(entry.stop.note).toBe('Hot!');

    const [stopPhoto] = entry.stop.photoIds;
    const [loosePhoto] = restored.days[0].unmatchedPhotoIds;
    expect(['a', 'b']).not.toContain(stopPhoto);
    expect(restored.photos[stopPhoto]).toMatchObject({ id: stopPhoto, caption: 'caption a' });
    expect(await store.blobs.get(stopPhoto)!.text()).toBe('photo a');
    expect(store.blobs.get(stopPhoto)!.type).toBe('image/jpeg');
    expect(await store.blobs.get(loosePhoto)!.text()).toBe('photo b');
  });

  it('says when photos were missing instead of hiding it', async () => {
    store.blobs.delete('b');
    const { file, missingCount } = await createTripBackup(trip());
    expect(missingCount).toBe(1);
    expect(Object.keys((await restoreTripBackup(file)).photos)).toHaveLength(2);
  });

  it('leaves nothing behind when the browser runs out of space', async () => {
    const { file } = await createTripBackup(trip());
    store.failAfter = 3;
    await expect(restoreTripBackup(file)).rejects.toThrow(/space/);
    expect([...store.blobs.keys()]).toEqual(['a', 'b']);
  });

  it('refuses files that are not a sketchbook backup', async () => {
    await expect(restoreTripBackup(new Blob(['hello there, not a zip file']))).rejects.toThrow();
  });
});
