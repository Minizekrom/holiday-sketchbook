import { useEffect, useState } from 'react';
import type { SketchPhoto } from '../types/sketchbook';
import { getPhotoBlob } from '../services/storage';

/** The original photo, loaded only while it is open in the viewer. */
export function useFullPhotoUrl(photo: SketchPhoto | undefined): string | undefined {
  const [loaded, setLoaded] = useState<{ id: string; url: string } | null>(null);
  const id = photo?.id;
  const demoUrl = photo?.demoDataUrl;

  useEffect(() => {
    if (!id || demoUrl) return;
    let cancelled = false;
    let url: string | undefined;
    getPhotoBlob(id)
      .then((blob) => {
        if (!blob || cancelled) return;
        url = URL.createObjectURL(blob);
        setLoaded({ id, url });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, demoUrl]);

  return demoUrl ?? (loaded?.id === id ? loaded?.url : undefined);
}
