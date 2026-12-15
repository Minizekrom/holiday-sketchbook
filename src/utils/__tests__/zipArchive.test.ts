import { describe, expect, it } from 'vitest';
import { buildZip, readZip } from '../zipArchive';

const files = () => [
  { name: 'backup.json', data: new Blob(['{"a":1}']) },
  { name: 'photos/0001-Città.jpg', data: new Blob([new Uint8Array([1, 2, 3, 255])]) },
  { name: 'photos/0002-empty.jpg', data: new Blob([]) },
];
const bytes = async (b: Blob) => [...new Uint8Array(await b.arrayBuffer())];

describe.each([false, true])('zip archive (large-file layout: %s)', (forceZip64) => {
  it('gives back exactly what was put in', async () => {
    const entries = await readZip(await buildZip(files(), { forceZip64 }));
    expect([...entries.keys()]).toEqual(files().map((f) => f.name));
    expect(await (await entries.get('backup.json')!()).text()).toBe('{"a":1}');
    expect(await bytes(await entries.get('photos/0001-Città.jpg')!())).toEqual([1, 2, 3, 255]);
  });

  it('notices a damaged file', async () => {
    const zip = new Uint8Array(await (await buildZip(files(), { forceZip64 })).arrayBuffer());
    const at = zip.findIndex((_, i) => zip[i] === 1 && zip[i + 1] === 2 && zip[i + 2] === 3 && zip[i + 3] === 255);
    zip[at] = 9;
    const entries = await readZip(new Blob([zip]));
    await expect(entries.get('photos/0001-Città.jpg')!()).rejects.toThrow(/damaged/);
  });

  it('rejects an incomplete download', async () => {
    const zip = await buildZip(files(), { forceZip64 });
    await expect(readZip(zip.slice(0, zip.size - 40))).rejects.toThrow(/incomplete/);
  });
});
