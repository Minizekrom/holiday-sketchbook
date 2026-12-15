import { memo, useState } from 'react';
import { Clock, MapPin, Pencil } from 'lucide-react';
import type { SketchPhoto, TimelineStop } from '../types/sketchbook';
import { formatDuration, formatTimeRange } from '../utils/transportMeta';
import { PolaroidCard } from './PolaroidCard';

interface StopCardProps {
  stop: TimelineStop;
  stopNumber: number;
  photos: Record<string, SketchPhoto>;
  photoUrls: Record<string, string>;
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

  return (
    <article
      // Stops far off screen are skipped until scrolled near; this is their estimated height
      style={{
        contentVisibility: 'auto',
        containIntrinsicSize: `auto ${150 + Math.ceil(stopPhotos.length / 3) * 225}px`,
      }}
      className={`ink-box relative p-4 transition-all print-avoid-break ${
        isSelected ? 'ring-2 ring-[#C85A32]/50 border-[#C85A32]' : ''
      }`}
    >
      {/* Header row */}
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={() => onSelect(stop.id)}
          title="Locate stop on map"
          className={`font-display mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-[#FAF6EE] text-sm font-bold text-[#FAF6EE] shadow-sm transition cursor-pointer ${
            isSelected
              ? 'bg-[#C85A32] scale-110'
              : 'bg-[#2B2623] hover:bg-[#C85A32]'
          }`}
        >
          {stopNumber}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            {editingName ? (
              <input
                type="text"
                autoFocus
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
                className="font-display w-full max-w-md rounded border border-[#C85A32]/50 bg-[#FFFDF9] px-2 py-0.5 text-lg font-semibold text-[#2B2623] focus:outline-none"
              />
            ) : (
              <div className="group flex items-center gap-1.5">
                <h3
                  onClick={() => {
                    setNameDraft(stop.name);
                    setEditingName(true);
                  }}
                  title="Click to rename place"
                  className="font-display cursor-text text-lg font-semibold leading-snug text-[#2B2623] hover:text-[#C85A32]"
                >
                  {stop.name}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(stop.name);
                    setEditingName(true);
                  }}
                  className="no-print rounded p-0.5 text-[#6E655D] opacity-0 transition group-hover:opacity-80 hover:bg-[#2B2623]/10 cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <span className="font-mono-ticket inline-flex items-center gap-1 rounded-full bg-[#EFE7D8] px-2.5 py-0.5 text-[11px] text-[#5C534B]">
              <Clock className="h-3 w-3" />
              {formatTimeRange(stop.startTime, stop.endTime)}
              {stop.durationMinutes > 0 && ` · ${formatDuration(stop.durationMinutes)}`}
            </span>
          </div>

          {stop.address && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-[#6E655D]">
              <MapPin className="h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">{stop.address}</span>
            </p>
          )}
        </div>
      </div>

      {/* Ruled handwritten note */}
      <div className="mt-3 pl-11">
        <textarea
          rows={stop.note && stop.note.length > 90 ? 3 : 2}
          value={noteDraft}
          onChange={(e) => setNoteDraft(e.target.value)}
          onBlur={commitNote}
          placeholder="Jot down a memory, dish you tried, or street detail..."
          className="notebook-ruled font-hand w-full resize-y rounded-lg border border-[#2B2623]/12 px-3 py-1 text-[19px] text-[#2B2623] placeholder:text-[#6E655D]/55 focus:border-[#C85A32]/50 focus:outline-none"
        />
      </div>

      {/* Polaroid gallery for this stop */}
      {stopPhotos.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-4 pl-2 sm:pl-11">
          {stopPhotos.map((photo) => (
            <PolaroidCard
              key={photo.id}
              photo={photo}
              url={photoUrls[photo.id]}
              size="sm"
              onSelect={onSelectPhoto}
            />
          ))}
        </div>
      )}
    </article>
  );
});
