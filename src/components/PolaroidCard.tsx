import { memo, useState } from 'react';
import type { SketchPhoto } from '../types/sketchbook';
import { formatClockTime } from '../utils/transportMeta';

interface PolaroidCardProps {
  photo: SketchPhoto;
  url?: string;
  onSelect: (photoId: string) => void;
}

export const PolaroidCard = memo(function PolaroidCard({ photo, url, onSelect }: PolaroidCardProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  return (
    <button type="button" onClick={() => onSelect(photo.id)} className="shot print-avoid-break">
      {url && url !== failedUrl ? (
        <img
          src={url}
          alt={photo.caption || photo.fileName}
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(url)}
          className="aspect-[4/3] w-full bg-wash object-cover"
        />
      ) : (
        <span className="flex aspect-[4/3] w-full items-center justify-center bg-wash p-2 text-center text-sm text-muted">
          {photo.mimeType.includes('heic') || photo.mimeType.includes('heif')
            ? 'This browser cannot show HEIC photos'
            : 'No preview'}
        </span>
      )}
      {photo.caption ? (
        <span className="font-hand mt-2 line-clamp-3 text-[21px] leading-[1.15] font-medium">
          {photo.caption}
        </span>
      ) : (
        photo.takenAt && (
          <span className="mt-1.5 block text-sm text-muted">{formatClockTime(photo.takenAt)}</span>
        )
      )}
    </button>
  );
});
