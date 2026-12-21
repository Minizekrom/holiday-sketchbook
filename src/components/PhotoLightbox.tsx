import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Sparkles,
  X,
} from 'lucide-react';
import type { SketchPhoto, TimelineStop } from '../types/sketchbook';
import { useFullPhotoUrl } from '../hooks/useFullPhotoUrl';
import { formatClockTime } from '../utils/transportMeta';

interface PhotoLightboxProps {
  photoIds: string[];
  currentIndex: number;
  photos: Record<string, SketchPhoto>;
  photoUrls: Record<string, string>;
  dayStops: TimelineStop[];
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
  onUpdateCaption: (photoId: string, caption: string) => void;
  onReassignStop: (photoId: string, stopId: string | null) => void;
  onGenerateAiCaption?: (photoId: string) => Promise<void>;
  hasGeminiKey: boolean;
}

export function PhotoLightbox({
  photoIds,
  currentIndex,
  photos,
  photoUrls,
  dayStops,
  onClose,
  onNavigate,
  onUpdateCaption,
  onReassignStop,
  onGenerateAiCaption,
  hasGeminiKey,
}: PhotoLightboxProps) {
  const photoId = photoIds[currentIndex];
  const photo = photos[photoId];
  // Show the preview until the original is ready
  const url = useFullPhotoUrl(photo) ?? photoUrls[photoId];

  const [captionDraft, setCaptionDraft] = useState(photo?.caption ?? '');
  const [aiBusy, setAiBusy] = useState(false);

  useEffect(() => {
    setCaptionDraft(photo?.caption ?? '');
  }, [photoId, photo?.caption]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && currentIndex > 0) onNavigate(currentIndex - 1);
      if (e.key === 'ArrowRight' && currentIndex < photoIds.length - 1) {
        onNavigate(currentIndex + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentIndex, photoIds.length, onClose, onNavigate]);

  if (!photo) return null;

  const handleSaveCaption = () => {
    if (captionDraft !== (photo.caption ?? '')) {
      onUpdateCaption(photo.id, captionDraft);
    }
  };

  const handleAiCaption = async () => {
    if (!onGenerateAiCaption) return;
    setAiBusy(true);
    try {
      await onGenerateAiCaption(photo.id);
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div
      className="modal-back z-[1000]"
      onClick={onClose}
    >
      <div
        className="modal max-w-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-line bg-white px-4 py-2.5">
          <div className="flex items-center gap-3 text-[15px] text-muted">
            <span className="font-medium text-ink">
              {currentIndex + 1} / {photoIds.length}
            </span>
            {photo.takenAt && (
              <span className="flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {formatClockTime(photo.takenAt)}
              </span>
            )}
            {photo.coords && (
              <span className="hidden sm:flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" />
                {photo.coords.lat.toFixed(4)}, {photo.coords.lng.toFixed(4)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-muted hover:bg-line hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Image stage */}
        <div className="relative flex min-h-[260px] flex-1 items-center justify-center bg-ink p-4">
          {url ? (
            <img
              src={url}
              alt={photo.caption || photo.fileName}
              className="max-h-[56vh] max-w-full rounded object-contain shadow-lg"
            />
          ) : (
            <div className="text-sm text-white/70">Image preview unavailable</div>
          )}

          {currentIndex > 0 && (
            <button
              type="button"
              onClick={() => onNavigate(currentIndex - 1)}
              aria-label="Previous photo"
              className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 text-ink shadow hover:bg-white"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}
          {currentIndex < photoIds.length - 1 && (
            <button
              type="button"
              onClick={() => onNavigate(currentIndex + 1)}
              aria-label="Next photo"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 text-ink shadow hover:bg-white"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Caption & Stop Assignment Footer */}
        <div className="space-y-3 bg-white p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="text"
              value={captionDraft}
              onChange={(e) => setCaptionDraft(e.target.value)}
              onBlur={handleSaveCaption}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveCaption();
              }}
              placeholder="Add a caption"
              className="font-hand flex-1 rounded border border-line bg-white px-3 py-1.5 text-xl text-ink focus:border-act focus:outline-none"
            />
            {onGenerateAiCaption && (
              <button
                type="button"
                disabled={aiBusy}
                onClick={handleAiCaption}
                title={hasGeminiKey ? 'Generate caption with Gemini' : 'Add Gemini API key in Settings'}
                className="btn"
              >
                <Sparkles className="h-3.5 w-3.5 text-act" />
                <span>{aiBusy ? 'Captioning...' : 'Caption with Gemini'}</span>
              </button>
            )}
          </div>

          {dayStops.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[15px] text-muted">
              <label className="flex items-center gap-2">
                <span>Taken at</span>
                <select
                  value={photo.assignedStopId ?? ''}
                  onChange={(e) => onReassignStop(photo.id, e.target.value || null)}
                  className="rounded border border-line bg-white px-2 py-1 text-[15px] text-ink"
                >
                  <option value="">Not at a stop</option>
                  {dayStops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <span className="text-sm opacity-75">{photo.fileName}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
