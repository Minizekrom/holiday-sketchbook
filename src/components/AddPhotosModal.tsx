import { useState } from 'react';
import { ImagePlus, Loader2, X } from 'lucide-react';
import type { AppSettings, HolidayTrip, SketchPhoto } from '../types/sketchbook';
import { PhotoImportPanel } from './PhotoImportPanel';

interface AddPhotosModalProps {
  trip: HolidayTrip;
  settings: AppSettings;
  onClose: () => void;
  onOpenSettings: () => void;
  onAdd: (photos: SketchPhoto[], blobs: Record<string, Blob>) => Promise<void>;
}

export function AddPhotosModal({
  trip,
  settings,
  onClose,
  onOpenSettings,
  onAdd,
}: AddPhotosModalProps) {
  const [photos, setPhotos] = useState<SketchPhoto[]>([]);
  const [blobs, setBlobs] = useState<Record<string, Blob>>({});
  const [saving, setSaving] = useState(false);

  const handleAdd = async () => {
    setSaving(true);
    await onAdd(photos, blobs);
    setSaving(false);
  };

  return (
    <div
      className="modal-back z-[900]"
      onClick={onClose}
    >
      <div
        className="modal max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-6 pt-4 pb-3">
          <div>
            <h2 className="text-2xl">Add photos</h2>
            <p className="text-[15px] text-muted">
              To “{trip.title}”. Your notes, titles and existing photos stay as they are.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1.5 text-muted hover:bg-line"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          <PhotoImportPanel
            settings={settings}
            photos={photos}
            onAddPhotos={(added, addedBlobs) => {
              setPhotos((prev) => [...prev, ...added]);
              setBlobs((prev) => ({ ...prev, ...addedBlobs }));
            }}
            onClearPhotos={() => {
              setPhotos([]);
              setBlobs({});
            }}
            onOpenSettings={onOpenSettings}
          />
        </div>

        <div className="flex justify-end gap-2 border-t border-line px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="btn"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={photos.length === 0 || saving}
            onClick={handleAdd}
            className="btn btn-primary"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
            {photos.length === 0
              ? 'Add photos'
              : `Add ${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
