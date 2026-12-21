import { memo, useState, type CSSProperties } from 'react';
import type { SketchPhoto, TimelineStop } from '../types/sketchbook';
import { formatDuration, formatTimeRange } from '../utils/transportMeta';
import { GrowingText } from './DraftField';
import { PolaroidCard } from './PolaroidCard';

interface StopCardProps {
  stop: TimelineStop;
  stopNumber: number;
  photos: Record<string, SketchPhoto>;
  photoUrls: Record<string, string>;
  /** Colours of the line coming in and going out; none at the ends of the day */
  trackIn?: string;
  trackOut?: string;
  footIn: boolean;
  footOut: boolean;
  isSelected: boolean;
  onSelect: (stopId: string) => void;
  onSelectPhoto: (photoId: string) => void;
  onUpdateStop: (stopId: string, patch: Partial<TimelineStop>) => void;
}

export const StopCard = memo(function StopCard({
  stop,
  stopNumber,
  photos,
  photoUrls,
  trackIn,
  trackOut,
  footIn,
  footOut,
  isSelected,
  onSelect,
  onSelectPhoto,
  onUpdateStop,
}: StopCardProps) {
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(stop.name);
  const [noteDraft, setNoteDraft] = useState(stop.note ?? '');

  const commitName = () => {
    setEditingName(false);
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== stop.name) {
      onUpdateStop(stop.id, { name: trimmed, isUnnamed: false });
    } else {
      setNameDraft(stop.name);
    }
  };

  const commitNote = () => {
    if (noteDraft !== (stop.note ?? '')) {
      onUpdateStop(stop.id, { note: noteDraft });
    }
  };

  const stopPhotos = stop.photoIds
    .map((id) => photos[id])
    .filter((p): p is SketchPhoto => Boolean(p));
  const photoHeight = stopPhotos.length === 1 ? 330 : Math.ceil(stopPhotos.length / 3) * 205;

  return (
    <article
      // Stops far off screen are skipped until scrolled near; this is their estimated height
      style={
        {
          contentVisibility: 'auto',
          containIntrinsicSize: `auto ${140 + photoHeight}px`,
          '--track-in': trackIn,
          '--track-out': trackOut,
        } as CSSProperties
      }
      className={`stop pr-1 pb-9 ${footIn ? 'foot-in' : ''} ${footOut ? 'foot-out' : ''}`}
    >
      <button
        type="button"
        onClick={() => onSelect(stop.id)}
        title="Show on the map"
        aria-label={`Show stop ${stopNumber}, ${stop.name}, on the map`}
        aria-pressed={isSelected}
        className={`station ${isSelected ? 'selected' : ''}`}
      >
        {stopNumber}
      </button>

      {editingName ? (
        <input
          type="text"
          autoFocus
          aria-label="Place name"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitName();
            if (e.key === 'Escape') {
              setNameDraft(stop.name);
              setEditingName(false);
            }
          }}
          className="field mt-1 text-xl font-bold"
        />
      ) : (
        <h2 className="pt-2.5 text-[23px]">
          <button
            type="button"
            onClick={() => {
              setNameDraft(stop.name);
              setEditingName(true);
            }}
            title="Rename this place"
            className="text-left hover:text-act"
          >
            {stop.name}
          </button>
        </h2>
      )}

      <p className="mt-1 text-[15px] text-muted">
        <span className="font-semibold text-ink">{formatTimeRange(stop.startTime, stop.endTime)}</span>
        {stop.durationMinutes > 0 && ` (${formatDuration(stop.durationMinutes)})`}
        {stop.address && `, ${stop.address}`}
      </p>

      <GrowingText
        value={noteDraft}
        onChange={setNoteDraft}
        onBlur={commitNote}
        placeholder="Add a note"
        ariaLabel={`Note for ${stop.name}`}
        className="font-hand mt-2.5 max-w-[40ch] text-2xl leading-[1.25] font-medium"
      />

      {stopPhotos.length > 0 && (
        <div className={`shots mt-4 ${stopPhotos.length === 1 ? 'single' : ''}`}>
          {stopPhotos.map((photo) => (
            <PolaroidCard
              key={photo.id}
              photo={photo}
              url={photoUrls[photo.id]}
              onSelect={onSelectPhoto}
            />
          ))}
        </div>
      )}
    </article>
  );
});
