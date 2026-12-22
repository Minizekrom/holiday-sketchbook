import type { HolidayTrip, OnlineCopy, SketchPhoto } from '../types/sketchbook';
import { DriveError, labelled, type Drive, type DriveFile } from './driveApi';
import { deletePhotoBlobs, getPhotoBlob, savePhotoBlobs, storedPhotoIds } from './storage';

const FORMAT = 'wandersketch-online';
const FILE_ENDING = '.wandersketch.json';
const AT_ONCE = 4;

interface TripFile {
  format: typeof FORMAT;
  version: 1;
  saveId: string;
  savedAt: string;
  trip: HolidayTrip;
  /** Photo id to its file in Drive */
  photoFiles: Record<string, string>;
}

/** A trip saved in Google Drive, as shown in the list. */
export interface OnlineTrip {
  tripId: string;
  fileId: string;
  saveId: string;
  savedAt: string;
  title: string;
  dateStart: string;
  dateEnd: string;
  photoCount: number;
}

type Progress = (done: number, total: number) => void;

export type SaveResult =
  | { status: 'saved'; online: OnlineCopy; missingCount: number }
  /** Drive has a save this computer has not seen */
  | { status: 'conflict'; theirs: OnlineTrip }
  /** The copy was deleted for good, or this is another Google account */
  | { status: 'gone' };

// Remembered before a save is sent. When the reply gets lost, this shows the save was our own.
const sendingKey = (tripId: string) => `wandersketch-sending:${tripId}`;

function rememberSending(tripId: string, saveId: string): void {
  try {
    localStorage.setItem(sendingKey(tripId), saveId);
  } catch {
    // Then a lost reply only means one question too many
  }
}

/** Whether this computer made or already has this save. */
export function knowsSave(trip: HolidayTrip, saveId: string): boolean {
  if (trip.online?.saveId === saveId) return true;
  try {
    return localStorage.getItem(sendingKey(trip.id)) === saveId;
  } catch {
    return false;
  }
}

/** Works through a list a few at a time. When one fails, the rest stop before this throws. */
async function eachOf<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let stopped = false;
  const results = await Promise.allSettled(
    Array.from({ length: AT_ONCE }, async () => {
      while (!stopped && next < items.length) {
        try {
          await work(items[next++]);
        } catch (err) {
          stopped = true;
          throw err;
        }
      }
    })
  );
  const failure = results.find((r) => r.status === 'rejected');
  if (failure) throw failure.reason;
}

function describeFile(file: DriveFile): OnlineTrip | undefined {
  const labels = file.appProperties ?? {};
  if (!labels.tripId || !labels.saveId) return undefined;
  return {
    tripId: labels.tripId,
    fileId: file.id,
    saveId: labels.saveId,
    savedAt: labels.savedAt ?? file.modifiedTime ?? '',
    title: file.name.endsWith(FILE_ENDING) ? file.name.slice(0, -FILE_ENDING.length) : file.name,
    dateStart: labels.dateStart ?? '',
    dateEnd: labels.dateEnd ?? '',
    photoCount: Number(labels.photoCount) || 0,
  };
}

