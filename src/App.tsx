import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  Plus,
  Printer,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type HolidayTrip,
  type SketchbookDay,
  type SketchPhoto,
  type TimelineRoute,
  type TimelineStop,
} from './types/sketchbook';
import {
  deleteTrip as deleteTripFromDb,
  getPhotoBlob,
  loadSettings,
  loadTrips,
  protectStorage,
  savePhotoBlobs,
  saveSettings,
  saveTrip,
} from './services/storage';
import { createDemoTrip } from './data/demoTrip';
import { geocodeUnnamedStopsInTrip } from './services/geocoder';
import { legsNeedingLookup, lookUpLines, type LegRef } from './services/transitLines';
import { recordLineMatch, reusePick } from './services/transitMatcher';
import { cleanTrip, findSplitRides, joinSplitRide, undoCleanup } from './services/tripCleanup';
import { generateDayJournal, generatePhotoCaption } from './services/geminiService';
import { addPhotosToTrip, recomputeDayStats } from './services/tripAssembler';
import { usePhotoThumbs } from './hooks/usePhotoThumbs';
import { formatShortDate, TRANSPORT_META } from './utils/transportMeta';
import { TripOverview } from './components/TripOverview';
import { DaySpread } from './components/DaySpread';
import { ImportWizardModal } from './components/ImportWizardModal';
import { AddPhotosModal } from './components/AddPhotosModal';
import { SettingsModal } from './components/SettingsModal';
import { PrintSketchbookView } from './components/PrintSketchbookView';

const NO_PHOTOS: Record<string, SketchPhoto> = {};

function findRoute(trip: HolidayTrip | undefined, routeId: string): TimelineRoute | undefined {
  for (const day of trip?.days ?? []) {
    for (const e of day.entries) if (e.kind === 'route' && e.route.id === routeId) return e.route;
  }
  return undefined;
}

const allRoutes = (trip: HolidayTrip) =>
  trip.days.flatMap((d) => d.entries.flatMap((e) => (e.kind === 'route' ? [e.route] : [])));

