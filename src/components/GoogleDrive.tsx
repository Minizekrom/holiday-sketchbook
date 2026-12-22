import { X } from 'lucide-react';
import type { CopyQuestion } from '../hooks/useGoogleDrive';
import type { OnlineTrip } from '../services/onlineTrips';
import type { HolidayTrip } from '../types/sketchbook';
import { formatLongDate } from '../utils/transportMeta';

/** "22 Dec, 14:03", with the year when it was not this year. */
function formatSaved(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'an unknown day';
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface DriveStatusProps {
  trip: HolidayTrip;
  /** This trip is being saved right now */
  saving: boolean;
  /** Something else is running that has to finish first */
  disabled: boolean;
  onSave: () => void;
  onOpenList: () => void;
}

/** The line on the cover that says whether the trip is safe online. */
export function DriveStatus({ trip, saving, disabled, onSave, onOpenList }: DriveStatusProps) {
  if (trip.isDemo) {
    return (
      <button type="button" disabled={disabled} onClick={onOpenList} className="link">
        Open a trip from Google Drive
      </button>
    );
  }
  if (saving) return <>Saving to Google Drive...</>;
  const { online } = trip;
  return (
    <>
      {online
        ? `Saved to Google Drive ${formatSaved(online.savedAt)}.`
        : 'This trip is only in this browser.'}
      {online?.changed && ' Changes since then are only in this browser.'}{' '}
      {(!online || online.changed) && (
        <button type="button" disabled={disabled} onClick={onSave} className="link">
          {online ? 'Save changes' : 'Save to Google Drive'}
        </button>
      )}
    </>
  );
}

function describeTrip(trip: OnlineTrip): string {
  const dates =
    trip.dateStart === trip.dateEnd
      ? formatLongDate(trip.dateStart)
      : `${formatLongDate(trip.dateStart)} to ${formatLongDate(trip.dateEnd)}`;
  const photos = `${trip.photoCount} ${trip.photoCount === 1 ? 'photo' : 'photos'}`;
  return `${dates}, ${trip.dateEnd.slice(0, 4)}. ${photos}.`;
}

export function OnlineTripsModal({
  trips,
  onOpen,
  onClose,
}: {
  trips: OnlineTrip[];
  onOpen: (trip: OnlineTrip) => void;
  onClose: () => void;
}) {
  return (
    <div className="modal-back z-[950]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="online-trips-title"
        className="modal max-w-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-6 pt-4 pb-3">
          <h2 id="online-trips-title" className="text-2xl">
            Trips in your Google Drive
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1.5 text-muted hover:bg-line"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 pb-4">
          {trips.length === 0 ? (
            <p className="py-6">
              No trips here yet. On the computer that has your trip, open its cover and press Save to
              Google Drive. If you did, check that you signed in with the same Google account.
            </p>
          ) : (
            <ul>
              {trips.map((trip) => (
                <li
                  key={trip.tripId}
                  className="flex items-center gap-5 border-b border-line py-4 last:border-0"
                >
                  <div className="min-w-0 flex-1">
                    <h3 className="text-lg break-words">{trip.title}</h3>
                    <p className="text-[15px] text-muted">{describeTrip(trip)}</p>
                    <p className="text-[15px] text-muted">Saved {formatSaved(trip.savedAt)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpen(trip)}
                    aria-label={`Open ${trip.title}`}
                    className="btn btn-primary"
                  >
                    Open
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

export function CopyQuestionModal({
  question,
  onAnswer,
}: {
  question: CopyQuestion;
  onAnswer: (keep: 'mine' | 'theirs' | 'cancel') => void;
}) {
  const { title, theirs, savedHere, askedBy } = question;
  return (
    <div className="modal-back z-[960]">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="copy-question-title"
        aria-describedby="copy-question-text"
        className="modal max-w-lg"
      >
        <div className="space-y-4 overflow-y-auto px-6 pt-5 pb-6">
          <h2 id="copy-question-title" className="text-2xl">
            Which copy do you want to keep?
          </h2>
          <div id="copy-question-text" className="space-y-3">
            <p>
              “{title}” is different on this computer and in Google Drive. The Google Drive copy was
              saved {formatSaved(theirs.savedAt)}.{' '}
              {savedHere
                ? `This computer last saved it ${formatSaved(savedHere)}.`
                : 'This computer has not saved it there before.'}
            </p>
            <p className="text-muted">
              Notes, photos and changes that are only in the other copy will be lost. To keep both, press
              Cancel and make a full backup in Settings first.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => onAnswer('cancel')}
              className="btn justify-center"
            >
              Cancel
            </button>
            <button type="button" onClick={() => onAnswer('mine')} className="btn justify-center">
              {askedBy === 'save'
                ? 'Keep this computer’s copy, and replace the one in Google Drive'
                : 'Keep this computer’s copy, and change nothing'}
            </button>
            <button type="button" onClick={() => onAnswer('theirs')} className="btn justify-center">
              Keep the Google Drive copy, and replace the one on this computer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
