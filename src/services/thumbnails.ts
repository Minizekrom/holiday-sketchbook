const THUMB_WIDTH = 512;
const SMALL_ENOUGH_BYTES = 120_000;

/**
 * Makes a small preview of a photo. Showing full-size photos everywhere can use gigabytes of
 * memory and crash the browser, so only the photo viewer loads the original.
 */
export async function createThumbnail(photo: Blob): Promise<Blob> {
  if (photo.size <= SMALL_ENOUGH_BYTES) return photo;
  const bitmap = await createImageBitmap(photo, { resizeWidth: THUMB_WIDTH, resizeQuality: 'medium' });
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  } finally {
    bitmap.close();
  }
}
