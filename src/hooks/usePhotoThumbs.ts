import { useEffect, useMemo, useRef, useState } from 'react';
import type { SketchPhoto } from '../types/sketchbook';
import { getPhotoBlob, getPhotoThumbs, savePhotoThumb } from '../services/storage';
import { requestThumbnail } from '../services/thumbnailQueue';

const PUBLISH_EVERY_MS = 1500;

/**
 * Small preview URLs for every photo in the trip. Missing previews are made one at a time in
 * the background and saved, so a big album is only processed once.
 */
export function usePhotoThumbs(
  photos: Record<string, SketchPhoto>,
  /** Change this when photos that were missing have been added to the browser */
  refresh = 0
): {
  thumbUrls: Record<string, string>;
  remaining: number;
} {
  const cacheRef = useRef(new Map<string, string>());
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [remaining, setRemaining] = useState(0);

  // Editing a caption must not reload every photo, so only react to photos coming or going
  const idsKey = useMemo(() => Object.keys(photos).join('|'), [photos]);

  useEffect(() => {
    let cancelled = false;
    const cache = cacheRef.current;
    const current = photosRef.current;

    for (const [id, url] of cache) {
      if (current[id]) continue;
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      cache.delete(id);
    }
    for (const photo of Object.values(current)) {
      if (photo.demoDataUrl) cache.set(photo.id, photo.demoDataUrl);
    }
    const publish = () => setThumbUrls(Object.fromEntries(cache));

    async function load() {
      const missing = Object.keys(current).filter((id) => !cache.has(id));
      const stored = await getPhotoThumbs(missing);
      if (cancelled) return;
      for (const [id, blob] of stored) cache.set(id, URL.createObjectURL(blob));
      publish();

      const toMake = missing.filter((id) => !stored.has(id));
      let lastPublish = performance.now();
      setRemaining(toMake.length);
      for (let i = 0; i < toMake.length; i++) {
        if (performance.now() - lastPublish > PUBLISH_EVERY_MS) {
          lastPublish = performance.now();
          setRemaining(toMake.length - i);
          publish();
        }
        const id = toMake[i];
        try {
          const original = await getPhotoBlob(id);
          if (cancelled) return;
          if (!original) continue;
          const thumb = await requestThumbnail(original);
          if (cancelled) return;
          await savePhotoThumb(id, thumb);
          if (cancelled) return;
          cache.set(id, URL.createObjectURL(thumb));
        } catch {
          // This browser cannot read the photo, so its card shows "Photo unavailable"
        }
      }
      if (cancelled) return;
      setRemaining(0);
      publish();
    }

    publish();
    setRemaining(0);
    load().catch(() => setRemaining(0));
    return () => {
      cancelled = true;
    };
  }, [idsKey, refresh]);

  return { thumbUrls, remaining };
}
