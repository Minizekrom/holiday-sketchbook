import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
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
  deletePhotoBlobs,
  deleteTrip as deleteTripFromDb,
  getPhotoBlob,
  loadSettings,
  loadTrips,
  onTripSavedElsewhere,
  protectStorage,
  savePhotoBlobs,
  saveSettings,
  saveTrip,
} from './services/storage';
import { createDemoTrip } from './data/demoTrip';
import { geocodeUnnamedStopsInTrip } from './services/geocoder';
import {
  legsNeedingLookup,
  lookUpChanges,
  lookUpLines,
  ridesNeedingChanges,
  type LegRef,
  type RideNow,
} from './services/transitLines';
import { chooseWay, putBackRide, recordWays, surroundingsOf } from './services/changeOfLine';
import { recordLineMatch, reusePick } from './services/transitMatcher';
import { cleanTrip, findSplitRides, joinSplitRide, undoCleanup } from './services/tripCleanup';
import { generateDayJournal, generatePhotoCaption } from './services/geminiService';
import { addPhotosToTrip, recomputeDayStats } from './services/tripAssembler';
import { useGoogleDrive } from './hooks/useGoogleDrive';
import { usePhotoThumbs } from './hooks/usePhotoThumbs';
import { DEFAULT_GOOGLE_CLIENT_ID } from './config';
import { formatShortDate } from './utils/transportMeta';
import { TripOverview } from './components/TripOverview';
import { DaySpread } from './components/DaySpread';
import { CopyQuestionModal, DriveStatus, OnlineTripsModal } from './components/GoogleDrive';
import { ImportWizardModal } from './components/ImportWizardModal';
import { AddPhotosModal } from './components/AddPhotosModal';
import { SettingsModal } from './components/SettingsModal';
import { PrintSketchbookView } from './components/PrintSketchbookView';

const NO_PHOTOS: Record<string, SketchPhoto> = {};

/** Gives a sample trip saved by an older version the current sample pictures. */
function withFreshSamplePictures(trip: HolidayTrip): HolidayTrip {
  if (!trip.isDemo) return trip;
  const fresh = createDemoTrip().photos;
  return {
    ...trip,
    photos: Object.fromEntries(
      Object.entries(trip.photos).map(([id, photo]) => [
        id,
        fresh[id] ? { ...photo, demoDataUrl: fresh[id].demoDataUrl } : photo,
      ])
    ),
  };
}

function findRoute(trip: HolidayTrip | undefined, routeId: string): TimelineRoute | undefined {
  for (const day of trip?.days ?? []) {
    for (const e of day.entries) if (e.kind === 'route' && e.route.id === routeId) return e.route;
  }
  return undefined;
}

/** A ride with the places visited around it. */
function findRide(trip: HolidayTrip | undefined, routeId: string): RideNow | undefined {
  for (const { entries } of trip?.days ?? []) {
    for (const e of entries) {
      if (e.kind === 'route' && e.route.id === routeId) {
        return { route: e.route, around: surroundingsOf(entries, routeId) };
      }
    }
  }
  return undefined;
}

