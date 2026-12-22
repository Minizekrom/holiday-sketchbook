import { useEffect, useRef, useState } from 'react';
import type { HolidayTrip, OnlineCopy } from '../types/sketchbook';
import { connectDrive, DRIVE_SCOPE, type Drive } from '../services/driveApi';
import { requestGoogleToken, type GoogleToken } from '../services/googleSignIn';
import {
  knowsSave,
  listOnlineTrips,
  openOnlineTrip,
  saveTripOnline,
  WrongAccountError,
  type OnlineTrip,
} from '../services/onlineTrips';
import { deletePhotoBlobs, storedPhotoIds } from '../services/storage';

/** A token this close to running out is not used for a new request. */
const TOKEN_MARGIN_MS = 60_000;

export interface DriveJob {
  kind: 'save' | 'open' | 'list';
  title: string;
  tripId?: string;
  done: number;
  total: number;
  /** The sign-in ran out, and only a click can renew it */
  needsSignIn: boolean;
}

/** Both this computer and Google Drive have changes the other has not seen. */
export interface CopyQuestion {
  askedBy: 'save' | 'open';
  title: string;
  theirs: OnlineTrip;
  /** When this computer last saved it */
  savedHere?: string;
}

interface Options {
  clientId: string;
  /** The trip as it is right now, not as it was at the last render */
  findTrip: (tripId: string) => HolidayTrip | undefined;
  /** `saved` is the trip as it was sent. It may have been edited since. */
  onSaved: (saved: HolidayTrip, online: OnlineCopy) => void;
  /** Stores and shows a trip, in place of `replaced` when this computer had it already */
  onOpened: (trip: HolidayTrip, replaced: HolidayTrip | undefined) => Promise<void>;
  onShow: (tripId: string) => void;
  /** Photos that were missing from a trip in this browser are here now */
  onPhotosFound: () => void;
  /** Stores what is being typed in this trip right now */
  finishTyping: (tripId: string) => Promise<void>;
  /** Why trips cannot be swapped right now, if so */
  whyBusy: () => string | undefined;
  notify: (message: string, tone?: 'info' | 'error') => void;
}

const photosGone = (n: number) =>
  n > 0 ? ` ${n} ${n === 1 ? 'photo was' : 'photos were'} no longer there.` : '';

