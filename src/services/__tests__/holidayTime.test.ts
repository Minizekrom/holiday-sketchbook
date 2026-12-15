import { describe, expect, it } from 'vitest';
import type { SketchPhoto } from '../../types/sketchbook';
import { toHolidayTime, localizePhoto } from '../holidayTime';
import { parseTimelineContent } from '../timelineParser';
import { addPhotosToTrip, assembleHolidayTrip } from '../tripAssembler';

const ROME = { lat: 41.8902, lng: 12.4922 };
const VATICAN = { lat: 41.9022, lng: 12.4539 };

const photo = (id: string, takenAt?: string, extra: Partial<SketchPhoto> = {}): SketchPhoto => ({
  id,
  fileName: `${id}.jpg`,
  takenAt,
  source: 'upload',
  mimeType: 'image/jpeg',
  tiltDeg: 0,
  ...extra,
});

const at = (c: { lat: number; lng: number }) => `${c.lat}°, ${c.lng}°`;

/** Rome, 10 June (UTC+2): Colosseum 16:00-17:00, walk 17:00-17:40, Vatican 17:40-19:00. */
const romeTimeline = () =>
  parseTimelineContent(
    JSON.stringify({
      semanticSegments: [
        {
          startTime: '2025-06-10T14:00:00Z',
          endTime: '2025-06-10T15:00:00Z',
          visit: { topCandidate: { name: 'Colosseum', placeLocation: { latLng: at(ROME) } } },
        },
        {
          startTime: '2025-06-10T15:00:00Z',
          endTime: '2025-06-10T15:40:00Z',
          activity: {
            start: { latLng: at(ROME) },
            end: { latLng: at(VATICAN) },
            distanceMeters: 3400,
            topCandidate: { type: 'WALKING' },
          },
        },
        {
          startTime: '2025-06-10T15:00:00Z',
          endTime: '2025-06-10T15:40:00Z',
          timelinePath: [{ point: '41.8960°, 12.4730°', time: '2025-06-10T15:20:00Z' }],
        },
        {
          startTime: '2025-06-10T15:40:00Z',
          endTime: '2025-06-10T17:00:00Z',
          visit: { topCandidate: { name: 'Vatican', placeLocation: { latLng: at(VATICAN) } } },
        },
      ],
    }),
    'Timeline.json'
  );

const romeTrip = (photos: SketchPhoto[] = []) =>
  assembleHolidayTrip({
    title: 'Rome',
    timeline: romeTimeline(),
    photos,
    dateStart: '2025-06-10',
    dateEnd: '2025-06-10',
  });

const stopNamed = (trip: ReturnType<typeof romeTrip>, name: string) => {
  const entry = trip.days.flatMap((d) => d.entries).find((e) => e.kind === 'stop' && e.stop.name === name);
  if (entry?.kind !== 'stop') throw new Error(`no stop ${name}`);
  return entry.stop;
};

describe('holiday-local time', () => {
  it('turns an instant into the time on the clock at that place', () => {
    expect(toHolidayTime('2025-06-10T14:00:00Z', ROME)).toBe('2025-06-10T16:00:00');
    expect(toHolidayTime('2025-12-10T14:00:00Z', ROME)).toBe('2025-12-10T15:00:00');
    expect(toHolidayTime('2025-10-14T03:00:00Z', { lat: 35.0, lng: 135.76 })).toBe('2025-10-14T12:00:00');
  });

  it('keeps Timeline stops on the holiday day and time, wherever the laptop is', () => {
    const timeline = romeTimeline();
    expect(timeline.stops[0].startTime).toBe('2025-06-10T16:00:00');
    expect(timeline.stops[0].durationMinutes).toBe(60);
    expect(timeline.pathPoints[0].time).toBe('2025-06-10T17:20:00');
    expect([timeline.minDate, timeline.maxDate]).toEqual(['2025-06-10', '2025-06-10']);
  });

  it('uses the Timeline to localise photos that only have a UTC time', () => {
    const { utcOffsets } = romeTimeline();
    expect(localizePhoto(photo('a', '2025-06-10T14:30:00Z'), utcOffsets).takenAt).toBe('2025-06-10T16:30:00');
    expect(localizePhoto(photo('b', '2025-06-10T16:30:00'), utcOffsets).takenAt).toBe('2025-06-10T16:30:00');
    expect(localizePhoto(photo('c', '2025-06-10T14:30:00Z'), []).takenAt).toBe('2025-06-10T14:30:00Z');
  });

  it('keeps the real order of a day that crosses the date line', () => {
    const visit = (name: string, start: string, end: string, latLng: string) => ({
      startTime: start,
      endTime: end,
      visit: { topCandidate: { name, placeLocation: { latLng } } },
    });
    const timeline = parseTimelineContent(
      JSON.stringify({
        semanticSegments: [
          visit('Sydney', '2025-07-01T00:00:00Z', '2025-07-01T01:00:00Z', '-33.94°, 151.17°'),
          visit('Los Angeles', '2025-07-01T14:30:00Z', '2025-07-01T16:00:00Z', '33.94°, -118.40°'),
        ],
      }),
      'Timeline.json'
    );
    const trip = assembleHolidayTrip({ title: 'LA', timeline, photos: [], dateStart: '2025-07-01', dateEnd: '2025-07-01' });
    expect(trip.days[0].entries.map((e) => e.kind === 'stop' && e.stop.name)).toEqual(['Sydney', 'Los Angeles']);
  });
});