/** Lets React show and store the last changes before they are read back. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

function mapRoute(
  trip: HolidayTrip,
  routeId: string,
  fn: (route: TimelineRoute) => TimelineRoute
): HolidayTrip {
  return {
    ...trip,
    days: trip.days.map((d) =>
      d.entries.some((e) => e.kind === 'route' && e.route.id === routeId)
        ? {
            ...d,
            entries: d.entries.map((e) =>
              e.kind === 'route' && e.route.id === routeId ? { kind: 'route', route: fn(e.route) } : e
            ),
          }
        : d
    ),
  };
}

export function App() {
  const [trips, setTrips] = useState<HolidayTrip[]>([]);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<'overview' | number>('overview');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);

  const [showImport, setShowImport] = useState(false);
  const [showAddPhotos, setShowAddPhotos] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone?: 'info' | 'error' } | null>(null);

  const [geocodeStatus, setGeocodeStatus] = useState<{
    active: boolean;
    done: number;
    total: number;
    currentName?: string;
  }>({ active: false, done: 0, total: 0 });
  const geocodeAbortRef = useRef<AbortController | null>(null);
  const [lineStatus, setLineStatus] = useState({ active: false, done: 0, total: 0 });
  const lineAbortRef = useRef<AbortController | null>(null);
  // Both rewrite the trip, so only one runs at a time
  const lookupBusy = geocodeStatus.active || lineStatus.active;

  const notify = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  // Initial load from IndexedDB
  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const [loadedTrips, loadedSettings] = await Promise.all([
          loadTrips(),
          loadSettings(),
        ]);
        if (cancelled) return;
        setSettings(loadedSettings);

        if (loadedTrips.length === 0) {
          const demo = createDemoTrip();
          await saveTrip(demo);
          if (!cancelled) {
            setTrips([demo]);
            setActiveTripId(demo.id);
          }
        } else {
          setTrips(loadedTrips);
          setActiveTripId(loadedTrips[0].id);
          if (loadedTrips.some((t) => !t.isDemo)) void protectStorage();
        }
      } catch {
        const demo = createDemoTrip();
        if (!cancelled) {
          setTrips([demo]);
          setActiveTripId(demo.id);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeTrip = useMemo(
    () => trips.find((t) => t.id === activeTripId) ?? trips[0] ?? null,
    [trips, activeTripId]
  );

  const pendingLineCount = useMemo(
    () => (activeTrip ? legsNeedingLookup(activeTrip).length : 0),
    [activeTrip]
  );

  const { thumbUrls: photoUrls, remaining: previewsLeft } = usePhotoThumbs(
    activeTrip?.photos ?? NO_PHOTOS
  );

  // The print pages hold every photo, so they only exist while printing
  const [printing, setPrinting] = useState(false);
  const handlePrint = useCallback(async () => {
    flushSync(() => setPrinting(true));
    const images = document.querySelectorAll<HTMLImageElement>('.print-only img');
    await Promise.all([...images].map((img) => img.decode().catch(() => {})));
    window.print();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        void handlePrint();
      }
    };
    // Covers printing from the browser menu
    const onBeforePrint = () => flushSync(() => setPrinting(true));
    const onAfterPrint = () => setPrinting(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, [handlePrint]);

  // Keyboard Left/Right day navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (showImport || showAddPhotos || showSettings || !activeTrip) return;

      if (e.key === 'ArrowRight') {
        if (activeView === 'overview' && activeTrip.days.length > 0) {
          setActiveView(0);
        } else if (typeof activeView === 'number' && activeView < activeTrip.days.length - 1) {
          setActiveView(activeView + 1);
        }
      } else if (e.key === 'ArrowLeft') {
        if (typeof activeView === 'number') {
          if (activeView === 0) setActiveView('overview');
          else setActiveView(activeView - 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTrip, activeView, showImport, showAddPhotos, showSettings]);

  // Saving copies the whole trip, which is slow for a long one, so show the edit first and save
  // right after. Do not add a longer delay: edits made just before closing the page get lost.
  const tripsRef = useRef(trips);
  tripsRef.current = trips;
  const unsavedIdsRef = useRef(new Set<string>());
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveEdits = useCallback(() => {
    clearTimeout(saveTimerRef.current);
    const ids = [...unsavedIdsRef.current];
    unsavedIdsRef.current.clear();
    for (const trip of tripsRef.current) {
      if (!ids.includes(trip.id)) continue;
      saveTrip(trip).catch(() =>
        notify('Could not save your last change. Your browser storage may be full.', 'error')
      );
    }
  }, [notify]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') saveEdits();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', saveEdits);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', saveEdits);
    };
  }, [saveEdits]);

  const updateTripById = useCallback(
    (id: string, updater: (trip: HolidayTrip) => HolidayTrip) => {
      setTrips((prev) =>
        prev.map((t) =>
          t.id === id ? { ...updater(t), updatedAt: new Date().toISOString() } : t
        )
      );
      unsavedIdsRef.current.add(id);
      requestAnimationFrame(() => {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(saveEdits, 0);
      });
    },
    [saveEdits]
  );

  const updateActiveTrip = useCallback(
    (updater: (trip: HolidayTrip) => HolidayTrip) => {
      const id = activeTrip?.id;
      if (id) updateTripById(id, updater);
    },
    [activeTrip?.id, updateTripById]
  );

  /** Matches bus, train and tram rides to real lines on OpenStreetMap; all unchecked ones, or the ones named. */
  const runLineLookup = useCallback(
    async (tripId: string, routeIds?: string[], justMade?: HolidayTrip) => {
      // A trip made a moment ago may not be in tripsRef until the next render
      const current = () => tripsRef.current.find((t) => t.id === tripId) ?? justMade;
      const trip = current();
      if (!trip || lineAbortRef.current) return;
      const legs: LegRef[] = routeIds
        ? routeIds.map((routeId) => ({ dayIndex: -1, routeId }))
        : legsNeedingLookup(trip);
      if (legs.length === 0) return;

      const controller = new AbortController();
      lineAbortRef.current = controller;
      setLineStatus({ active: true, done: 0, total: legs.length });
      let found = 0;
      try {
        const { failed } = await lookUpLines(
          legs,
          (leg) => findRoute(current(), leg.routeId),
          (leg, match) => {
            if (match.status !== 'none') found++;
            updateTripById(tripId, (t) =>
              mapRoute(t, leg.routeId, (r) => reusePick(recordLineMatch(r, match), allRoutes(t)))
            );
          },
          (done, total) => setLineStatus({ active: true, done, total }),
          controller.signal,
          Boolean(routeIds)
        );
        if (controller.signal.aborted) return;

        // Rides that fit nothing may be one ride the Timeline cut in two
        await settle();
        const now = current();
        const splits = now && !routeIds && failed === 0 ? findSplitRides(now) : [];
        if (splits.length > 0) {
          setLineStatus({ active: true, done: 0, total: splits.length });
          await lookUpLines(
            splits.map((split) => ({ dayIndex: -1, routeId: split.firstId, split })),
            (leg) => leg.split.joined,
            (leg, match) => updateTripById(tripId, (t) => joinSplitRide(t, leg.split, match)),
            (done, total) => setLineStatus({ active: true, done, total }),
            controller.signal
          );
          if (controller.signal.aborted) return;
        }

        if (failed > 0) {
          notify(
            `OpenStreetMap is busy: ${failed} ${failed === 1 ? 'ride was' : 'rides were'} not checked. Try again later.`,
            'error'
          );
        } else if (routeIds) {
          notify(found > 0 ? 'Found the line for this ride.' : 'No line on OpenStreetMap fits this ride.');
        } else {
          notify(`Matched ${found} of ${legs.length} rides to real lines.`);
        }
      } finally {
        setLineStatus({ active: false, done: 0, total: 0 });
        lineAbortRef.current = null;
      }
    },
    [notify, updateTripById]
  );

  const runGeocodeForTrip = useCallback(
    async (tripToGeocode: HolidayTrip) => {
      if (lineAbortRef.current) return;
      geocodeAbortRef.current?.abort();
      const controller = new AbortController();
      geocodeAbortRef.current = controller;

      setGeocodeStatus({ active: true, done: 0, total: 1 });
      try {
        const updated = await geocodeUnnamedStopsInTrip(
          tripToGeocode,
          (done, total, currentName) => {
            setGeocodeStatus({ active: true, done, total, currentName });
          },
          controller.signal
        );
        await saveTrip(updated);
        setTrips((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        if (!controller.signal.aborted) {
          notify('Finished naming stops from OpenStreetMap!');
        }
      } catch {
        notify('Could not reach OpenStreetMap to name stops.', 'error');
      } finally {
        setGeocodeStatus({ active: false, done: 0, total: 0 });
        geocodeAbortRef.current = null;
      }
    },
    [notify]
  );

  const handleCleanGps = () => {
    if (!activeTrip) return;
    const cleaned = cleanTrip(activeTrip);
    updateTripById(cleaned.id, () => cleaned);
    const { strayPoints, tidiedRides, joinedLegs } = cleaned.cleanup!;
    notify(
      strayPoints + tidiedRides + joinedLegs > 0
        ? 'Cleaned up the GPS. You can undo it on this page.'
        : 'The GPS was already clean.'
    );
    if (settings.autoMatchTransitLines) void settle().then(() => runLineLookup(cleaned.id));
  };

  const handleTripCreated = async (
    rawTrip: HolidayTrip,
    blobs: Record<string, Blob>,
    shouldAutoGeocode: boolean
  ) => {
    const newTrip = cleanTrip(rawTrip);
    try {
      await savePhotoBlobs(blobs);
      await saveTrip(newTrip);
      void protectStorage();
      setTrips((prev) => [newTrip, ...prev]);
      setActiveTripId(newTrip.id);
      setActiveView(newTrip.days.length > 0 ? 0 : 'overview');
      setShowImport(false);
      notify(`Created "${newTrip.title}" (${newTrip.days.length} days)!`);

      const hasUnnamed = newTrip.days.some((d) =>
        d.entries.some((e) => e.kind === 'stop' && e.stop.isUnnamed)
      );
      const matchLines = settings.autoMatchTransitLines;
      void (async () => {
        if (shouldAutoGeocode && hasUnnamed) await runGeocodeForTrip(newTrip);
        if (matchLines) await runLineLookup(newTrip.id, undefined, newTrip);
      })();
    } catch {
      notify('Failed to save sketchbook to local storage.', 'error');
    }
  };

  const handleAddPhotos = async (photos: SketchPhoto[], blobs: Record<string, Blob>) => {
    if (!activeTrip) return;
    const openDay = typeof activeView === 'number' ? activeTrip.days[activeView] : undefined;
    const { trip, addedIds, duplicateCount, outsideCount } = addPhotosToTrip(
      activeTrip,
      photos,
      openDay?.date ?? activeTrip.days[0]?.date ?? activeTrip.dateStart
    );

    const message = [`Added ${addedIds.length} ${addedIds.length === 1 ? 'photo' : 'photos'}.`];
    if (duplicateCount > 0) message.push(`${duplicateCount} already in this trip.`);
    if (outsideCount > 0) message.push(`${outsideCount} taken outside the trip's dates.`);
    if (addedIds.length === 0) {
      notify(message.join(' '), 'error');
      return;
    }

    try {
      await savePhotoBlobs(Object.fromEntries(addedIds.map((id) => [id, blobs[id]])));
      await saveTrip(trip);
      setTrips((prev) => prev.map((t) => (t.id === trip.id ? trip : t)));
      // A photo can add a missing day, so keep the same date open
      if (openDay) setActiveView(trip.days.findIndex((d) => d.date === openDay.date));
      setShowAddPhotos(false);
      notify(message.join(' '));
    } catch {
      notify('Could not save the photos. Your browser storage may be full.', 'error');
    }
  };

  const handleDeleteTrip = async (trip: HolidayTrip) => {
    if (!window.confirm(`Delete sketchbook "${trip.title}"? This cannot be undone.`)) {
      return;
    }
    const photoIds = Object.keys(trip.photos);
    await deleteTripFromDb(trip.id, photoIds);
    const remaining = trips.filter((t) => t.id !== trip.id);
    if (remaining.length === 0) {
      const demo = createDemoTrip();
      await saveTrip(demo);
      setTrips([demo]);
      setActiveTripId(demo.id);
    } else {
      setTrips(remaining);
      setActiveTripId(remaining[0].id);
    }
    setActiveView('overview');
    notify(`Deleted "${trip.title}".`);
  };

  const handleSaveSettings = async (next: AppSettings) => {
    setSettings(next);
    await saveSettings(next);
    notify('Settings saved locally.');
  };

  const handleImportTripBackup = async (imported: HolidayTrip) => {
    await saveTrip(imported);
    void protectStorage();
    setTrips((prev) => [imported, ...prev]);
    setActiveTripId(imported.id);
    setActiveView('overview');
    notify(`Imported "${imported.title}".`);
  };

  const handleRestoreDemo = async () => {
    const demo = createDemoTrip();
    await saveTrip(demo);
    setTrips((prev) => [demo, ...prev.filter((t) => t.id !== demo.id)]);
    setActiveTripId(demo.id);
    setActiveView('overview');
    notify('Restored Autumn in Kansai sample sketchbook.');
  };

  const handleUpdateDay = (dayIndex: number, patch: Partial<SketchbookDay>) => {
    updateActiveTrip((trip) => ({
      ...trip,
      days: trip.days.map((d, i) => (i === dayIndex ? { ...d, ...patch } : d)),
    }));
  };

  const handleUpdateStop = (
    dayIndex: number,
    stopId: string,
    patch: Partial<TimelineStop>
  ) => {
    updateActiveTrip((trip) => ({
      ...trip,
      days: trip.days.map((d, i) => {
        if (i !== dayIndex) return d;
        return {
          ...d,
          entries: d.entries.map((e) =>
            e.kind === 'stop' && e.stop.id === stopId
              ? { kind: 'stop', stop: { ...e.stop, ...patch } }
              : e
          ),
        };
      }),
    }));
  };

  const handleUpdateRoute = (
    dayIndex: number,
    routeId: string,
    patch: Partial<TimelineRoute>
  ) => {
    updateActiveTrip((trip) => {
      const next: HolidayTrip = {
        ...trip,
        days: trip.days.map((d, i) => {
          if (i !== dayIndex) return d;
          return {
            ...d,
            entries: d.entries.map((e) =>
              e.kind === 'route' && e.route.id === routeId
                ? { kind: 'route', route: { ...e.route, ...patch } }
                : e
            ),
          };
        }),
      };
      if (!patch.lineMatch?.pickedByUser) return next;
      // The same trip on other days gets the same line
      const picked = allRoutes(next).filter((r) => r.id === routeId);
      return {
        ...next,
        days: next.days.map((d) => ({
          ...d,
          entries: d.entries.map((e) =>
            e.kind === 'route' ? { kind: 'route', route: reusePick(e.route, picked) } : e
          ),
        })),
      };
    });
  };

  const handleUpdatePhotoCaption = (photoId: string, caption: string) => {
    updateActiveTrip((trip) => {
      const existing = trip.photos[photoId];
      if (!existing) return trip;
      return {
        ...trip,
        photos: {
          ...trip.photos,
          [photoId]: { ...existing, caption, aiGeneratedCaption: false },
        },
      };
    });
  };

  const handleReassignPhotoStop = (
    dayIndex: number,
    photoId: string,
    targetStopId: string | null
  ) => {
    updateActiveTrip((trip) => {
      const photo = trip.photos[photoId];
      if (!photo) return trip;

      const updatedDays = trip.days.map((d, i) => {
        if (i !== dayIndex) return d;
        const cleanedUnmatched = d.unmatchedPhotoIds.filter((id) => id !== photoId);
        const updatedEntries = d.entries.map((e) => {
          if (e.kind !== 'stop') return e;
          const without = e.stop.photoIds.filter((id) => id !== photoId);
          if (e.stop.id === targetStopId) {
            return { kind: 'stop' as const, stop: { ...e.stop, photoIds: [...without, photoId] } };
          }
          return { kind: 'stop' as const, stop: { ...e.stop, photoIds: without } };
        });

        const nextUnmatched = targetStopId ? cleanedUnmatched : [...cleanedUnmatched, photoId];
        const nextDay = {
          ...d,
          entries: updatedEntries,
          unmatchedPhotoIds: nextUnmatched,
        };
        return {
          ...nextDay,
          stats: recomputeDayStats(nextDay, trip.photos),
        };
      });

      return {
        ...trip,
        days: updatedDays,
        photos: {
          ...trip.photos,
          [photoId]: { ...photo, assignedStopId: targetStopId ?? undefined },
        },
      };
    });
  };

  const handleGenerateAiJournal = async (dayIndex: number) => {
    if (!activeTrip) return;
    if (!settings.geminiApiKey.trim()) {
      setShowSettings(true);
      notify('Add your Gemini API key in Settings to use AI journaling.', 'info');
      return;
    }
    const day = activeTrip.days[dayIndex];
    if (!day) return;

    try {
      const generated = await generateDayJournal(day, activeTrip.photos, getPhotoBlob, settings);
      updateActiveTrip((trip) => ({
        ...trip,
        days: trip.days.map((d, i) => {
          if (i !== dayIndex) return d;
          return {
            ...d,
            title: generated.title || d.title,
            summary: generated.summary || d.summary,
            entries: d.entries.map((e) => {
              if (e.kind === 'stop' && generated.stopNotes[e.stop.id]) {
                return {
                  kind: 'stop',
                  stop: { ...e.stop, note: generated.stopNotes[e.stop.id] },
                };
              }
              return e;
            }),
          };
        }),
      }));
      notify(`Gemini sketched Day ${day.dayNumber}'s journal!`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gemini journaling failed.', 'error');
    }
  };

  const handleGenerateAiCaption = async (dayIndex: number, photoId: string) => {
    if (!activeTrip) return;
    if (!settings.geminiApiKey.trim()) {
      setShowSettings(true);
      notify('Add your Gemini API key in Settings to generate AI captions.', 'info');
      return;
    }
    const photo = activeTrip.photos[photoId];
    if (!photo) return;

    const day = activeTrip.days[dayIndex];
    const stop = day?.entries.find(
      (e): e is { kind: 'stop'; stop: TimelineStop } =>
        e.kind === 'stop' && e.stop.id === photo.assignedStopId
    )?.stop;

    try {
      const blob = photo.source === 'demo' ? undefined : await getPhotoBlob(photoId);
      const caption = await generatePhotoCaption(photo, blob, stop?.name, settings);
      if (caption) {
        updateActiveTrip((trip) => ({
          ...trip,
          photos: {
            ...trip.photos,
            [photoId]: { ...trip.photos[photoId], caption, aiGeneratedCaption: true },
          },
        }));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not caption photo.', 'error');
    }
  };

  if (loading || !activeTrip) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#EAE0CE] text-[#2B2623]">
        <div className="flex items-center gap-2 text-sm">
          <Loader2 className="h-5 w-5 animate-spin text-[#C85A32]" />
          <span>Opening your sketchbook...</span>
        </div>
      </div>
    );
  }

  const currentDay =
    typeof activeView === 'number' ? activeTrip.days[activeView] ?? null : null;

  return (
    <div className="min-h-screen pb-14">
      {/* Top Sketchbook Binding Bar */}
      <nav className="no-print sticky top-0 z-[500] border-b border-[#2B2623]/15 bg-[#F4EBDC]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          {/* Brand + Trip Switcher */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveView('overview')}
              className="flex items-center gap-2 text-left cursor-pointer"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#2B2623] text-[#FAF6EE] shadow-xs">
                <BookOpen className="h-5 w-5" />
              </span>
              <div className="hidden sm:block">
                <div className="font-display text-lg font-bold leading-none text-[#2B2623]">
                  WanderSketch
                </div>
                <div className="font-hand text-sm leading-none text-[#6E655D]">
                  Holiday Travel Sketchbook
                </div>
              </div>
            </button>

            <div className="h-6 w-px bg-[#2B2623]/15" />

            <div className="flex items-center gap-1.5">
              <select
                aria-label="Select holiday trip"
                value={activeTrip.id}
                onChange={(e) => {
                  setActiveTripId(e.target.value);
                  setActiveView('overview');
                }}
                className="max-w-[180px] sm:max-w-[240px] truncate rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-2.5 py-1.5 text-xs font-semibold text-[#2B2623] focus:border-[#C85A32] focus:outline-none"
              >
                {trips.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.days.length}d)
                  </option>
                ))}
              </select>

              {trips.length > 1 && (
                <button
                  type="button"
                  title="Delete current sketchbook"
                  onClick={() => handleDeleteTrip(activeTrip)}
                  className="rounded-lg p-1.5 text-[#6E655D] hover:bg-red-100 hover:text-red-700 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Right Action Controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="flex items-center gap-1.5 rounded-lg bg-[#C85A32] px-3.5 py-1.5 text-xs font-semibold text-[#FAF6EE] shadow-xs hover:bg-[#B24C27] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>New Holiday</span>
            </button>

            <button
              type="button"
              onClick={() => setShowAddPhotos(true)}
              disabled={geocodeStatus.active}
              title={
                geocodeStatus.active
                  ? 'Wait until the stops have been named'
                  : 'Add photos to this sketchbook'
              }
              className="flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3 py-1.5 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] disabled:opacity-45 cursor-pointer"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Add Photos</span>
            </button>

            <button
              type="button"
              onClick={() => void handlePrint()}
              title="Print or Save Sketchbook as PDF"
              className="flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3 py-1.5 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Print / PDF</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSettings(true)}
              title="Settings (Units, Gemini AI, Google Photos Picker)"
              className="rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] p-1.5 text-[#2B2623] hover:bg-[#EFE7D8] cursor-pointer"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Notebook Index Day Tabs */}
        <div className="mx-auto max-w-7xl overflow-x-auto px-4 sm:px-6">
          <div className="flex items-end gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setActiveView('overview')}
              className={`shrink-0 rounded-t-xl border border-b-0 px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                activeView === 'overview'
                  ? 'border-[#2B2623]/20 bg-[#FAF6EE] text-[#C85A32] shadow-xs'
                  : 'border-transparent bg-[#E6DAC5]/70 text-[#6E655D] hover:bg-[#EFE7D8] hover:text-[#2B2623]'
              }`}
            >
              Cover &amp; Overview
            </button>

            {activeTrip.days.map((day, idx) => {
              const active = activeView === idx;
              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => setActiveView(idx)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-t-xl border border-b-0 px-3.5 py-2 text-xs transition cursor-pointer ${
                    active
                      ? 'border-[#2B2623]/20 bg-[#FAF6EE] font-semibold text-[#2B2623] shadow-xs'
                      : 'border-transparent bg-[#E6DAC5]/70 text-[#6E655D] hover:bg-[#EFE7D8] hover:text-[#2B2623]'
                  }`}
                >
                  <span>Day {day.dayNumber}</span>
                  <span className="font-mono-ticket text-[10px] opacity-70">
                    {formatShortDate(day.date)}
                  </span>
                  {day.stats.modesUsed.length > 0 && (
                    <span className="text-[11px]">
                      {day.stats.modesUsed
                        .slice(0, 2)
                        .map((m) => TRANSPORT_META[m].emoji)
                        .join('')}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Live Reverse-Geocoding Progress Banner */}
      {geocodeStatus.active && (
        <div className="no-print mx-auto mt-3 max-w-7xl px-4 sm:px-6">
          <div className="flex items-center justify-between rounded-xl border border-[#2D6A4F]/30 bg-[#E6F2EC] px-4 py-2 text-xs text-[#1F4B38]">
            <div className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>
                Naming unnamed stops via OpenStreetMap ({geocodeStatus.done} /{' '}
                {geocodeStatus.total})
                {geocodeStatus.currentName ? ` — ${geocodeStatus.currentName}` : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => geocodeAbortRef.current?.abort()}
              className="rounded px-2 py-0.5 font-medium underline hover:bg-[#2D6A4F]/10 cursor-pointer"
            >
              Stop
            </button>
          </div>
        </div>
      )}

      {lineStatus.active && (
        <div className="no-print mx-auto mt-3 max-w-7xl px-4 sm:px-6">
          <div className="flex items-center justify-between rounded-xl border border-[#2563A6]/30 bg-[#E8F0F8] px-4 py-2 text-xs text-[#1B4A7A]">
            <div className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>
                Matching rides to real bus and train lines on OpenStreetMap ({lineStatus.done} /{' '}
                {lineStatus.total})
              </span>
            </div>
            <button
              type="button"
              onClick={() => lineAbortRef.current?.abort()}
              className="rounded px-2 py-0.5 font-medium underline hover:bg-[#2563A6]/10 cursor-pointer"
            >
              Stop
            </button>
          </div>
        </div>
      )}

      {previewsLeft > 0 && (
        <div className="no-print mx-auto mt-3 max-w-7xl px-4 sm:px-6">
          <div className="flex items-center gap-2 rounded-xl border border-[#2D6A4F]/30 bg-[#E6F2EC] px-4 py-2 text-xs text-[#1F4B38]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Preparing photo previews, {previewsLeft} to go. This only happens once per photo.
          </div>
        </div>
      )}

      {/* Main Interactive Sketchbook Surface */}
      <main className="no-print px-3 pt-5 sm:px-6">
        {activeView === 'overview' || !currentDay ? (
          <TripOverview
            trip={activeTrip}
            photoUrls={photoUrls}
            distanceUnit={settings.distanceUnit}
            onSelectDay={(idx) => setActiveView(idx)}
            onUpdateTripMeta={(patch) =>
              updateActiveTrip((trip) => ({ ...trip, ...patch }))
            }
            lookupBusy={lookupBusy}
            onCleanGps={handleCleanGps}
            onUndoCleanup={() => {
              updateActiveTrip(undoCleanup);
              notify('Put your original GPS back.');
            }}
          />
        ) : (
          <>
            <DaySpread
              day={currentDay}
              photos={activeTrip.photos}
              photoUrls={photoUrls}
              distanceUnit={settings.distanceUnit}
              hasGeminiKey={Boolean(settings.geminiApiKey.trim())}
              geocodingActive={geocodeStatus.active}
              lookupBusy={lookupBusy}
              pendingLineCount={pendingLineCount}
              onMatchLines={() => void runLineLookup(activeTrip.id)}
              onFindLine={(routeId) => void runLineLookup(activeTrip.id, [routeId])}
              onUpdateDay={(patch) => handleUpdateDay(activeView as number, patch)}
              onUpdateStop={(stopId, patch) =>
                handleUpdateStop(activeView as number, stopId, patch)
              }
              onUpdateRoute={(routeId, patch) =>
                handleUpdateRoute(activeView as number, routeId, patch)
              }
              onUpdatePhotoCaption={handleUpdatePhotoCaption}
              onReassignPhotoStop={(pid, sid) =>
                handleReassignPhotoStop(activeView as number, pid, sid)
              }
              onGeocodeUnnamed={() => runGeocodeForTrip(activeTrip)}
              onGenerateAiJournal={() => handleGenerateAiJournal(activeView as number)}
              onGenerateAiCaption={(pid) =>
                handleGenerateAiCaption(activeView as number, pid)
              }
            />

            {/* Bottom Page Turn Bar */}
            <div className="mx-auto mt-5 flex max-w-7xl items-center justify-between text-xs">
              <button
                type="button"
                onClick={() =>
                  setActiveView(
                    (activeView as number) === 0 ? 'overview' : (activeView as number) - 1
                  )
                }
                className="flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3.5 py-2 font-medium text-[#2B2623] shadow-xs hover:bg-[#F2E9D8] cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
                <span>
                  {(activeView as number) === 0
                    ? 'Cover & Overview'
                    : `Day ${(activeView as number)}`}
                </span>
              </button>

              <span className="font-hand hidden text-lg text-[#6E655D] sm:inline">
                Use ← / → arrow keys to flip pages
              </span>

              {(activeView as number) < activeTrip.days.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setActiveView((activeView as number) + 1)}
                  className="flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3.5 py-2 font-medium text-[#2B2623] shadow-xs hover:bg-[#F2E9D8] cursor-pointer"
                >
                  <span>Day {(activeView as number) + 2}</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveView('overview')}
                  className="flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3.5 py-2 font-medium text-[#2B2623] shadow-xs hover:bg-[#F2E9D8] cursor-pointer"
                >
                  <span>Back to Cover</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              )}
            </div>
          </>
        )}
      </main>

      {/* Print-Only Full Multi-Page Sketchbook */}
      {printing && (
        <PrintSketchbookView
          trip={activeTrip}
          photoUrls={photoUrls}
          distanceUnit={settings.distanceUnit}
        />
      )}

      {/* Modals */}
      {showImport && (
        <ImportWizardModal
          settings={settings}
          onClose={() => setShowImport(false)}
          onOpenSettings={() => {
            setShowSettings(true);
          }}
          onTripCreated={handleTripCreated}
        />
      )}

      {showAddPhotos && (
        <AddPhotosModal
          trip={activeTrip}
          settings={settings}
          onClose={() => setShowAddPhotos(false)}
          onOpenSettings={() => setShowSettings(true)}
          onAdd={handleAddPhotos}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          activeTrip={activeTrip}
          onSaveSettings={handleSaveSettings}
          onImportTripBackup={handleImportTripBackup}
          onRestoreDemo={handleRestoreDemo}
          onClose={() => setShowSettings(false)}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`no-print fixed bottom-5 right-5 z-[1100] flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg ${
            toast.tone === 'error'
              ? 'border-red-300 bg-red-50 text-red-900'
              : 'border-[#2B2623]/20 bg-[#2B2623] text-[#FAF6EE]'
          }`}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
