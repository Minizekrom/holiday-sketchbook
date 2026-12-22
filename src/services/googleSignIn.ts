const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

interface TokenResponse {
  access_token?: string;
  /** Seconds */
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: TokenResponse) => void;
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

export interface GoogleToken {
  value: string;
  /** Epoch ms */
  expiresAt: number;
}

let gisLoading: Promise<void> | undefined;

function loadGisScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();

  gisLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      gisLoading = undefined;
      reject(new Error('Could not reach Google to sign in. Check your connection and try again.'));
    };
    document.head.appendChild(script);
  });
  return gisLoading;
}

function describePopupError(err: { type?: string; message?: string }): string {
  if (err.type === 'popup_failed_to_open') {
    return 'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.';
  }
  if (err.type === 'popup_closed') return 'The Google sign-in window was closed before it finished.';
  return err.message || err.type || 'Google sign-in did not work. Try again.';
}

/**
 * Opens Google's sign-in window. Call it from a click, or the browser blocks the window.
 * `chooseAccount` asks which account to use, even when Google already knows.
 */
export async function requestGoogleToken(
  clientId: string,
  scope: string,
  chooseAccount = false
): Promise<GoogleToken> {
  await loadGisScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) throw new Error('Google sign-in did not start. Refresh the page and try again.');

  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope,
      callback: (res) => {
        if (res.error) {
          reject(new Error(res.error_description || res.error));
        } else if (!res.access_token) {
          reject(new Error('No access token returned by Google.'));
        } else if (res.scope !== undefined && !res.scope.split(' ').includes(scope)) {
          reject(new Error('Google signed you in, but the permission this needs was not ticked. Try again.'));
        } else {
          const seconds = Number(res.expires_in) || 3600;
          resolve({ value: res.access_token, expiresAt: Date.now() + seconds * 1000 });
        }
      },
      error_callback: (err) => reject(new Error(describePopupError(err))),
    });
    client.requestAccessToken({ prompt: chooseAccount ? 'select_account' : '' });
  });
}
