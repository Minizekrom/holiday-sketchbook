const FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const FILE_FIELDS = 'id,name,parents,trashed,modifiedTime,appProperties';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
/** Google asks for bigger files to be sent with an upload session. */
const ONE_REQUEST_BYTES = 5 * 1024 * 1024;
const TRIES = 5;
const OFFLINE = 'Lost the connection to Google Drive. Try again to carry on.';

/** Lets the app see only files it made, or that the user opens with it. */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export interface DriveFile {
  id: string;
  name: string;
  parents?: string[];
  trashed?: boolean;
  modifiedTime?: string;
  /** Labels only this app can see */
  appProperties?: Record<string, string>;
}

export interface NewFile {
  name: string;
  parents?: string[];
  appProperties?: Record<string, string>;
}

export class DriveError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export interface DriveOptions {
  /** Gives a working token. `rejected` is one Google no longer accepts. */
  getToken: (rejected?: string) => Promise<string>;
  signal?: AbortSignal;
  /** Wait before the first retry; each next one is twice as long */
  retryMs?: number;
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function reasonOf(res: Response): Promise<string> {
  try {
    const { error } = (await res.json()) as {
      error?: { errors?: Array<{ reason?: string }>; status?: string };
    };
    return error?.errors?.[0]?.reason ?? error?.status ?? '';
  } catch {
    return '';
  }
}

function describe(status: number, reason: string): string {
  if (reason === 'storageQuotaExceeded') {
    return 'Your Google Drive is full. Free up some space, then save again to carry on.';
  }
  if (reason === 'accessNotConfigured' || reason === 'SERVICE_DISABLED') {
    return 'Google Drive is not turned on for this site yet.';
  }
  if (status === 403) return `Google Drive refused this (${reason || status}).`;
  if (status === 404) return 'This is no longer in your Google Drive.';
  return `Google Drive had a problem (${status}). Try again later.`;
}

const quoted = (value: string) => `'${value.replace(/[\\']/g, '\\$&')}'`;

/** A search for this app's own files with these labels. */
export function labelled(labels: Record<string, string>): string {
  return Object.entries(labels)
    .map(([key, value]) => `appProperties has { key=${quoted(key)} and value=${quoted(value)} }`)
    .join(' and ');
}

export type Drive = ReturnType<typeof connectDrive>;

export function connectDrive({ getToken, signal, retryMs = 1000 }: DriveOptions) {
  // A little random, so uploads that failed together do not all come back together
  const waitBefore = (attempt: number) => retryMs * 2 ** (attempt - 1) * (0.5 + Math.random());

  /** Sends a request, and again when the token ran out or Google is busy. */
  async function send(url: string, init: RequestInit = {}): Promise<Response> {
    let token = await getToken();
    let renewed = false;
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      let res: Response | undefined;
      try {
        const headers = new Headers(init.headers);
        headers.set('Authorization', `Bearer ${token}`);
        res = await fetch(url, { ...init, headers, signal });
      } catch (err) {
        if (signal?.aborted) throw err;
        if (attempt >= TRIES) {
          throw new DriveError(OFFLINE, 0);
        }
      }
      if (res?.ok) return res;

      if (res?.status === 401 && !renewed) {
        renewed = true;
        token = await getToken(token);
        continue;
      }
      if (res) {
        const reason = res.status === 403 ? await reasonOf(res) : '';
        const busy =
          res.status === 429 || res.status >= 500 || /rateLimitExceeded/i.test(reason);
        if (!busy || attempt >= TRIES) throw new DriveError(describe(res.status, reason), res.status);
      }
      await pause(waitBefore(attempt), signal);
    }
  }

  const sendJson = async <T>(url: string, method: string, body: unknown): Promise<T> =>
    (await (
      await send(url, {
        method,
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify(body),
      })
    ).json()) as T;

  return {
    /** Every file that fits the search, newest first. Leaves out the bin. */
    async find(search: string): Promise<DriveFile[]> {
      const files: DriveFile[] = [];
      let pageToken: string | undefined;
      do {
        const params = new URLSearchParams({
          q: `${search} and trashed = false`,
          orderBy: 'modifiedTime desc',
          pageSize: '1000',
          fields: `nextPageToken,files(${FILE_FIELDS})`,
        });
        if (pageToken) params.set('pageToken', pageToken);
        const page = (await (await send(`${FILES_URL}?${params}`)).json()) as {
          files?: DriveFile[];
          nextPageToken?: string;
        };
        files.push(...(page.files ?? []));
        pageToken = page.nextPageToken;
      } while (pageToken);
      return files;
    },

    /** Undefined when it was deleted for good, or belongs to another account. May be in the bin. */
    async get(id: string): Promise<DriveFile | undefined> {
      try {
        const res = await send(`${FILES_URL}/${encodeURIComponent(id)}?fields=${FILE_FIELDS}`);
        return (await res.json()) as DriveFile;
      } catch (err) {
        if (err instanceof DriveError && err.status === 404) return undefined;
        throw err;
      }
    },

    async download(id: string): Promise<Blob> {
      return (await send(`${FILES_URL}/${encodeURIComponent(id)}?alt=media`)).blob();
    },

    createFolder(details: NewFile): Promise<DriveFile> {
      return sendJson(`${FILES_URL}?fields=${FILE_FIELDS}`, 'POST', {
        ...details,
        mimeType: FOLDER_TYPE,
      });
    },

    rename(id: string, name: string): Promise<DriveFile> {
      return sendJson(`${FILES_URL}/${encodeURIComponent(id)}?fields=${FILE_FIELDS}`, 'PATCH', {
        name,
      });
    },

    /** Makes a file, or replaces the contents of the one with this id. */
    async upload(details: NewFile, data: Blob, replaceId?: string): Promise<DriveFile> {
      const type = data.type || 'application/octet-stream';
      const method = replaceId ? 'PATCH' : 'POST';
      const url = replaceId ? `${UPLOAD_URL}/${encodeURIComponent(replaceId)}` : UPLOAD_URL;
      const metadata = JSON.stringify({ ...details, mimeType: type });

      if (data.size <= ONE_REQUEST_BYTES) {
        const boundary = `wandersketch-${crypto.randomUUID()}`;
        const res = await send(`${url}?uploadType=multipart&fields=${FILE_FIELDS}`, {
          method,
          headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
          body: new Blob([
            `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
            `--${boundary}\r\nContent-Type: ${type}\r\n\r\n`,
            data,
            `\r\n--${boundary}--`,
          ]),
        });
        return (await res.json()) as DriveFile;
      }

      // A broken upload cannot simply be sent again to the same session, so each try gets a new one
      for (let attempt = 1; ; attempt++) {
        const session = await send(`${url}?uploadType=resumable&fields=${FILE_FIELDS}`, {
          method,
          headers: {
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Type': type,
            'X-Upload-Content-Length': String(data.size),
          },
          body: metadata,
        });
        const target = session.headers.get('Location');
        if (!target) throw new DriveError('Google Drive did not accept the upload. Try again.', 0);
        try {
          const res = await fetch(target, { method: 'PUT', body: data, signal });
          if (res.ok) return (await res.json()) as DriveFile;
          const reason = res.status === 403 ? await reasonOf(res) : '';
          if (attempt >= TRIES || reason === 'storageQuotaExceeded') {
            throw new DriveError(describe(res.status, reason), res.status);
          }
        } catch (err) {
          if (signal?.aborted || err instanceof DriveError) throw err;
          if (attempt >= TRIES) throw new DriveError(OFFLINE, 0);
        }
        await pause(waitBefore(attempt), signal);
      }
    },
  };
}