describe('photo locations from the Timeline', () => {
  it('places photos without GPS and marks the location as estimated', () => {
    const trip = romeTrip([
      photo('zip', '2025-06-10T16:30:00'),
      photo('signin', '2025-06-10T16:45:00Z'),
      photo('walk', '2025-06-10T17:10:00'),
    ]);
    expect(stopNamed(trip, 'Colosseum').photoIds).toContain('zip');
    expect(stopNamed(trip, 'Vatican').photoIds).toContain('signin');
    expect(trip.photos.zip.coords).toEqual(ROME);
    expect(trip.photos.walk.coords?.lat).toBeCloseTo((ROME.lat + 41.896) / 2, 4);
    expect(trip.photos.walk.coordsEstimated).toBe(true);
  });

  it('never replaces a real location', () => {
    const coords = { lat: 41.891, lng: 12.493 };
    const trip = romeTrip([photo('gps', '2025-06-10T16:30:00', { coords })]);
    expect(trip.photos.gps.coords).toEqual(coords);
    expect(trip.photos.gps.coordsEstimated).toBeUndefined();
  });

  it('leaves a photo unpinned when the Timeline has a gap', () => {
    const trip = romeTrip([photo('late', '2025-06-10T22:00:00')]);
    expect(trip.photos.late.coords).toBeUndefined();
    expect(trip.days[0].unmatchedPhotoIds).toEqual(['late']);
  });
});

describe('adding photos to an existing trip', () => {
  it('adds photos to the right stop and keeps edits', () => {
    const trip = romeTrip([photo('old', '2025-06-10T16:30:00')]);
    trip.days[0].title = 'My favourite day';
    trip.days[0].summary = 'I wrote this.';
    stopNamed(trip, 'Colosseum').note = 'Hot!';

    const result = addPhotosToTrip(trip, [photo('new', '2025-06-10T18:30:00')], '2025-06-10');

    expect(result.addedIds).toEqual(['new']);
    expect(stopNamed(result.trip, 'Vatican').photoIds).toEqual(['new']);
    expect(stopNamed(result.trip, 'Colosseum')).toMatchObject({ note: 'Hot!', photoIds: ['old'] });
    expect(result.trip.days[0]).toMatchObject({ title: 'My favourite day', summary: 'I wrote this.' });
    expect(result.trip.days[0].stats.photoCount).toBe(2);
    expect(stopNamed(trip, 'Vatican').photoIds).toEqual([]);
  });

  it('refreshes the automatic summary', () => {
    const { trip } = addPhotosToTrip(romeTrip(), [photo('new', '2025-06-10T18:30:00')], '2025-06-10');
    expect(trip.days[0].summary).toContain('captured 1 snapshot');
  });

  it('skips duplicates and photos outside the dates, and files undated photos on the open day', () => {
    const trip = romeTrip([photo('old', '2025-06-10T16:30:00')]);
    const result = addPhotosToTrip(
      trip,
      [
        photo('again', '2025-06-10T16:30:00', { fileName: 'old.jpg' }),
        photo('home', '2025-07-01T10:00:00'),
        photo('undated'),
      ],
      '2025-06-10'
    );
    expect(result).toMatchObject({ addedIds: ['undated'], duplicateCount: 1, outsideCount: 1 });
    expect(result.trip.days[0].unmatchedPhotoIds).toContain('undated');
  });

  it('lines photos up in trips made before holiday-local times', () => {
    const legacy = romeTrip();
    delete legacy.utcOffsets;
    const colosseum = stopNamed(legacy, 'Colosseum');
    colosseum.startTime = '2025-06-10T14:00:00.000Z';
    colosseum.endTime = '2025-06-10T15:00:00.000Z';
    legacy.days[0].entries = [{ kind: 'stop', stop: colosseum }];
    legacy.days[0].rawPathPoints = [];
    const day = new Date('2025-06-10T14:30:00Z');
    const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    legacy.days[0].date = legacy.dateStart = legacy.dateEnd = key;

    const { trip } = addPhotosToTrip(legacy, [photo('new', '2025-06-10T16:30:00')], key);
    expect(stopNamed(trip, 'Colosseum').photoIds).toEqual(['new']);
  });
});

describe('iPhone Timeline export', () => {
  it('reads the list format with geo: points and minute offsets', () => {
    const timeline = parseTimelineContent(
      JSON.stringify([
        {
          startTime: '2025-06-10T16:00:00.000+02:00',
          endTime: '2025-06-10T17:00:00.000+02:00',
          visit: { topCandidate: { semanticType: 'Unknown', placeID: 'abc', placeLocation: 'geo:41.8902,12.4922' } },
        },
        {
          startTime: '2025-06-10T17:00:00.000+02:00',
          endTime: '2025-06-10T18:00:00.000+02:00',
          timelinePath: [{ point: 'geo:41.8960,12.4730', durationMinutesOffsetFromStartTime: '20' }],
        },
      ]),
      'location-history.json'
    );
    expect(timeline.stops[0].startTime).toBe('2025-06-10T16:00:00');
    expect(timeline.pathPoints[0]).toMatchObject({ lat: 41.896, lng: 12.473, time: '2025-06-10T17:20:00' });
  });
});