/** The trips saved in this Google Drive, last saved first. */
export async function listOnlineTrips(drive: Drive): Promise<OnlineTrip[]> {
  const trips = new Map<string, OnlineTrip>();
  for (const file of await drive.find(labelled({ kind: 'trip-file' }))) {
    const trip = describeFile(file);
    // The newest comes first, so a leftover older file of the same trip is left out
    if (trip && !trips.has(trip.tripId)) trips.set(trip.tripId, trip);
  }
  return [...trips.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/** The trip's file in Drive. The search can be a little behind, so a known file is asked for by id. */
async function findTripFile(
  drive: Drive,
  trip: HolidayTrip
): Promise<{ file?: DriveFile; gone?: boolean }> {
  const known = trip.online && (await drive.get(trip.online.fileId));
  if (known && !known.trashed) return { file: known };
  const [file] = await drive.find(labelled({ kind: 'trip-file', tripId: trip.id }));
  return { file, gone: Boolean(trip.online) && !known && !file };
}

async function findTripFolder(drive: Drive, trip: HolidayTrip): Promise<DriveFile> {
  const [existing] = await drive.find(labelled({ kind: 'trip-folder', tripId: trip.id }));
  if (existing) return existing;
  const [home] = await drive.find(labelled({ kind: 'home' }));
  const homeId =
    home?.id ??
    (await drive.createFolder({ name: 'WanderSketch', appProperties: { kind: 'home' } })).id;
  return drive.createFolder({
    name: trip.title,
    parents: [homeId],
    appProperties: { kind: 'trip-folder', tripId: trip.id },
  });
}

/** The photo in memory, or undefined when it is gone or this browser can no longer read it. */
async function readPhoto(photo: SketchPhoto): Promise<Blob | undefined> {
  try {
    const blob = await getPhotoBlob(photo.id);
    return blob && new Blob([await blob.arrayBuffer()], { type: blob.type || photo.mimeType });
  } catch {
    return undefined;
  }
}

/**
 * Saves a trip with its photos to Google Drive. Only photos that are not there yet are sent, and the
 * trip file goes last, so stopping half way leaves the last good copy as it was.
 * `replaceSaveId` is a save from another computer that the user agreed to replace, and `startAgain`
 * means they agreed to a new copy when the old one is not in this Google Drive.
 */
export async function saveTripOnline(
  drive: Drive,
  trip: HolidayTrip,
  {
    replaceSaveId,
    startAgain,
    onProgress,
  }: { replaceSaveId?: string; startAgain?: boolean; onProgress?: Progress } = {}
): Promise<SaveResult> {
  const newerCopy = (file: DriveFile | undefined): OnlineTrip | undefined => {
    const theirs = file && describeFile(file);
    return theirs && theirs.saveId !== replaceSaveId && !knowsSave(trip, theirs.saveId)
      ? theirs
      : undefined;
  };

  const { file: tripFile, gone } = await findTripFile(drive, trip);
  if (gone && !startAgain) return { status: 'gone' };
  const conflict = newerCopy(tripFile);
  if (conflict) return { status: 'conflict', theirs: conflict };

  const folder = await findTripFolder(drive, trip);
  const photoFiles: Record<string, string> = {};
  // Found by label and not by folder, because the user may have moved them
  for (const file of await drive.find(labelled({ kind: 'photo', tripId: trip.id }))) {
    const photoId = file.appProperties?.photoId;
    if (photoId && trip.photos[photoId]) photoFiles[photoId] = file.id;
  }

  const photos = Object.values(trip.photos).filter((photo) => !photo.demoDataUrl);
  const toSend = photos.filter((photo) => !photoFiles[photo.id]);
  let done = photos.length - toSend.length;
  let missingCount = 0;
  onProgress?.(done, photos.length);
  await eachOf(toSend, async (photo) => {
    const blob = await readPhoto(photo);
    if (blob) {
      const file = await drive.upload(
        {
          name: photo.fileName,
          parents: [folder.id],
          appProperties: { kind: 'photo', tripId: trip.id, photoId: photo.id },
        },
        blob
      );
      photoFiles[photo.id] = file.id;
    } else {
      missingCount++;
    }
    onProgress?.(++done, photos.length);
  });

  // The photos can take an hour, which is long enough for another computer to save
  const latest = toSend.length > 0 ? (await findTripFile(drive, trip)).file : tripFile;
  const lateConflict = newerCopy(latest);
  if (lateConflict) return { status: 'conflict', theirs: lateConflict };

  const saveId = crypto.randomUUID();
  const savedAt = new Date().toISOString();
  const contents: TripFile = {
    format: FORMAT,
    version: 1,
    saveId,
    savedAt,
    trip: { ...trip, online: undefined },
    photoFiles,
  };
  rememberSending(trip.id, saveId);
  const saved = await drive.upload(
    {
      name: `${trip.title}${FILE_ENDING}`,
      // Google refuses parents when replacing a file
      ...(latest ? {} : { parents: [folder.id] }),
      appProperties: {
        kind: 'trip-file',
        tripId: trip.id,
        saveId,
        savedAt,
        dateStart: trip.dateStart,
        dateEnd: trip.dateEnd,
        photoCount: String(photos.length),
      },
    },
    new Blob([JSON.stringify(contents)], { type: 'application/json' }),
    latest?.id
  );
  if (latest && describeFile(latest)?.title !== trip.title && folder.name !== trip.title) {
    // The trip is saved by now, so a folder with the old name is no reason to fail
    await drive.rename(folder.id, trip.title).catch(() => {});
  }
  return { status: 'saved', online: { fileId: saved.id, saveId, savedAt }, missingCount };
}

/**
 * Downloads a trip from Google Drive with the same ids, so saving it again updates the same copy.
 * Photos already in this browser are kept. The caller saves the returned trip.
 * `mayOpen` is asked before the photos are downloaded, and returns false to leave it.
 */
export async function openOnlineTrip(
  drive: Drive,
  fileId: string,
  {
    onProgress,
    mayOpen,
  }: { onProgress?: Progress; mayOpen?: (trip: HolidayTrip) => boolean } = {}
): Promise<{ trip: HolidayTrip; missingCount: number; addedPhotoIds: string[] } | undefined> {
  let contents: TripFile;
  try {
    contents = JSON.parse(await (await drive.download(fileId)).text()) as TripFile;
  } catch (err) {
    if (err instanceof SyntaxError) throw new Error('This trip file in Google Drive is damaged.');
    throw err;
  }
  if (contents.format !== FORMAT || !Array.isArray(contents.trip?.days)) {
    throw new Error('This file in Google Drive is not a WanderSketch trip.');
  }
  if (contents.version !== 1) {
    throw new Error('This trip was saved by a newer version. Refresh the page and try again.');
  }

  const { trip, photoFiles, saveId, savedAt } = contents;
  if (mayOpen && !mayOpen(trip)) return undefined;
  const photos = Object.values(trip.photos).filter((photo) => !photo.demoDataUrl);
  const stored = await storedPhotoIds(photos.map((photo) => photo.id));
  const toGet = photos.filter((photo) => !stored.has(photo.id));
  const addedPhotoIds: string[] = [];
  let done = photos.length - toGet.length;
  let missingCount = 0;
  onProgress?.(done, photos.length);

  try {
    await eachOf(toGet, async (photo) => {
      const blob = await downloadPhoto(drive, photoFiles[photo.id]);
      if (blob) {
        addedPhotoIds.push(photo.id);
        await savePhotoBlobs({ [photo.id]: blob.slice(0, blob.size, photo.mimeType) });
      } else {
        // Signing in again half way with another account makes every photo look deleted
        if (!(await drive.get(fileId))) throw new WrongAccountError();
        missingCount++;
      }
      onProgress?.(++done, photos.length);
    });
  } catch (err) {
    // After a lost connection the next try carries on from here, so those photos stay
    if (!(err instanceof DriveError)) await deletePhotoBlobs(addedPhotoIds);
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      throw new Error('There is not enough space in this browser for the photos in this trip.');
    }
    throw err;
  }
  return { trip: { ...trip, online: { fileId, saveId, savedAt } }, missingCount, addedPhotoIds };
}

/** The sign-in belongs to an account that cannot see this trip. */
export class WrongAccountError extends DriveError {
  constructor() {
    super('This Google account does not have this trip. Try again with the account you saved it with.', 404);
  }
}

/** Undefined when the photo was deleted from Drive, or was never sent. */
async function downloadPhoto(drive: Drive, fileId: string | undefined): Promise<Blob | undefined> {
  if (!fileId) return undefined;
  try {
    return await drive.download(fileId);
  } catch (err) {
    if (err instanceof DriveError && err.status === 404) return undefined;
    throw err;
  }
}
