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
      className="fixed inset-0 z-[900] flex items-center justify-center bg-[#2B2623]/65 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="paper-surface flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border-2 border-[#2B2623]/25 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#2B2623]/15 bg-[#F4EBDC] px-6 py-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#2B2623]">Add Photos</h2>
            <p className="text-xs text-[#6E655D]">
              To “{trip.title}”. Your notes, titles and existing photos stay as they are.
            </p>
          </div>
          <button
            type="button"
            title="Close"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#6E655D] hover:bg-[#2B2623]/10 cursor-pointer"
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

        <div className="flex justify-end gap-2 border-t border-[#2B2623]/15 bg-[#F4EBDC] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-4 py-2 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={photos.length === 0 || saving}
            onClick={handleAdd}
            className="flex items-center gap-1.5 rounded-lg bg-[#C85A32] px-5 py-2 text-xs font-semibold text-[#FAF6EE] shadow-xs hover:bg-[#B24C27] disabled:opacity-45 cursor-pointer"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
            {photos.length === 0
              ? 'Add to Sketchbook'
              : `Add ${photos.length} ${photos.length === 1 ? 'Photo' : 'Photos'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
