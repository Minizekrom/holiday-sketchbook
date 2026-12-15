import { useEffect, useState } from 'react';
import type { SketchPhoto } from '../types/sketchbook';
import { getPhotoBlob } from '../services/storage';

/**
 * Resolves SketchPhoto records to renderable URLs (demoDataUrl or IndexedDB Blob object URLs)
 * and cleans up object URLs on unmount or when photos change.
 */
export function usePhotoUrls(photos: Record<string, SketchPhoto>): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    const createdObjectUrls: string[] = [];

    async function resolveAll() {
      const next: Record<string, string> = {};
      const entries = Object.values(photos);

      for (const photo of entries) {
        if (photo.demoDataUrl) {
          next[photo.id] = photo.demoDataUrl;
        } else {
          try {
            const blob = await getPhotoBlob(photo.id);
            if (blob && !cancelled) {
              const objUrl = URL.createObjectURL(blob);
              createdObjectUrls.push(objUrl);
              next[photo.id] = objUrl;
            }
          } catch {
            // Skip unreadable blob
          }
        }
      }

      if (!cancelled) {
        setUrls(next);
      } else {
        for (const u of createdObjectUrls) URL.revokeObjectURL(u);
      }
    }

    void resolveAll();

    return () => {
      cancelled = true;
      for (const u of createdObjectUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [photos]);

  return urls;
}