/** "Day 3 and Day 5" for the days these rides are on. */
function daysOf(trip: HolidayTrip | undefined, routeIds: Set<string>): string {
  const days = (trip?.days ?? [])
    .filter((d) => d.entries.some((e) => e.kind === 'route' && routeIds.has(e.route.id)))
    .map((d) => `Day ${d.dayNumber}`);
  return days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days.at(-1)}` : (days[0] ?? '');
}

const allRoutes = (trip: HolidayTrip) =>
  trip.days.flatMap((d) => d.entries.flatMap((e) => (e.kind === 'route' ? [e.route] : [])));

/** The trip with this link to its Google Drive copy, which no longer has the latest changes. */
const editedSince = (trip: HolidayTrip, online = trip.online): HolidayTrip => ({
  ...trip,
  online: online && { ...online, changed: true },
});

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

function DayTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  // Keep the open day in sight on long trips
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [active]);
  return (
    <button
      ref={ref}
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={`shrink-0 border-y-3 whitespace-nowrap ${
        active
          ? 'border-t-transparent border-b-act font-bold'
          : 'border-transparent font-medium text-muted hover:text-ink'
      }`}
    >
      {children}
    </button>
  );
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone?: 'info' | 'error' } | null>(null);

  const [geocodeStatus, setGeocodeStatus] = useState<{
    active: boolean;
    done: number;
    total: number;
    currentName?: string;
  }>({ active: false, done: 0, total: 0 });
  const geocodeAbortRef = useRef<AbortController | null>(null);
  const [lineStatus, setLineStatus] = useState({ active: false, changes: false, done: 0, total: 0 });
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
          setTrips(loadedTrips.map(withFreshSamplePictures));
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

  useEffect(
    () =>
      onTripSavedElsewhere((saved) => {
        const trip = withFreshSamplePictures(saved);
        setTrips((prev) =>
          prev.some((t) => t.id === trip.id)
            ? prev.map((t) => (t.id === trip.id ? trip : t))
            : [...prev, trip]
        );
      }),
    []
  );

  const activeTrip = useMemo(
    () => trips.find((t) => t.id === activeTripId) ?? trips[0] ?? null,
    [trips, activeTripId]
  );

  const pendingLineCount = useMemo(
    () =>
      activeTrip
        ? legsNeedingLookup(activeTrip).length + ridesNeedingChanges(activeTrip).length
        : 0,
    [activeTrip]
  );

  const [photosFound, setPhotosFound] = useState(0);
  const { thumbUrls: photoUrls, remaining: previewsLeft } = usePhotoThumbs(
    activeTrip?.photos ?? NO_PHOTOS,
    photosFound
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
      if (document.querySelector('.modal') || !activeTrip) return;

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
  }, [activeTrip, activeView]);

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
        prev.map((t) => {
          if (t.id !== id) return t;
          const next = updater(t);
          if (next === t) return t;
          return { ...editedSince(next, t.online), updatedAt: new Date().toISOString() };
        })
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
      // Rides that fit no single line may have had a change of line
      const ridesToSplit = () => {
        const now = current();
        const rides = now ? ridesNeedingChanges(now) : [];
        return routeIds ? rides.filter((ride) => routeIds.includes(ride.routeId)) : rides;
      };
      const total = new Set([...legs, ...ridesToSplit()].map((ride) => ride.routeId)).size;
      if (total === 0) return;

      const controller = new AbortController();
      lineAbortRef.current = controller;
      const showProgress = (changes: boolean) => (done: number, count: number) =>
        setLineStatus({ active: true, changes, done, total: count });
      showProgress(false)(0, legs.length);
      const found = new Set<string>();
      const toAnswer = new Set<string>();
      let usedSeveralLines = false;
      try {
        let { failed } = await lookUpLines(
          legs,
          (leg) => findRoute(current(), leg.routeId),
          (leg, match) => {
            if (match.status !== 'none') found.add(leg.routeId);
            updateTripById(tripId, (t) =>
              mapRoute(t, leg.routeId, (r) => reusePick(recordLineMatch(r, match), allRoutes(t)))
            );
          },
          showProgress(false),
          controller.signal,
          Boolean(routeIds)
        );
        if (controller.signal.aborted) return;

        // Rides that fit nothing may be one ride the Timeline cut in two
        await settle();
        const now = current();
        const splits = now && !routeIds && failed === 0 ? findSplitRides(now) : [];
        if (splits.length > 0) {
          showProgress(false)(0, splits.length);
          await lookUpLines(
            splits.map((split) => ({ dayIndex: -1, routeId: split.firstId, split })),
            (leg) => leg.split.joined,
            (leg, match) => updateTripById(tripId, (t) => joinSplitRide(t, leg.split, match)),
            showProgress(false),
            controller.signal
          );
          if (controller.signal.aborted) return;
          await settle();
        }

        // When every server just failed, asking bigger questions would only take minutes more
        const rides = failed >= 3 && failed === legs.length ? [] : ridesToSplit();
        if (rides.length > 0) {
          showProgress(true)(0, rides.length);
          const changes = await lookUpChanges(
            rides,
            (ride) => findRide(current(), ride.routeId),
            (ride, match) => {
              if (match.status !== 'none') found.add(ride.routeId);
              if (match.status === 'choose') toAnswer.add(ride.routeId);
              usedSeveralLines = match.status === 'matched';
              updateTripById(tripId, (t) => recordWays(t, ride.routeId, match));
            },
            showProgress(true),
            controller.signal
          );
          if (controller.signal.aborted) return;
          failed += changes.failed;
        }

        if (failed > 0) {
          notify(
            `OpenStreetMap is busy: ${failed} ${failed === 1 ? 'ride was' : 'rides were'} not checked. Try again later.`,
            'error'
          );
        } else if (routeIds) {
          notify(
            usedSeveralLines
              ? 'Found the lines for this ride. You changed on the way.'
              : toAnswer.size > 0
                ? 'You may have changed lines on this ride. Pick the way you went.'
                : found.size > 0
                  ? 'Found the line for this ride.'
                  : 'No line on OpenStreetMap fits this ride.'
          );
        } else {
          // Leaves out rides settled by an answer given before
          await settle();
          const asking = new Set(
            [...toAnswer].filter((id) => {
              const route = findRoute(current(), id);
              return route && !route.change && route.lineMatch?.ways;
            })
          );
          notify(
            `Matched ${found.size} of ${total} rides to real lines.${
              asking.size > 0
                ? ` On ${asking.size === 1 ? 'one ride' : `${asking.size} rides`} you may have changed lines: pick the way you went on ${daysOf(current(), asking)}.`
                : ''
            }`
          );
        }
      } finally {
        setLineStatus({ active: false, changes: false, done: 0, total: 0 });
        lineAbortRef.current = null;
      }
    },
    [notify, updateTripById]
  );

  /** Looks for a change of line because the user says there was one. */
  const runChangeLookup = async (tripId: string, routeId: string) => {
    if (lineAbortRef.current) return;
    const controller = new AbortController();
    lineAbortRef.current = controller;
    const current = () => tripsRef.current.find((t) => t.id === tripId);
    setLineStatus({ active: true, changes: true, done: 0, total: 1 });
    try {
      let hasWays = false;
      const { failed } = await lookUpChanges(
        [{ dayIndex: -1, routeId }],
        (ride) => findRide(current(), ride.routeId),
        (ride, match) => {
          hasWays = Boolean(match.ways);
          updateTripById(tripId, (t) => recordWays(t, ride.routeId, match));
        },
        undefined,
        controller.signal,
        true
      );
      if (controller.signal.aborted) return;
      if (failed > 0) notify('OpenStreetMap is busy. Try again later.', 'error');
      else notify(hasWays ? 'Pick the way you went.' : 'No change of line on OpenStreetMap fits this ride.');
    } finally {
      setLineStatus({ active: false, changes: false, done: 0, total: 0 });
      lineAbortRef.current = null;
    }
  };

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
        // The trip may have been saved to Google Drive in the meantime
        const online = tripsRef.current.find((t) => t.id === updated.id)?.online;
        await saveTrip(editedSince(updated, online));
        setTrips((prev) =>
          prev.map((t) => (t.id === updated.id ? editedSince(updated, t.online) : t))
        );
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
    const addTo = (trip: HolidayTrip) =>
      addPhotosToTrip(trip, photos, openDay?.date ?? trip.days[0]?.date ?? trip.dateStart);
    const { addedIds, duplicateCount, outsideCount } = addTo(activeTrip);

    const message = [`Added ${addedIds.length} ${addedIds.length === 1 ? 'photo' : 'photos'}.`];
    if (duplicateCount > 0) message.push(`${duplicateCount} already in this trip.`);
    if (outsideCount > 0) message.push(`${outsideCount} taken outside the trip's dates.`);
    if (addedIds.length === 0) {
      notify(message.join(' '), 'error');
      return;
    }

    try {
      await savePhotoBlobs(Object.fromEntries(addedIds.map((id) => [id, blobs[id]])));
      // Storing many photos takes a while, and the trip may have changed since
      const now = tripsRef.current.find((t) => t.id === activeTrip.id);
      if (!now) return;
      const trip = editedSince(addTo(now).trip);
      setTrips((prev) => prev.map((t) => (t.id === trip.id ? trip : t)));
      await saveTrip(trip);
      // A photo can add a missing day, so keep the same date open
      if (openDay) setActiveView(trip.days.findIndex((d) => d.date === openDay.date));
      setShowAddPhotos(false);
      notify(message.join(' '));
    } catch {
      notify('Could not save the photos. Your browser storage may be full.', 'error');
    }
  };

  const handleDeleteTrip = async (trip: HolidayTrip) => {
    const warning = trip.online
      ? `Delete "${trip.title}" from this computer? Nothing is deleted from your Google Drive, but check that the copy is still there first.${
          trip.online.changed ? ' Changes since you last saved there will be lost.' : ''
        }`
      : `Delete sketchbook "${trip.title}"? This cannot be undone.`;
    if (!window.confirm(warning)) return;
    if (drive.job?.tripId === trip.id) drive.stop();
    const photoIds = Object.keys(trip.photos);
    await deleteTripFromDb(trip.id, photoIds);
    const remaining = tripsRef.current.filter((t) => t.id !== trip.id);
    if (remaining.length === 0) {
      const demo = createDemoTrip();
      await saveTrip(demo);
      setTrips([demo]);
      setActiveTripId(demo.id);
    } else {
      setTrips((prev) => prev.filter((t) => t.id !== trip.id));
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

  const drive = useGoogleDrive({
    clientId: settings.googleClientId.trim() || DEFAULT_GOOGLE_CLIENT_ID,
    findTrip: (id) => tripsRef.current.find((t) => t.id === id),
    onSaved: (saved, online) => {
      setTrips((prev) =>
        prev.map((t) =>
          t.id === saved.id ? { ...t, online: { ...online, changed: t !== saved } } : t
        )
      );
      const now = tripsRef.current.find((t) => t.id === saved.id);
      if (!now) return;
      saveTrip({ ...now, online: { ...online, changed: now !== saved } }).catch(() =>
        notify('Could not save your last change. Your browser storage may be full.', 'error')
      );
      // An edit stored just before this was drawn would put the old link back
      unsavedIdsRef.current.add(saved.id);
      void settle().then(saveEdits);
    },
    onPhotosFound: () => setPhotosFound((n) => n + 1),
    finishTyping: async (id) => {
      if (id !== activeTrip?.id) return;
      // Text boxes report what was typed when they lose focus
      (document.activeElement as HTMLElement | null)?.blur();
      await settle();
    },
    onOpened: async (opened, replaced) => {
      // A line search would write its answers for the old copy into the new one
      if (replaced) lineAbortRef.current?.abort();
      await saveTrip(opened);
      void protectStorage();
      setTrips((prev) =>
        replaced ? prev.map((t) => (t.id === opened.id ? opened : t)) : [opened, ...prev]
      );
      // Leave someone who has gone on with another trip where they are
      const busyElsewhere =
        document.querySelector('.modal') || document.activeElement?.matches('input, textarea');
      if (!busyElsewhere && activeTrip?.id !== opened.id) showTrip(opened.id);
      const stillUsed = new Set(
        [opened, ...tripsRef.current.filter((t) => t.id !== opened.id)].flatMap((t) =>
          Object.keys(t.photos)
        )
      );
      await deletePhotoBlobs(
        Object.keys(replaced?.photos ?? {}).filter((id) => !stillUsed.has(id))
      ).catch(() => {});
    },
    onShow: (id) => showTrip(id),
    whyBusy: () =>
      geocodeAbortRef.current
        ? 'Places are still being named. Open the trip again when that is done.'
        : undefined,
    notify,
  });

  const showTrip = (id: string) => {
    setActiveTripId(id);
    setActiveView('overview');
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
        updateActiveTrip((trip) =>
          trip.photos[photoId]
            ? {
                ...trip,
                photos: {
                  ...trip.photos,
                  [photoId]: { ...trip.photos[photoId], caption, aiGeneratedCaption: true },
                },
              }
            : trip
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not caption photo.', 'error');
    }
  };

  if (loading || !activeTrip) {
    return (
      <p className="flex min-h-screen items-center justify-center text-lg font-medium">
        Opening your sketchbook...
      </p>
    );
  }

  const currentDay =
    typeof activeView === 'number' ? activeTrip.days[activeView] ?? null : null;

  /** Opens a day from the bottom of the page, or the cover when there is no such day. */
  const goTo = (dayIndex: number) => {
    setActiveView(activeTrip.days[dayIndex] ? dayIndex : 'overview');
    window.scrollTo(0, 0);
  };

  const busyMessage = geocodeStatus.active
    ? `Naming places on OpenStreetMap, ${geocodeStatus.done} of ${geocodeStatus.total}${
        geocodeStatus.currentName ? `: ${geocodeStatus.currentName}` : ''
      }`
    : lineStatus.active
      ? `${
          lineStatus.changes
            ? 'Looking for rides with a change of line'
            : 'Matching rides to real bus and train lines'
        } on OpenStreetMap, ${lineStatus.done} of ${lineStatus.total}`
      : null;

  const { job } = drive;
  const driveMessage =
    job &&
    (job.needsSignIn
      ? 'Google needs you to sign in again to carry on.'
      : job.kind === 'list'
        ? 'Looking in your Google Drive...'
        : `${job.kind === 'save' ? 'Saving' : 'Opening'} “${job.title}” ${
            job.kind === 'save' ? 'to' : 'from'
          } Google Drive${
            job.total > 0 ? `, ${job.done} of ${job.total} photos` : ''
          }. Keep this page open.`);
  const driveDisabled = Boolean(job) || geocodeStatus.active;

  const actions: Array<{ label: string; run: () => void; disabled?: boolean; title?: string }> = [
    {
      label: 'Add photos',
      run: () => setShowAddPhotos(true),
      disabled: geocodeStatus.active || job?.kind === 'open',
      title: geocodeStatus.active
        ? 'Wait until the places have been named'
        : job?.kind === 'open'
          ? 'Wait until the trip has opened'
          : undefined,
    },
    { label: 'Print', run: () => void handlePrint(), title: 'Print, or save as a PDF' },
    { label: 'Settings', run: () => setShowSettings(true) },
  ];
  if (trips.length > 1) {
    actions.push({
      label: 'Delete trip',
      run: () => void handleDeleteTrip(activeTrip),
      title: `Delete ${activeTrip.title}`,
    });
  }

  return (
    <div className="min-h-screen">
      <header className="no-print sticky top-0 z-[500] border-b border-line bg-white">
        <div className="page flex flex-wrap items-stretch gap-x-6 lg:h-[59px] lg:flex-nowrap">
          <button
            type="button"
            onClick={() => setActiveView('overview')}
            className="hidden text-[19px] font-extrabold tracking-tight lg:block"
          >
            WanderSketch
          </button>

          <select
            aria-label="Holiday"
            value={activeTrip.id}
            onChange={(e) => {
              setActiveTripId(e.target.value);
              setActiveView('overview');
            }}
            className="h-[51px] max-w-[70%] min-w-0 truncate bg-white text-[17px] font-bold lg:h-auto lg:max-w-[230px] lg:text-base lg:font-medium lg:text-muted"
          >
            {trips.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>

          <nav
            aria-label="Days"
            className="no-scrollbar order-last flex h-11 w-full gap-6 overflow-x-auto lg:order-none lg:h-auto lg:w-auto lg:min-w-0 lg:flex-1"
          >
            <DayTab active={activeView === 'overview'} onClick={() => setActiveView('overview')}>
              Cover
            </DayTab>
            {activeTrip.days.map((day, idx) => (
              <DayTab key={day.date} active={activeView === idx} onClick={() => setActiveView(idx)}>
                Day {day.dayNumber}
                <span className="font-normal">, {formatShortDate(day.date)}</span>
              </DayTab>
            ))}
          </nav>

          <div className="hidden items-center gap-5 text-[15px] font-medium whitespace-nowrap lg:flex">
            {actions.map((a) => (
              <button
                key={a.label}
                type="button"
                onClick={a.run}
                disabled={a.disabled}
                title={a.title}
                className="hover:text-act disabled:opacity-45"
              >
                {a.label}
              </button>
            ))}
            <button type="button" onClick={() => setShowImport(true)} className="btn btn-primary">
              New holiday
            </button>
          </div>

          <button
            type="button"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className="ml-auto px-1 font-semibold lg:hidden"
          >
            {menuOpen ? 'Close' : 'Menu'}
          </button>
        </div>

        {menuOpen && (
          <div
            className="absolute inset-x-0 top-full border-y border-line bg-white shadow-lg lg:hidden"
            onClick={() => setMenuOpen(false)}
          >
            {[{ label: 'New holiday', run: () => setShowImport(true), disabled: false }, ...actions].map(
              (a) => (
                <button
                  key={a.label}
                  type="button"
                  onClick={a.run}
                  disabled={a.disabled}
                  className="block w-full border-t border-line px-[18px] py-3 text-left font-semibold first:border-0 hover:bg-wash disabled:opacity-45"
                >
                  {a.label}
                </button>
              )
            )}
          </div>
        )}
      </header>

      {(busyMessage || driveMessage || previewsLeft > 0) && (
        <div className="no-print bg-wash" role="status">
          <div className="page flex flex-wrap items-center gap-x-6 py-2 text-[15px]">
            {busyMessage && (
              <span>
                {busyMessage}
                <button
                  type="button"
                  onClick={() =>
                    (geocodeStatus.active ? geocodeAbortRef : lineAbortRef).current?.abort()
                  }
                  className="link ml-4"
                >
                  Stop
                </button>
              </span>
            )}
            {driveMessage && (
              <span>
                {driveMessage}
                {job?.needsSignIn && (
                  <button type="button" onClick={drive.carryOn} className="link ml-4">
                    Continue
                  </button>
                )}
                <button type="button" onClick={drive.stop} className="link ml-4">
                  Stop
                </button>
              </span>
            )}
            {previewsLeft > 0 && (
              <span>Preparing photo previews, {previewsLeft} to go. This happens once per photo.</span>
            )}
          </div>
        </div>
      )}

      <main className="no-print">
        {activeView === 'overview' || !currentDay ? (
          <TripOverview
            trip={activeTrip}
            photoUrls={photoUrls}
            distanceUnit={settings.distanceUnit}
            onSelectDay={(idx) => setActiveView(idx)}
            onUpdateTripMeta={(patch) =>
              updateActiveTrip((trip) => ({ ...trip, ...patch }))
            }
            onlineStatus={
              <DriveStatus
                trip={activeTrip}
                saving={job?.kind === 'save' && job.tripId === activeTrip.id}
                disabled={driveDisabled}
                onSave={() => drive.save(activeTrip.id)}
                onOpenList={drive.showList}
              />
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
              previousDay={activeTrip.days[(activeView as number) - 1]}
              nextDay={activeTrip.days[(activeView as number) + 1]}
              onPrevious={() => goTo((activeView as number) - 1)}
              onNext={() => goTo((activeView as number) + 1)}
              photos={activeTrip.photos}
              photoUrls={photoUrls}
              distanceUnit={settings.distanceUnit}
              hasGeminiKey={Boolean(settings.geminiApiKey.trim())}
              geocodingActive={geocodeStatus.active}
              lookupBusy={lookupBusy}
              pendingLineCount={pendingLineCount}
              onMatchLines={() => void runLineLookup(activeTrip.id)}
              onFindLine={(routeId) => void runLineLookup(activeTrip.id, [routeId])}
              onFindChanges={(routeId) => void runChangeLookup(activeTrip.id, routeId)}
              onChooseWay={(rideId, wayId) => updateActiveTrip((t) => chooseWay(t, rideId, wayId))}
              onPutBackRide={(rideId) => updateActiveTrip((t) => putBackRide(t, rideId))}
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
          driveDisabled={driveDisabled}
          onSaveOnline={() => drive.save(activeTrip.id)}
          onOpenOnline={drive.showList}
          onClose={() => setShowSettings(false)}
        />
      )}

      {drive.list && (
        <OnlineTripsModal trips={drive.list} onOpen={drive.open} onClose={drive.closeList} />
      )}
      {drive.question && (
        <CopyQuestionModal question={drive.question} onAnswer={drive.answer} />
      )}

      {toast && (
        <div
          role={toast.tone === 'error' ? 'alert' : 'status'}
          className={`no-print fixed right-4 bottom-4 left-4 z-[1100] flex items-start gap-5 rounded px-4 pt-3 pb-2 text-[15px] font-medium text-white shadow-lg sm:left-auto sm:max-w-md ${
            toast.tone === 'error' ? 'bg-red-800' : 'bg-ink'
          }`}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="ml-auto font-bold underline underline-offset-4"
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
