import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

const API_URL_KEY = 'pm_api_base_url';
const DEFAULT_API_URL = (process.env.EXPO_PUBLIC_API_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');

export let API_BASE_URL = DEFAULT_API_URL;

export async function initApiBaseUrl(): Promise<string> {
  const hasEnvUrl = Boolean(process.env.EXPO_PUBLIC_API_URL && process.env.EXPO_PUBLIC_API_URL.trim());

  if (!__DEV__ && hasEnvUrl) {
    API_BASE_URL = DEFAULT_API_URL;
    try {
      await AsyncStorage.removeItem(API_URL_KEY);
    } catch {
      // ignore storage errors
    }
    return API_BASE_URL;
  }

  try {
    const saved = await AsyncStorage.getItem(API_URL_KEY);
    if (saved && /^https?:\/\//i.test(saved.trim())) {
      const clean = saved.trim().replace(/\/+$/, '');
      const isLocalOrLan = /^https?:\/\/(127\.0\.0\.1|localhost|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/i.test(clean);
      if (isLocalOrLan && hasEnvUrl) {
        await AsyncStorage.removeItem(API_URL_KEY);
        API_BASE_URL = DEFAULT_API_URL;
        return API_BASE_URL;
      }
      API_BASE_URL = clean;
      return API_BASE_URL;
    }
  } catch {
    // ignore storage errors
  }

  API_BASE_URL = DEFAULT_API_URL;
  return API_BASE_URL;
}

export async function setApiBaseUrl(url: string): Promise<string> {
  const clean = url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(clean)) {
    throw new Error('Server URL must start with http:// or https://');
  }
  API_BASE_URL = clean;
  try {
    await AsyncStorage.setItem(API_URL_KEY, clean);
  } catch {
    // ignore storage errors
  }
  return API_BASE_URL;
}

export async function getToken() {
  return SecureStore.getItemAsync('pm_session_token');
}

export async function setToken(token: string | null) {
  if (token) await SecureStore.setItemAsync('pm_session_token', token);
  else await SecureStore.deleteItemAsync('pm_session_token');
}

export async function api<T>(path: string, options: RequestInit = {}) {
  const token = await getToken();
  const headers: any = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (/network request failed|failed to fetch/i.test(msg)) {
      throw new Error(
        `Cannot reach ${API_BASE_URL}. Start the PC server and use ADB Reverse (127.0.0.1:3000) or same Wi-Fi IP.`
      );
    }
    throw err;
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    await setToken(null);
    throw new Error('Your session expired. Please sign in again.');
  }
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data as T;
}

export async function getWebSocketUrl() {
  const token = await getToken();
  const wsBase = API_BASE_URL.replace(/^http(s?):\/\//i, (_: string, s: string) =>
    s ? 'wss://' : 'ws://'
  );
  return `${wsBase}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`;
}

