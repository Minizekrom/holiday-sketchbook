import { createThumbnail } from './thumbnails';

self.onmessage = async (e: MessageEvent<{ job: number; photo: Blob }>) => {
  const { job, photo } = e.data;
  try {
    self.postMessage({ job, thumb: await createThumbnail(photo) });
  } catch {
    self.postMessage({ job });
  }
};
