/**
 * Runs createThumbnail in a worker. On the page itself Chrome can delay each JPEG by up to a
 * second (seen with the window in the background), which adds up to minutes for a big album.
 */
let worker: Worker | null = null;
let nextJob = 0;
const waiting = new Map<number, { resolve: (thumb: Blob) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./thumbnail.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ job: number; thumb?: Blob }>) => {
    const request = waiting.get(e.data.job);
    waiting.delete(e.data.job);
    if (e.data.thumb) request?.resolve(e.data.thumb);
    else request?.reject(new Error('This photo could not be read.'));
  };
  worker.onerror = () => {
    for (const { reject } of waiting.values()) reject(new Error('Photo previews stopped working.'));
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

export function requestThumbnail(photo: Blob): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const job = nextJob++;
    waiting.set(job, { resolve, reject });
    getWorker().postMessage({ job, photo });
  });
}
