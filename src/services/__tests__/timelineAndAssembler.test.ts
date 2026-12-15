import { describe, expect, it } from 'vitest';
import {
  normalizeTransportMode,
  parseTimelineContent,
} from '../timelineParser';
import { assembleHolidayTrip } from '../tripAssembler';
import type { SketchPhoto } from '../../types/sketchbook';

describe('normalizeTransportMode', () => {
  it('maps Google Maps public transport and travel modes accurately', () => {
    expect(normalizeTransportMode('IN_SUBWAY')).toBe('SUBWAY');
    expect(normalizeTransportMode('IN_TRAIN')).toBe('TRAIN');
    expect(normalizeTransportMode('IN_RAIL')).toBe('TRAIN');
    expect(normalizeTransportMode('IN_TRAM')).toBe('TRAM');
    expect(normalizeTransportMode('IN_BUS')).toBe('BUS');
    expect(normalizeTransportMode('IN_FERRY')).toBe('FERRY');
    expect(normalizeTransportMode('WALKING')).toBe('WALKING');
    expect(normalizeTransportMode('ON_FOOT')).toBe('WALKING');
    expect(normalizeTransportMode('FLYING')).toBe('FLYING');
    expect(normalizeTransportMode('IN_PASSENGER_VEHICLE')).toBe('CAR');
    expect(normalizeTransportMode('CYCLING')).toBe('CYCLING');
  });
});

describe('parseTimelineContent', () => {
  it('parses modern on-device Timeline.json with semanticSegments and timelinePath breadcrumbs', () => {
    const sampleOnDevice = JSON.stringify({
      semanticSegments: [
        {
          startTime: '2025-10-14T09:00:00Z',
          endTime: '2025-10-14T10:00:00Z',
          visit: {
            topCandidate: {
              placeId: 'ChIJ_kyoto',
              semanticType: 'TYPE_SEARCHED_ADDRESS',
              placeLocation: { latLng: '34.9858°, 135.7588°' },
            },
          },
        },
        {
          startTime: '2025-10-14T10:05:00Z',
          endTime: '2025-10-14T10:25:00Z',
          activity: {
            start: { latLng: '34.9858°, 135.7588°' },
            end: { latLng: '35.0050°, 135.7649°' },
            distanceMeters: 2350,
            topCandidate: { type: 'IN_SUBWAY' },
          },
        },
        {
          startTime: '2025-10-14T10:00:00Z',
          endTime: '2025-10-14T10:30:00Z',
          timelinePath: [
            { point: '34.9910°, 135.7592°', time: '2025-10-14T10:10:00Z' },
            { point: '34.9980°, 135.7610°', time: '2025-10-14T10:18:00Z' },
          ],
        },
      ],
    });

    const parsed = parseTimelineContent(sampleOnDevice, 'Timeline.json');
    expect(parsed.detectedFormats).toContain('Google Maps Timeline (On-Device JSON)');
    expect(parsed.stops).toHaveLength(1);
    expect(parsed.stops[0].isUnnamed).toBe(true);
    expect(parsed.stops[0].coords.lat).toBeCloseTo(34.9858, 4);

    expect(parsed.routes).toHaveLength(1);
    expect(parsed.routes[0].mode).toBe('SUBWAY');
    expect(parsed.routes[0].distanceMeters).toBe(2350);
    expect(parsed.pathPoints).toHaveLength(2);

    // Verify breadcrumb stitching during assembly
    const trip = assembleHolidayTrip({
      title: 'Kyoto Test',
      timeline: parsed,
      photos: [],
      dateStart: '2025-10-14',
      dateEnd: '2025-10-14',
    });
    const routeEntry = trip.days[0].entries.find((e) => e.kind === 'route');
    expect(routeEntry?.kind).toBe('route');
    if (routeEntry?.kind === 'route') {
      // start + 2 stitched breadcrumbs + end = 4 points
      expect(routeEntry.route.path.length).toBe(4);
    }
  });

  it('parses Google Takeout Semantic Location History with transitPath line name and transitStops', () => {
    const sampleTakeout = JSON.stringify({
      timelineObjects: [
        {
          placeVisit: {
            location: {
              latitudeE7: 350050000,
              longitudeE7: 1357649000,
              name: 'Nishiki Market',
              address: 'Nakagyo Ward, Kyoto',
              placeId: 'ChIJ_nishiki',
            },
            duration: {
              startTimestamp: '2025-10-15T02:00:00Z',
              endTimestamp: '2025-10-15T03:30:00Z',
            },
          },
        },
        {
          activitySegment: {
            startLocation: { latitudeE7: 350050000, longitudeE7: 1357649000 },
            endLocation: { latitudeE7: 350394000, longitudeE7: 1357292000 },
            duration: {
              startTimestamp: '2025-10-15T03:35:00Z',
              endTimestamp: '2025-10-15T04:05:00Z',
            },
            distance: 5400,
            activityType: 'IN_BUS',
            waypointPath: {
              waypoints: [
                { latE7: 350050000, lngE7: 1357649000 },
                { latE7: 350220000, lngE7: 1357450000 },
                { latE7: 350394000, lngE7: 1357292000 },
              ],
            },
            transitPath: {
              name: 'Kyoto City Bus 205',
              hexRgbColor: '8A3B6B',
              transitStops: [
                { name: 'Shijo Kawaramachi', latitudeE7: 350050000, longitudeE7: 1357649000 },
                { name: 'Kinkakujimichi', latitudeE7: 350394000, longitudeE7: 1357292000 },
              ],
            },
          },
        },
      ],
    });

    const parsed = parseTimelineContent(sampleTakeout, '2025_OCTOBER.json');
    expect(parsed.detectedFormats).toContain('Google Takeout Semantic Location History');
    expect(parsed.stops).toHaveLength(1);
    expect(parsed.stops[0].name).toBe('Nishiki Market');
    expect(parsed.stops[0].isUnnamed).toBe(false);

    expect(parsed.routes).toHaveLength(1);
    expect(parsed.routes[0].mode).toBe('BUS');
    expect(parsed.routes[0].transitLine).toBe('Kyoto City Bus 205');
    expect(parsed.routes[0].transitColor).toBe('#8A3B6B');
    expect(parsed.routes[0].transitStops).toHaveLength(2);
    expect(parsed.routes[0].path).toHaveLength(3);
  });
});

