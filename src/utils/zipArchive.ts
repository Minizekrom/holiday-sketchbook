/**
 * A small ZIP reader and writer for backups that can be several gigabytes. JSZip holds the whole
 * archive in memory; this only points at the photos where they already are on disk and reads
 * one at a time. Photos are stored as they are, because JPEGs do not shrink any further.
 */
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const UTF8_NAMES = 0x0800;

export interface ZipFile {
  name: string;
  data: Blob;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

async function crc32(blob: Blob): Promise<number> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let crc = MAX32;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ MAX32) >>> 0;
}

/** Packs little-endian fields, each given as [size in bytes, value]. */
function pack(...fields: Array<[2 | 4 | 8, number]>): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(fields.reduce((n, [size]) => n + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else if (size === 4) view.setUint32(at, value, true);
    else view.setBigUint64(at, BigInt(value), true);
    at += size;
  }
  return out;
}

export async function buildZip(
  files: ZipFile[],
  options: { onProgress?: (done: number, total: number) => void; forceZip64?: boolean } = {}
): Promise<Blob> {
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  let offset = 0;
  let centralSize = 0;

  for (let i = 0; i < files.length; i++) {
    const { name, data } = files[i];
    const nameBytes = new TextEncoder().encode(name);
    const crc = await crc32(data);
    const shared: Array<[2 | 4 | 8, number]> = [
      [2, UTF8_NAMES],
      [2, 0],
      [2, time],
      [2, date],
      [4, crc],
      [4, data.size],
      [4, data.size],
      [2, nameBytes.length],
    ];
    parts.push(pack([4, LOCAL], [2, 20], ...shared, [2, 0]), nameBytes, data);

    const far = options.forceZip64 || offset >= MAX32;
    const extra = far ? pack([2, 1], [2, 8], [8, offset]) : new Uint8Array(0);
    const version = far ? 45 : 20;
    central.push(
      pack(
        [4, CENTRAL],
        [2, version],
        [2, version],
        ...shared,
        [2, extra.length],
        [2, 0],
        [2, 0],
        [2, 0],
        [4, 0],
        [4, far ? MAX32 : offset]
      ),
      nameBytes,
      extra
    );
    centralSize += 46 + nameBytes.length + extra.length;
    offset += 30 + nameBytes.length + data.size;
    options.onProgress?.(i + 1, files.length);
  }

  const count = files.length;
  const large = options.forceZip64 || offset + centralSize >= MAX32 || count >= MAX16;
  const end: BlobPart[] = [];
  if (large) {
    end.push(
      pack([4, END64], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, centralSize], [8, offset]),
      pack([4, LOCATOR64], [4, 0], [8, offset + centralSize], [4, 1])
    );
  }
  end.push(
    pack(
      [4, END],
      [2, 0],
      [2, 0],
      [2, large ? MAX16 : count],
      [2, large ? MAX16 : count],
      [4, large ? MAX32 : centralSize],
      [4, large ? MAX32 : offset],
      [2, 0]
    )
  );
  return new Blob([...parts, ...central, ...end], { type: 'application/zip' });
}

const viewOf = async (blob: Blob) => new DataView(await blob.arrayBuffer());

/** Lists a ZIP's files. Each one is only read, and checked for damage, when its function is called. */
export async function readZip(zip: Blob): Promise<Map<string, () => Promise<Blob>>> {
  const incomplete = () => new Error('This file is incomplete or is not a backup.');
  const tailStart = Math.max(0, zip.size - (22 + MAX16 + 20));
  const tail = await viewOf(zip.slice(tailStart));
  let endAt = tail.byteLength - 22;
  while (endAt >= 0 && tail.getUint32(endAt, true) !== END) endAt--;
  if (endAt < 0) throw incomplete();

  let count = tail.getUint16(endAt + 10, true);
  let centralSize = tail.getUint32(endAt + 12, true);
  let centralStart = tail.getUint32(endAt + 16, true);
  if (endAt >= 20 && tail.getUint32(endAt - 20, true) === LOCATOR64) {
    const at = Number(tail.getBigUint64(endAt - 12, true));
    const end64 = await viewOf(zip.slice(at, at + 56));
    if (end64.byteLength < 56 || end64.getUint32(0, true) !== END64) throw incomplete();
    count = Number(end64.getBigUint64(32, true));
    centralSize = Number(end64.getBigUint64(40, true));
    centralStart = Number(end64.getBigUint64(48, true));
  }
  if (centralStart + centralSize > zip.size) throw incomplete();

  const central = await viewOf(zip.slice(centralStart, centralStart + centralSize));
  const entries = new Map<string, () => Promise<Blob>>();
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > central.byteLength || central.getUint32(at, true) !== CENTRAL) throw incomplete();
    const method = central.getUint16(at + 10, true);
    const crc = central.getUint32(at + 16, true);
    const size = central.getUint32(at + 20, true);
    const fullSize = central.getUint32(at + 24, true);
    const nameLength = central.getUint16(at + 28, true);
    const extraLength = central.getUint16(at + 30, true);
    const commentLength = central.getUint16(at + 32, true);
    let offset = central.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(central.buffer, at + 46, nameLength));

    if (offset === MAX32) {
      let x = at + 46 + nameLength;
      const extraEnd = x + extraLength;
      while (x + 4 <= extraEnd) {
        if (central.getUint16(x, true) === 1) {
          // Sizes come first when they are also too big for the normal fields
          const skip = (fullSize === MAX32 ? 8 : 0) + (size === MAX32 ? 8 : 0);
          offset = Number(central.getBigUint64(x + 4 + skip, true));
          break;
        }
        x += 4 + central.getUint16(x + 2, true);
      }
    }

    entries.set(name, async () => {
      const header = await viewOf(zip.slice(offset, offset + 30));
      if (header.byteLength < 30 || header.getUint32(0, true) !== LOCAL) throw incomplete();
      const start = offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
      let data = zip.slice(start, start + size);
      // Other programs compress when they re-save a ZIP
      if (method === 8) {
        data = await new Response(
          data.stream().pipeThrough(new DecompressionStream('deflate-raw'))
        ).blob();
      }
      if ((await crc32(data)) !== crc) throw new Error(`"${name}" in this backup is damaged.`);
      return data;
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}
