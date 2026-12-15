import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePhotoFiles } from '../photoParser';

const heicToMock = vi.hoisted(() => vi.fn());
vi.mock('heic-to', () => ({ heicTo: heicToMock }));

const HEIC_BYTES = new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode('ftypheic'), 0, 0, 0, 0]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0, 0, 0, 0, 0, 0]);
const TAKEN = new Date('2025-10-14T09:00:00Z');

/** Smallest EXIF block holding only DateTimeOriginal. */
function exifBlock(dateTimeOriginal: string): Uint8Array<ArrayBuffer> {
  const tiff = new Uint8Array(64);
  const view = new DataView(tiff.buffer);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    view.setUint16(at, tag);
    view.setUint16(at + 2, type);
    view.setUint32(at + 4, count);
    view.setUint32(at + 8, value);
  };
  tiff.set([0x4d, 0x4d, 0, 0x2a]);
  view.setUint32(4, 8);
  view.setUint16(8, 1);
  entry(10, 0x8769, 4, 1, 26);
  view.setUint16(26, 1);
  entry(28, 0x9003, 2, 20, 44);
  tiff.set(new TextEncoder().encode(dateTimeOriginal), 44);
  return tiff;
}

function fileOf(bytes: Uint8Array<ArrayBuffer>, name: string, type = ''): File {
  return new File([bytes], name, { type, lastModified: TAKEN.getTime() });
}

describe('iPhone HEIC photo import', () => {
  beforeEach(() => {
    heicToMock.mockReset();
  });

  it('stores HEIC photos as JPEG and keeps their date', async () => {
    const jpeg = new Blob([JPEG_BYTES], { type: 'image/jpeg' });
    heicToMock.mockResolvedValue(jpeg);

    const { photos, blobs, warnings } = await parsePhotoFiles([
      fileOf(HEIC_BYTES, 'IMG_0001.HEIC', 'image/heic'),
    ]);

    expect(heicToMock).toHaveBeenCalledTimes(1);
    expect(blobs[photos[0].id]).toBe(jpeg);
    expect(photos[0].mimeType).toBe('image/jpeg');
    expect(photos[0].takenAt).toBe(TAKEN.toISOString());
    expect(warnings).toEqual([]);
  });

  it('reads the date taken from HEIC layouts that exifr cannot follow', async () => {
    heicToMock.mockResolvedValue(new Blob([JPEG_BYTES], { type: 'image/jpeg' }));
    const marker = new TextEncoder().encode('Exif\0\0');
    const bytes = new Uint8Array([
      ...HEIC_BYTES,
      ...marker, // the item table names "Exif" before the real block
      ...new Uint8Array(8),
      ...marker,
      ...exifBlock('2024:07:03 10:30:00'),
    ]);

    const { photos } = await parsePhotoFiles([fileOf(bytes, 'IMG_0004.HEIC', 'image/heic')]);

    expect(photos[0].takenAt).toBe(new Date(2024, 6, 3, 10, 30).toISOString());
  });

  it('does not convert a JPEG that only has a .heic name', async () => {
    const { photos, blobs } = await parsePhotoFiles([
      fileOf(JPEG_BYTES, 'IMG_0002.heic', 'image/heic'),
    ]);

    expect(heicToMock).not.toHaveBeenCalled();
    expect(photos[0].mimeType).toBe('image/jpeg');
    expect(blobs[photos[0].id].type).toBe('image/jpeg');
  });

  it('keeps the original and warns when a HEIC cannot be converted', async () => {
    heicToMock.mockRejectedValue(new Error('bad file'));
    const file = fileOf(HEIC_BYTES, 'IMG_0003.HEIC', 'image/heic');

    const { photos, blobs, warnings } = await parsePhotoFiles([file]);

    expect(blobs[photos[0].id]).toBe(file);
    expect(photos[0].mimeType).toBe('image/heic');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('1 iPhone photo');
  });

  it('leaves ordinary JPEGs alone', async () => {
    const file = fileOf(JPEG_BYTES, 'beach.jpg', 'image/jpeg');
    const { photos, blobs } = await parsePhotoFiles([file]);

    expect(heicToMock).not.toHaveBeenCalled();
    expect(blobs[photos[0].id]).toBe(file);
  });
});