describe('assembleHolidayTrip', () => {
  it('filters by date range, links stops to routes, matches photos, and computes mode stats', () => {
    const timelineJson = JSON.stringify({
      timelineObjects: [
        // Out-of-range commute day (should be excluded)
        {
          placeVisit: {
            location: { latitudeE7: 356800000, longitudeE7: 1397600000, name: 'Office' },
            duration: {
              startTimestamp: '2025-10-10T01:00:00Z',
              endTimestamp: '2025-10-10T09:00:00Z',
            },
          },
        },
        // Holiday Day 1 Stop A
        {
          placeVisit: {
            location: { latitudeE7: 350050000, longitudeE7: 1357649000, name: 'Nishiki Market' },
            duration: {
              startTimestamp: '2025-10-14T03:00:00Z',
              endTimestamp: '2025-10-14T04:30:00Z',
            },
          },
        },
        // Holiday Day 1 Walk Route
        {
          activitySegment: {
            startLocation: { latitudeE7: 350050000, longitudeE7: 1357649000 },
            endLocation: { latitudeE7: 350037000, longitudeE7: 1357751000 },
            duration: {
              startTimestamp: '2025-10-14T04:35:00Z',
              endTimestamp: '2025-10-14T05:00:00Z',
            },
            distance: 1400,
            activityType: 'WALKING',
          },
        },
        // Holiday Day 1 Stop B
        {
          placeVisit: {
            location: { latitudeE7: 350037000, longitudeE7: 1357751000, name: 'Gion District' },
            duration: {
              startTimestamp: '2025-10-14T05:00:00Z',
              endTimestamp: '2025-10-14T07:00:00Z',
            },
          },
        },
      ],
    });

    const parsed = parseTimelineContent(timelineJson, '2025_OCTOBER.json');

    const photos: SketchPhoto[] = [
      {
        id: 'p-market',
        fileName: 'IMG_001.jpg',
        takenAt: '2025-10-14T03:45:00Z',
        coords: { lat: 35.0051, lng: 135.765 },
        source: 'upload',
        mimeType: 'image/jpeg',
        tiltDeg: 1.2,
      },
      {
        id: 'p-way',
        fileName: 'IMG_002.jpg',
        takenAt: '2025-10-14T09:30:00Z',
        source: 'upload',
        mimeType: 'image/jpeg',
        tiltDeg: -1.5,
      },
    ];

    const trip = assembleHolidayTrip({
      title: 'Kyoto Holiday',
      timeline: parsed,
      photos,
      dateStart: '2025-10-14',
      dateEnd: '2025-10-14',
    });

    expect(trip.days).toHaveLength(1);
    const day = trip.days[0];
    expect(day.stats.stopCount).toBe(2);
    expect(day.stats.walkingMeters).toBe(1400);
    expect(day.stats.totalDistanceMeters).toBe(1400);
    expect(day.stats.photoCount).toBe(2);

    const firstStop = day.entries[0];
    const route = day.entries[1];
    expect(firstStop.kind).toBe('stop');
    if (firstStop.kind === 'stop') {
      expect(firstStop.stop.name).toBe('Nishiki Market');
      expect(firstStop.stop.photoIds).toEqual(['p-market']);
    }
    expect(route.kind).toBe('route');
    if (route.kind === 'route') {
      expect(route.route.fromPlaceName).toBe('Nishiki Market');
      expect(route.route.toPlaceName).toBe('Gion District');
    }
    expect(day.unmatchedPhotoIds).toEqual(['p-way']);
  });
});
