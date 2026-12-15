import type { SketchPhoto } from '../types/sketchbook';
import { PHOTO_RELAY_URL } from '../config';
import { parseSingleImage } from './photoParser';

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const PICKER_SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
const PICKER_API_BASE = 'https://photospicker.googleapis.com/v1';

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: { access_token?: string; error?: string; error_description?: string }) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => GoogleTokenClient;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleOAuth2;
      };
    };
  }
}

interface PickerSessionResponse {
  id: string;
  pickerUri: string;
  mediaItemsSet?: boolean;
  pollingConfig?: {
    pollInterval?: string;
    timeoutIn?: string;
  };
}

interface PickerMediaItem {
  id: string;
  createTime?: string;
  type?: string;
  mediaFile?: {
    baseUrl?: string;
    mimeType?: string;
    filename?: string;
  };
}

function loadGisScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Identity Services.')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Identity Services script.'));
    document.head.appendChild(script);
  });
}

async function requestAccessToken(clientId: string): Promise<string> {
  await loadGisScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services did not initialize.');
  }

  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope: PICKER_SCOPE,
      callback: (res) => {
        if (res.error) {
          reject(new Error(res.error_description || res.error));
        } else if (res.access_token) {
          resolve(res.access_token);
        } else {
          reject(new Error('No access token returned by Google.'));
        }
      },
      error_callback: (err) => {
        reject(new Error(err.message || err.type || 'Google sign-in popup was closed or blocked.'));
      },
    });
    client.requestAccessToken({ prompt: '' });
  });
}

/** Reads Google's duration format, e.g. "3.5s". */
export function parseDurationMs(value: string | undefined, fallbackMs: number): number {
  const seconds = /^(\d+(?:\.\d+)?)s$/.exec(value ?? '')?.[1];
  return seconds === undefined ? fallbackMs : Number(seconds) * 1000;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Cancelled', 'AbortError'));
      },
      { once: true }
    );
  });
}

export interface PickerImportCallbacks {
  onStatus?: (message: string) => void;
  /** Gives the picker link, so it can be shown in case the browser blocks the new tab. */
  onPickerReady?: (pickerUrl: string) => void;
  onProgress?: (downloaded: number, total: number) => void;
  signal?: AbortSignal;
}

/**
 * Runs the official Google Photos Picker API flow:
 * 1. Authenticates via Google Identity Services OAuth popup
 * 2. Creates a Picker session and opens Google Photos in a new tab
 * 3. Polls until user finishes picking photos
 * 4. Downloads selected images through the photo relay for local IndexedDB storage
 *    (Google blocks direct downloads from web pages, and removes GPS from picked photos)
 */
export async function importFromGooglePhotosPicker(
  clientId: string,
  callbacks?: PickerImportCallbacks
): Promise<{ photos: SketchPhoto[]; blobs: Record<string, Blob>; failedCount: number }> {
  if (!clientId.trim()) {
    throw new Error('Please configure your Google Cloud OAuth Client ID first.');
  }

  callbacks?.onStatus?.('Opening Google sign-in...');
  const accessToken = await requestAccessToken(clientId);

  callbacks?.onStatus?.('Creating Google Photos Picker session...');
  const sessionRes = await fetch(`${PICKER_API_BASE}/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
    signal: callbacks?.signal,
  });

  if (!sessionRes.ok) {
    const errText = await sessionRes.text();
    throw new Error(`Could not start Google Photos Picker session (${sessionRes.status}): ${errText}`);
  }

  const session = (await sessionRes.json()) as PickerSessionResponse;
  const pickerUrl = `${session.pickerUri}/autoclose`;
  callbacks?.onPickerReady?.(pickerUrl);
  window.open(pickerUrl, '_blank', 'noopener,noreferrer');

  callbacks?.onStatus?.('Select your holiday photos in the Google Photos tab, then click Done...');

  let ready = Boolean(session.mediaItemsSet);
  const pollMs = parseDurationMs(session.pollingConfig?.pollInterval, 2500);
  const deadline = Date.now() + parseDurationMs(session.pollingConfig?.timeoutIn, 30 * 60_000);
  while (!ready && Date.now() < deadline) {
    await delay(pollMs, callbacks?.signal);
    const pollRes = await fetch(`${PICKER_API_BASE}/sessions/${encodeURIComponent(session.id)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: callbacks?.signal,
    });
    if (!pollRes.ok) {
      throw new Error(`Error checking Google Photos Picker session (${pollRes.status}).`);
    }
    const polled = (await pollRes.json()) as PickerSessionResponse;
    ready = Boolean(polled.mediaItemsSet);
  }

  if (!ready) {
    throw new Error('Timed out waiting for Google Photos selection.');
  }

  // Fetch all picked media items (paginated)
  callbacks?.onStatus?.('Fetching selected photo list...');
  const items: PickerMediaItem[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      sessionId: session.id,
      pageSize: '100',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const listRes = await fetch(`${PICKER_API_BASE}/mediaItems?${params.toString()}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: callbacks?.signal,
    });
    if (!listRes.ok) {
      throw new Error(`Could not list picked photos (${listRes.status}).`);
    }
    const listJson = (await listRes.json()) as {
      mediaItems?: PickerMediaItem[];
      nextPageToken?: string;
    };
    if (Array.isArray(listJson.mediaItems)) {
      items.push(...listJson.mediaItems);
    }
    pageToken = listJson.nextPageToken;
  } while (pageToken);

  const photoItems = items.filter((item) => item.type !== 'VIDEO' && item.mediaFile?.baseUrl);
  const photos: SketchPhoto[] = [];
  const blobs: Record<string, Blob> = {};
  let failedCount = 0;

  callbacks?.onStatus?.(`Downloading ${photoItems.length} photos into your local sketchbook...`);

  for (let i = 0; i < photoItems.length; i++) {
    if (callbacks?.signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    const item = photoItems[i];
    const baseUrl = item.mediaFile!.baseUrl!;
    const fileName = item.mediaFile?.filename || `google-photo-${i + 1}.jpg`;

    const imgRes = await fetch(PHOTO_RELAY_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url: `${baseUrl}=w1600-h1600` }),
      signal: callbacks?.signal,
    });
    if (!imgRes.ok) {
      failedCount++;
      continue;
    }

    const blob = await imgRes.blob();
    const { photo } = await parseSingleImage(fileName, blob, undefined, undefined, 'google-picker', {
      takenAt: item.createTime,
    });
    photos.push(photo);
    blobs[photo.id] = blob;
    callbacks?.onProgress?.(i + 1, photoItems.length);
  }

  // Clean up picker session politely
  fetch(`${PICKER_API_BASE}/sessions/${encodeURIComponent(session.id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => {});

  return { photos, blobs, failedCount };
}
