import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

const API_URL_KEY = 'pm_api_base_url';
const TOKEN_KEY = 'pm_session_token';
const PROD_RENDER_URL = 'https://pookie-match-2-0.onrender.com';

const RAW_ENV_URL = (process.env.EXPO_PUBLIC_API_URL || '').trim().replace(/\/+$/, '');

function computeDefaultApiUrl(): string {
  if (!__DEV__) {
    if (
      RAW_ENV_URL &&
      /^https:\/\//i.test(RAW_ENV_URL) &&
      !/^https:\/\/(localhost|127\.0\.0\.1)/i.test(RAW_ENV_URL)
    ) {
      return RAW_ENV_URL;
    }
    return PROD_RENDER_URL;
  }
  if (RAW_ENV_URL && /^https?:\/\//i.test(RAW_ENV_URL)) {
    return RAW_ENV_URL;
  }
  return 'http://127.0.0.1:3000';
}

export let API_BASE_URL = computeDefaultApiUrl();

export async function initApiBaseUrl(): Promise<string> {
  API_BASE_URL = computeDefaultApiUrl();
  try {
    await AsyncStorage.removeItem(API_URL_KEY);
  } catch {
    // ignore storage cleanup
  }
  return API_BASE_URL;
}

export async function getToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function setToken(token: string | null): Promise<void> {
  if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const abortPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        // ignore
      }
      reject(new Error('REQUEST_TIMEOUT'));
    }, timeoutMs);
  });

  return Promise.race([
    fetch(url, { ...init, signal: controller.signal }).finally(() => {
      if (timer) clearTimeout(timer);
    }),
    abortPromise,
  ]);
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isUnauthAuthEndpoint =
    path.startsWith('/api/auth/') && path !== '/api/auth/me' && path !== '/api/auth/refresh';
  const token = isUnauthAuthEndpoint ? null : await getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetchWithTimeout(`${API_BASE_URL}${path}`, { ...options, headers }, 16000);
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (/REQUEST_TIMEOUT|abort|timeout/i.test(msg)) {
      throw new Error('Request timed out. The server may be waking up — please try again.');
    }
    if (/network request failed|failed to fetch/i.test(msg)) {
      throw new Error(
        'Unable to connect to PookieMatch. Please check your internet connection and try again.'
      );
    }
    throw err;
  }

  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    if (isUnauthAuthEndpoint) {
      throw new Error(data?.error || 'Authentication verification failed (401).');
    }
    await setToken(null);
    throw new Error('Your session expired. Please sign in again.');
  }
  if (!response.ok) {
    if (
      response.status === 404 &&
      (path.startsWith('/api/auth/otp') ||
        path.startsWith('/api/auth/providers') ||
        path.startsWith('/api/age-verification') ||
        path.startsWith('/api/map/memories'))
    ) {
      throw new Error(
        `Endpoint ${path} returned 404. Deploy the latest server.ts update to Render (${API_BASE_URL}) to enable this feature.`
      );
    }
    if (response.status === 502 || response.status === 503) {
      throw new Error(
        data?.error ||
          'PookieMatch server is waking up or temporarily unavailable. Please try again shortly.'
      );
    }
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data as T;
}

export async function getWebSocketUrl(): Promise<string> {
  const token = await getToken();
  const wsBase = API_BASE_URL.replace(/^http(s?):\/\//i, (_: string, s: string) =>
    s ? 'wss://' : 'ws://'
  );
  return `${wsBase}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`;
}
