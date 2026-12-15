const HEIC_NAME = /\.(heic|heif)$/i;
const JPEG_QUALITY = 0.88;

const EXIF_MARKER = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"

function isHeic(fileName: string, blob: Blob): boolean {
  return HEIC_NAME.test(fileName) || /hei[cf]/i.test(blob.type);
}

/**
 * exifr misses the EXIF block in some HEIC layouts (it ignores iloc base offsets),
 * which would lose the photo's date and GPS. Find the block directly instead.
 * Returns undefined for other formats or when there is no EXIF block.
 */
export async function findHeicExif(fileName: string, blob: Blob): Promise<Uint8Array | undefined> {
  if (!isHeic(fileName, blob)) return undefined;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let at = bytes.indexOf(EXIF_MARKER[0]);
  while (at !== -1) {
    if (EXIF_MARKER.every((b, i) => bytes[at + i] === b)) {
      const start = at + EXIF_MARKER.length;
      const [a, b, c, d] = bytes.subarray(start, start + 4);
      const bigEndian = a === 0x4d && b === 0x4d && c === 0 && d === 0x2a;
      const littleEndian = a === 0x49 && b === 0x49 && c === 0x2a && d === 0;
      if (bigEndian || littleEndian) return bytes.slice(start);
    }
    at = bytes.indexOf(EXIF_MARKER[0], at + 1);
  }
  return undefined;
}

async function readHeader(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(0, 12).arrayBuffer());
}

/**
 * Most browsers cannot display iPhone HEIC photos, so store them as JPEG instead.
 * Read EXIF from the original first: the converted JPEG has no metadata.
 * The converter is large, so it is only downloaded when a HEIC photo turns up.
 * Throws when the photo cannot be converted.
 */
export async function toDisplayableBlob(fileName: string, blob: Blob): Promise<Blob> {
  if (!isHeic(fileName, blob)) return blob;

  // Some exports contain JPEG data under a .heic name
  const header = await readHeader(blob);
  if (header[0] === 0xff && header[1] === 0xd8) {
    return new Blob([blob], { type: 'image/jpeg' });
  }

  const { heicTo } = await import('heic-to');
  return heicTo({ blob, type: 'image/jpeg', quality: JPEG_QUALITY });
}
