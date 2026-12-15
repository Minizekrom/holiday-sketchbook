import { memo, useState } from 'react';
import { ImageOff } from 'lucide-react';
import type { SketchPhoto } from '../types/sketchbook';
import { formatClockTime } from '../utils/transportMeta';

interface PolaroidCardProps {
  photo: SketchPhoto;
  url?: string;
  onSelect: (photoId: string) => void;
  size?: 'sm' | 'md';
}

export const PolaroidCard = memo(function PolaroidCard({
  photo,
  url,
  onSelect,
  size = 'md',
}: PolaroidCardProps) {
  const [imgError, setImgError] = useState(false);
  const widthClass = size === 'sm' ? 'w-36 sm:w-40' : 'w-44 sm:w-52';
  const imgHeightClass = size === 'sm' ? 'h-28 sm:h-32' : 'h-36 sm:h-40';

  return (
    <button
      type="button"
      onClick={() => onSelect(photo.id)}
      style={{ transform: `rotate(${photo.tiltDeg}deg)` }}
      className={`polaroid-card tape-strip group relative shrink-0 text-left cursor-pointer print-avoid-break ${widthClass}`}
    >
      <div className={`relative w-full overflow-hidden bg-[#EFE8DA] ${imgHeightClass}`}>
        {url && !imgError ? (
          <img
            src={url}
            alt={photo.caption || photo.fileName}
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center text-[#6E655D]">
            <ImageOff className="h-5 w-5 opacity-60" />
            <span className="text-[10px] leading-tight">
              {photo.mimeType.includes('heic') || photo.mimeType.includes('heif')
                ? 'HEIC preview unsupported in this browser'
                : 'Photo unavailable'}
            </span>
          </div>
        )}
        {photo.takenAt && (
          <span className="font-mono-ticket absolute bottom-1 right-1 rounded bg-[#2B2623]/70 px-1.5 py-0.5 text-[10px] text-[#FAF6EE]">
            {formatClockTime(photo.takenAt)}
          </span>
        )}
      </div>

      <p className="font-hand mt-1.5 line-clamp-2 min-h-[2rem] text-center text-[15px] leading-snug text-[#2B2623]">
        {photo.caption || photo.fileName.replace(/\.[^.]+$/, '')}
      </p>
    </button>
  );
});