/** Resolves like the promise, or fails as soon as the job is stopped. */
function orStopped<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Cancelled', 'AbortError'));
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** Saving trips to the user's own Google Drive and opening them again. One job runs at a time. */
export function useGoogleDrive(options: Options) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [job, setJob] = useState<DriveJob | null>(null);
  const [question, setQuestion] = useState<CopyQuestion | null>(null);
  /** The open list of trips in Drive */
  const [list, setList] = useState<OnlineTrip[] | null>(null);

  const jobRef = useRef<AbortController | null>(null);
  // Kept in memory only, so closing the page signs out
  const tokenRef = useRef<(GoogleToken & { clientId: string }) | null>(null);
  const chooseAccountRef = useRef(false);
  const renewalRef = useRef<{ promise: Promise<string>; resolve: (token: string) => void } | null>(
    null
  );

  useEffect(() => () => jobRef.current?.abort(), []);

  const usableToken = (rejected?: string): string | undefined => {
    const token = tokenRef.current;
    return token &&
      token.value !== rejected &&
      token.clientId === optionsRef.current.clientId &&
      token.expiresAt - TOKEN_MARGIN_MS > Date.now()
      ? token.value
      : undefined;
  };

  const signIn = async (): Promise<string> => {
    const { clientId } = optionsRef.current;
    const token = await requestGoogleToken(clientId, DRIVE_SCOPE, chooseAccountRef.current);
    chooseAccountRef.current = false;
    tokenRef.current = { ...token, clientId };
    return token.value;
  };

  const forgetAccount = () => {
    tokenRef.current = null;
    chooseAccountRef.current = true;
  };

  /** Runs one job. Call it straight from a click, because it may open the sign-in window. */
  const run = async (
    first: Pick<DriveJob, 'kind' | 'title' | 'tripId'>,
    work: (drive: Drive, onProgress: (done: number, total: number) => void) => Promise<void>
  ) => {
    if (jobRef.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    jobRef.current = controller;
    setJob({ ...first, done: 0, total: 0, needsSignIn: false });

    const getToken = async (rejected?: string): Promise<string> => {
      const token = usableToken(rejected);
      if (token) return token;
      if (!renewalRef.current) {
        let resolve!: (token: string) => void;
        const promise = new Promise<string>((r) => (resolve = r));
        renewalRef.current = { promise, resolve };
        setJob((j) => j && { ...j, needsSignIn: true });
      }
      return orStopped(renewalRef.current.promise, signal);
    };

    try {
      if (!usableToken()) await orStopped(signIn(), signal);
      await work(connectDrive({ getToken, signal }), (done, total) =>
        setJob((j) => j && { ...j, done, total })
      );
    } catch (err) {
      if (err instanceof WrongAccountError) forgetAccount();
      if (!signal.aborted) {
        optionsRef.current.notify(
          err instanceof Error ? err.message : 'Google Drive did not answer. Try again later.',
          'error'
        );
      }
    } finally {
      jobRef.current = null;
      renewalRef.current = null;
      setJob(null);
    }
  };

  const save = (tripId: string, agreed: { replaceSaveId?: string; startAgain?: boolean } = {}) => {
    const trip = optionsRef.current.findTrip(tripId);
    if (!trip) return;
    void run({ kind: 'save', title: trip.title, tripId }, async (drive, onProgress) => {
      const result = await saveTripOnline(drive, trip, { ...agreed, onProgress });
      if (result.status === 'gone') {
        const startAgain = window.confirm(
          `The copy of "${trip.title}" you saved before is not in this Google Drive. It was deleted, or you signed in with a different Google account.\n\nPress OK to save a whole new copy here, or Cancel to try another account.`
        );
        // This job has to end first
        if (startAgain) setTimeout(() => save(tripId, { startAgain: true }), 0);
        else forgetAccount();
        return;
      }
      if (result.status === 'conflict') {
        setQuestion({
          askedBy: 'save',
          title: trip.title,
          theirs: result.theirs,
          savedHere: trip.online?.savedAt,
        });
        return;
      }
      optionsRef.current.onSaved(trip, result.online);
      optionsRef.current.notify(
        `Saved "${trip.title}" to Google Drive.${photosGone(result.missingCount)}`
      );
    });
  };

  const showList = () =>
    void run({ kind: 'list', title: '' }, async (drive) => setList(await listOnlineTrips(drive)));

  /** Shows a trip this computer already has the latest copy of, after getting any missing photos. */
  const showLocal = async (local: HolidayTrip, online: OnlineTrip) => {
    const { onShow, notify, onPhotosFound } = optionsRef.current;
    const ids = Object.values(local.photos).flatMap((p) => (p.demoDataUrl ? [] : [p.id]));
    const stored = await storedPhotoIds(ids);
    onShow(local.id);
    if (stored.size === ids.length) {
      notify(
        local.online?.changed
          ? 'This computer has newer changes to this trip than Google Drive.'
          : 'This computer already has the latest copy of this trip.'
      );
      return;
    }
    await run({ kind: 'open', title: online.title, tripId: local.id }, async (drive, onProgress) => {
      const opened = await openOnlineTrip(drive, online.fileId, { onProgress });
      const found = opened?.addedPhotoIds.length ?? 0;
      if (found > 0) onPhotosFound();
      optionsRef.current.notify(
        `Got ${found} missing ${found === 1 ? 'photo' : 'photos'} from Google Drive.${photosGone(opened?.missingCount ?? 0)}`
      );
    });
  };

  const open = (online: OnlineTrip, replaceLocal = false) => {
    const local = optionsRef.current.findTrip(online.tripId);
    if (local && !replaceLocal) {
      if (knowsSave(local, online.saveId)) {
        setList(null);
        void showLocal(local, online);
        return;
      }
      if (!local.online || local.online.changed) {
        setList(null);
        setQuestion({
          askedBy: 'open',
          title: local.title,
          theirs: online,
          savedHere: local.online?.savedAt,
        });
        return;
      }
    }

    setList(null);
    void run(
      { kind: 'open', title: online.title, tripId: online.tripId },
      async (drive, onProgress) => {
        const opened = await openOnlineTrip(drive, online.fileId, {
          onProgress,
          mayOpen: ({ photos }) => {
            const lost = Object.keys(local?.photos ?? {}).filter((id) => !photos[id]).length;
            return (
              lost === 0 ||
              window.confirm(
                `${lost} ${lost === 1 ? 'photo in this trip is' : 'photos in this trip are'} not in the Google Drive copy, and will be deleted from this computer.\n\nPress Cancel to keep this computer's copy.`
              )
            );
          },
        });
        if (!opened) return;
        const { trip, missingCount, addedPhotoIds } = opened;
        try {
          await optionsRef.current.finishTyping(online.tripId);
          const busy = optionsRef.current.whyBusy();
          if (busy) throw new Error(busy);
          if (optionsRef.current.findTrip(online.tripId) !== local) {
            throw new Error(
              'You changed this trip while it was opening, so the copy on this computer was kept.'
            );
          }
          await optionsRef.current.onOpened(trip, local);
        } catch (err) {
          await deletePhotoBlobs(addedPhotoIds);
          throw err;
        }
        optionsRef.current.notify(
          `Opened "${trip.title}" from Google Drive.${photosGone(missingCount)}`
        );
      }
    );
  };

  const answer = (keep: 'mine' | 'theirs' | 'cancel') => {
    if (!question) return;
    setQuestion(null);
    const { theirs, askedBy } = question;
    if (keep === 'theirs') {
      open(theirs, true);
    } else if (keep === 'mine' && askedBy === 'save') {
      save(theirs.tripId, { replaceSaveId: theirs.saveId });
    } else if (keep === 'mine') {
      optionsRef.current.onShow(theirs.tripId);
    }
  };

  /** For the button shown when the sign-in ran out during a job. */
  const carryOn = async () => {
    const renewal = renewalRef.current;
    if (!renewal) return;
    try {
      const token = await signIn();
      if (renewalRef.current !== renewal) return;
      renewalRef.current = null;
      setJob((j) => j && { ...j, needsSignIn: false });
      renewal.resolve(token);
    } catch (err) {
      optionsRef.current.notify(
        err instanceof Error ? err.message : 'Google sign-in did not work. Try again.',
        'error'
      );
    }
  };

  return {
    job,
    question,
    list,
    save,
    showList,
    open,
    answer,
    carryOn: () => void carryOn(),
    closeList: () => setList(null),
    stop: () => jobRef.current?.abort(),
  };
}
