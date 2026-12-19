const TOKEN_KEY = 'pm_session_token';

const RAW_ENV_BASE = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const PROD_RENDER_FALLBACK = 'https://pookie-match-2-0.onrender.com';

export function getApiBaseUrl(): string {
  if (RAW_ENV_BASE) {
    if (typeof window !== 'undefined' && import.meta.env.PROD && /^http:\/\/(localhost|127\.0\.0\.1)/i.test(RAW_ENV_BASE)) {
      return PROD_RENDER_FALLBACK;
    }
    return RAW_ENV_BASE;
  }
  // If running inside Capacitor native shell without same-origin server, route to Render HTTPS backend
  if (
    typeof window !== 'undefined' &&
    (window.location.protocol === 'capacitor:' ||
      window.location.protocol === 'ionic:' ||
      (window.location.hostname === 'localhost' && window.location.port === '' && import.meta.env.PROD))
  ) {
    return PROD_RENDER_FALLBACK;
  }
  return '';
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl();
  return base ? `${base}${path}` : path;
}

export function getStoredToken(): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(TOKEN_KEY) : null;
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let res: Response;
  try {
    res = await fetch(resolveApiUrl(path), { ...options, headers, signal: controller.signal });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/abort|timeout/i.test(msg)) {
      throw new Error('Request timed out while contacting PookieMatch server. Please try again.');
    }
    throw new Error('Unable to reach the PookieMatch server. Check your internet connection and try again.');
  } finally {
    clearTimeout(timer);
  }

  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    setStoredToken(null);
  }
  if (!res.ok) {
    if (res.status === 502 || res.status === 503) {
      throw new Error((data as { error?: string }).error || 'Server is temporarily unavailable or waking up. Please try again shortly.');
    }
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function getWebSocketUrl(): string {
  const token = getStoredToken();
  const qs = token ? `?token=${encodeURIComponent(token)}` : '';
  const base = getApiBaseUrl();
  if (base) {
    const wsBase = base.replace(/^http(s?):\/\//i, (_: string, s: string) => (s ? 'wss://' : 'ws://'));
    return `${wsBase}/ws${qs}`;
  }
  const proto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3000';
  return `${proto}//${host}/ws${qs}`;
}
