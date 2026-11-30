import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { env } from '@/config/env.config';
import { trackApiRequest } from '@/store/api-activity.store';
import { getActiveOrgId, isNotMemberError, setActiveOrgId } from '@/utils/active-org';
import { ELEVATION_HEADER, getElevationToken } from '@/utils/super-admin-elevation';
import { translateServerText } from '@/i18n/languages';

export function resolveBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const saved = localStorage.getItem('apiUrl');
    if (saved) return saved.replace(/\/+$/, '');

    const configured = env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
    try {
      const parsed = new URL(configured);
      if (
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1' &&
        !window.location.hostname.endsWith('.ngrok-free.app')
      ) {
        parsed.hostname = window.location.hostname;
        return parsed.toString().replace(/\/+$/, '');
      }
    } catch {
      // Ignore URL parse error
    }
    return configured;
  }
  return env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
}

const baseURL = resolveBaseUrl();

const axiosInstance = axios.create({
  baseURL,
  headers: {
    'Content-Type': 'application/json',
    'ngrok-skip-browser-warning': 'true',
  },
});

// Request Interceptor
axiosInstance.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    if (typeof window !== 'undefined') {
      config.baseURL = resolveBaseUrl();
      const token = localStorage.getItem('accessToken');
      if (token && config.headers) {
        config.headers['Authorization'] = `Bearer ${token}`;
      }

      const orgId = getActiveOrgId();
      const requestPath = config.url || '';
      const onAdminConsole =
        typeof window !== 'undefined' &&
        window.location.pathname.startsWith('/admin');
      // admin/escalations is the org's own Escalation Monitor, not the platform console: it
      // keeps the org header, or it read the login org instead of the one in the switcher.
      const isTenantAdminApi = /(^|\/)admin\/escalations(\/|\?|$)/.test(requestPath);
      const isAdminApi =
        (requestPath.includes('/admin/') || requestPath.startsWith('admin/')) &&
        !isTenantAdminApi;
      // View tenant verifies the selected org before leaving the admin console.
      // Keep that explicit profile context; ordinary platform checks stay unscoped.
      const profileOrgId = requestPath === '/auth/me'
        ? config.headers?.get('x-organization-id')
        : undefined;
      const requestOrgId = profileOrgId || orgId;
      const skipOrgHeader =
        isAdminApi || (onAdminConsole && requestPath.includes('/auth/me') && !profileOrgId);

      if (requestOrgId && config.headers && !skipOrgHeader) {
        config.headers['x-organization-id'] = requestOrgId;
      } else if (config.headers && skipOrgHeader) {
        delete config.headers['x-organization-id'];
      }

      // Super Admin gate: this tab's unlocked session (checked by the server on every request).
      const elevationToken = getElevationToken();
      if (config.headers) {
        // An explicit header on the request (logout's exit call) wins.
        if (elevationToken && !config.headers[ELEVATION_HEADER]) config.headers[ELEVATION_HEADER] = elevationToken;
      }

      if (config.headers) {
        config.headers['X-Client'] = window.location.pathname.startsWith('/f/')
          ? 'action_card'
          : 'web';
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

/** Fired on window when the server says the user is not a member of this tab's org. */
export const ACTIVE_ORG_REJECTED_EVENT = 'active-org-rejected';

function readHeader(config: any, name: string): string | null {
  const headers = config?.headers;
  if (!headers) return null;
  const value =
    typeof headers.get === 'function' ? headers.get(name) : headers[name];
  return typeof value === 'string' && value ? value : null;
}

let isRefreshing = false;
let failedQueue: Array<{
  resolve: (value?: unknown) => void;
  reject: (reason?: any) => void;
}> = [];

const REFRESH_LOCK_KEY = 'auth_refresh_lock';
const REFRESH_LOCK_TTL_MS = 12_000;
const REFRESH_WAIT_MS = 10_000;

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

function clearAuthAndRedirect() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
  localStorage.removeItem(REFRESH_LOCK_KEY);
  window.location.href = '/login';
}

function tryAcquireRefreshLock(): boolean {
  if (typeof window === 'undefined') return true;
  const now = Date.now();
  const existing = localStorage.getItem(REFRESH_LOCK_KEY);
  if (existing) {
    const lockedAt = Number(existing);
    if (Number.isFinite(lockedAt) && now - lockedAt < REFRESH_LOCK_TTL_MS) {
      return false;
    }
  }
  localStorage.setItem(REFRESH_LOCK_KEY, String(now));
  return true;
}

function releaseRefreshLock() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(REFRESH_LOCK_KEY);
}

/** Wait for another tab to finish refreshing and write new tokens. */
function waitForCrossTabRefresh(
  previousRefreshToken: string | null
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('No window'));
      return;
    }

    let settled = false;

    const cleanup = () => {
      window.clearTimeout(timeout);
      window.removeEventListener('storage', onStorage);
    };

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    const timeout = window.setTimeout(() => {
      finish(() => reject(new Error('Cross-tab refresh timed out')));
    }, REFRESH_WAIT_MS);

    const onStorage = (event: StorageEvent) => {
      if (event.key === 'accessToken' && event.newValue) {
        finish(() => resolve(event.newValue as string));
        return;
      }
      if (
        event.key === 'refreshToken' &&
        event.newValue &&
        event.newValue !== previousRefreshToken
      ) {
        const access = localStorage.getItem('accessToken');
        if (access) {
          finish(() => resolve(access));
        }
      }
    };

    window.addEventListener('storage', onStorage);

    // Another tab may have already finished before we subscribed.
    const currentRefresh = localStorage.getItem('refreshToken');
    const currentAccess = localStorage.getItem('accessToken');
    if (
      currentAccess &&
      currentRefresh &&
      currentRefresh !== previousRefreshToken
    ) {
      finish(() => resolve(currentAccess));
    }
  });
}

async function performTokenRefresh(refreshToken: string): Promise<string> {
  const latestRefresh =
    typeof window !== 'undefined'
      ? localStorage.getItem('refreshToken') || refreshToken
      : refreshToken;

  const currentBase = resolveBaseUrl();
  const { data } = await axios.post(
    `${currentBase}/auth/refresh`,
    {
      refreshToken: latestRefresh,
    },
    {
      headers: {
        'Content-Type': 'application/json',
        'ngrok-skip-browser-warning': 'true',
      },
    }
  );

  if (typeof window !== 'undefined') {
    localStorage.setItem('accessToken', data.accessToken);
    localStorage.setItem('refreshToken', data.refreshToken);
  }

  return data.accessToken as string;
}

/** A new access token now, sharing the refresh lock with the axios interceptor and other tabs. */
async function refreshAccessToken(): Promise<string> {
  const refreshToken = typeof window !== 'undefined' ? localStorage.getItem('refreshToken') : null;
  if (!refreshToken) {
    clearAuthAndRedirect();
    throw new Error('Could not refresh session');
  }
  try {
    if (tryAcquireRefreshLock()) {
      try {
        return await performTokenRefresh(refreshToken);
      } finally {
        releaseRefreshLock();
      }
    }
    try {
      return await waitForCrossTabRefresh(refreshToken);
    } catch {
      if (!tryAcquireRefreshLock()) throw new Error('Could not refresh session');
      try {
        return await performTokenRefresh(refreshToken);
      } finally {
        releaseRefreshLock();
      }
    }
  } catch (err: any) {
    const status = err?.response?.status;
    if (status === 401 || status === 403) clearAuthAndRedirect();
    throw err;
  }
}

/**
 * fetch() for streamed (SSE) calls that axios can't make. Adds the session and org headers, and on
 * a 401 (access token expired while the user waited) refreshes the session once and retries, the
 * same way every axios call does.
 */
export async function authedFetch(
  path: string,
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {},
): Promise<Response> {
  const build = (token: string | null) => {
    const h: Record<string, string> = {
      'ngrok-skip-browser-warning': 'true',
      'X-Client': 'web',
      ...(init.headers ?? {}),
    };
    if (token) h.Authorization = `Bearer ${token}`;
    const orgId = getActiveOrgId();
    if (orgId) h['x-organization-id'] = orgId;
    return h;
  };
  const read = () => (typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null);
  const url = `${resolveBaseUrl()}${path}`;
  const sent = read();
  const res = await fetch(url, { ...init, headers: build(sent) });
  if (res.status !== 401 || typeof window === 'undefined') return res;
  let fresh = read();
  if (!fresh || fresh === sent) {
    try {
      fresh = await refreshAccessToken();
    } catch {
      return res;
    }
  }
  return fetch(url, { ...init, headers: build(fresh) });
}

/**
 * Text for an error the server never wrote a message for: no internet, a
 * timeout, or the proxy answering while the backend is down. Every other
 * reason comes from the server, which turns its own defaults into plain text.
 */
function noServerMessage(status: number | undefined, code?: string): string {
  return translateServerText(noServerMessageEnglish(status, code));
}

function noServerMessageEnglish(status: number | undefined, code?: string): string {
  if (!status) {
    if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') {
      return 'The server took too long to answer. Please try again.';
    }
    return "Can't reach the server. Check your internet connection and try again.";
  }
  if (status === 413) return 'This file is too large to upload.';
  if (status === 502 || status === 503 || status === 504) {
    return 'The server is busy or restarting. Please try again in a minute.';
  }
  return 'Something went wrong. Please try again.';
}

/** The server's reason, or a plain sentence when it never answered with one. */
export function readableApiErrorMessage(err: unknown): string {
  const e = err as {
    code?: string;
    status?: number;
    response?: { status?: number; data?: unknown };
  } | null;
  const data = e?.response?.data;
  if (data && typeof data === 'object' && 'message' in data) {
    const raw = (data as any).message;
    // The server writes English; show it in the reader's language (public/i18n/<language>.json).
    const parts = (Array.isArray(raw) ? raw.filter(Boolean) : [raw]).map((x) => translateServerText(String(x ?? '').trim()));
    const text = parts.filter(Boolean).join(', ').trim();
    if (text) return text;
  }
  return noServerMessage(e?.response?.status ?? e?.status, e?.code);
}

/** Same error, with a readable message; keeps response/status for callers that branch on them. */
function toReadableError(error: any): Error {
  const readable: any = new Error(readableApiErrorMessage(error));
  readable.response = error?.response;
  readable.status = error?.response?.status;
  readable.code = error?.code;
  readable.config = error?.config;
  readable.isAxiosError = true;
  return readable;
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; name?: string; message?: string };
  return (
    e.code === 'ERR_CANCELED' ||
    e.name === 'CanceledError' ||
    e.name === 'AbortError' ||
    e.message === 'canceled'
  );
}

// Response Interceptor
axiosInstance.interceptors.response.use(
  (response) => {
    // Unpack response.data for drop-in compatibility with the old fetch wrapper
    return response.data;
  },
  async (error: AxiosError) => {
    if (isAbortError(error)) {
      return Promise.reject(error);
    }

    const originalRequest = error.config as any;

    if (error.response?.status === 402) {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('trial-locked'));
      }
      const errorData = error.response?.data;
      const message =
        errorData && typeof errorData === 'object' && 'message' in errorData
          ? readableApiErrorMessage(error)
          : 'Trial ended. Contact Leadhood to continue.';
      const locked: any = new Error(message);
      locked.response = error.response;
      locked.status = 402;
      locked.isAxiosError = true;
      return Promise.reject(locked);
    }

    if (error.response?.status === 401 && !originalRequest._retry) {
      const requestUrl = originalRequest?.url || '';
      const isPublicRoute =
        typeof requestUrl === 'string' &&
        (requestUrl.includes('/public/') ||
          requestUrl.includes('/catalogs/share/') ||
          requestUrl.includes('/auth/magic-login') ||
          requestUrl.includes('/auth/login') ||
          requestUrl.includes('/auth/otp/') ||
          requestUrl.includes('/auth/whatsapp-otp/') ||
          requestUrl.includes('/auth/register') ||
          requestUrl.includes('/auth/me/password'));

      // A wrong password or code is an answer, not an expired session:
      // show the server's reason instead of refreshing or signing out.
      if (isPublicRoute) {
        return Promise.reject(toReadableError(error));
      }

      if (isRefreshing) {
        return new Promise(function (resolve, reject) {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            if (originalRequest.headers?.set) {
              originalRequest.headers.set('Authorization', 'Bearer ' + token);
            } else if (originalRequest.headers) {
              originalRequest.headers['Authorization'] = 'Bearer ' + token;
            }
            return axiosInstance(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      const refreshToken =
        typeof window !== 'undefined'
          ? localStorage.getItem('refreshToken')
          : null;

      if (!refreshToken) {
        isRefreshing = false;
        clearAuthAndRedirect();
        return Promise.reject(error);
      }

      try {
        let accessToken: string;

        if (tryAcquireRefreshLock()) {
          try {
            accessToken = await performTokenRefresh(refreshToken);
          } finally {
            releaseRefreshLock();
          }
        } else {
          try {
            accessToken = await waitForCrossTabRefresh(refreshToken);
          } catch {
            // Wait failed — take over refresh if lock is free/stale.
            if (!tryAcquireRefreshLock()) {
              throw new Error('Could not refresh session');
            }
            try {
              accessToken = await performTokenRefresh(refreshToken);
            } finally {
              releaseRefreshLock();
            }
          }
        }

        if (originalRequest.headers?.set) {
          originalRequest.headers.set('Authorization', `Bearer ${accessToken}`);
        } else if (originalRequest.headers) {
          originalRequest.headers['Authorization'] = `Bearer ${accessToken}`;
        }
        processQueue(null, accessToken);
        return axiosInstance(originalRequest);
      } catch (err: any) {
        processQueue(err, null);
        const refreshStatus = err?.response?.status;
        // ONLY clear credentials if server explicitly denied the refresh token with 401 or 403
        if (refreshStatus === 401 || refreshStatus === 403) {
          clearAuthAndRedirect();
        }
        return Promise.reject(toReadableError(err));
      } finally {
        isRefreshing = false;
      }
    }

    // The tab's org no longer accepts this user (membership removed, or a stale
    // org from another tab). Drop it so the server falls back to the default org,
    // and let the auth store re-resolve the profile.
    if (
      error.response?.status === 403 &&
      typeof window !== 'undefined' &&
      isNotMemberError(error)
    ) {
      const sentOrgId = readHeader(originalRequest, 'x-organization-id');
      if (sentOrgId && sentOrgId === getActiveOrgId()) {
        setActiveOrgId(null);
        window.dispatchEvent(
          new CustomEvent(ACTIVE_ORG_REJECTED_EVENT, { detail: { organizationId: sentOrgId } }),
        );
      }
    }

    return Promise.reject(toReadableError(error));
  }
);

// Wrapper to match the previous ApiClient class interface
class ApiClient {
  private request<T>(send: () => Promise<T>): Promise<T> {
    return typeof window === 'undefined' ? send() : trackApiRequest(send);
  }

  async get<T>(
    path: string,
    params?: Record<string, any>,
    options = {}
  ): Promise<T> {
    return this.request(() => axiosInstance.get(path, {
      params,
      ...options,
    }) as unknown as Promise<T>);
  }

  async post<T>(path: string, body?: any, options = {}): Promise<T> {
    return this.request(() => axiosInstance.post(path, body, options) as unknown as Promise<T>);
  }

  async put<T>(path: string, body?: any, options = {}): Promise<T> {
    return this.request(() => axiosInstance.put(path, body, options) as unknown as Promise<T>);
  }

  async delete<T>(path: string, options = {}): Promise<T> {
    return this.request(() => axiosInstance.delete(path, options) as unknown as Promise<T>);
  }

  async patch<T>(path: string, body?: any, options = {}): Promise<T> {
    return this.request(() => axiosInstance.patch(path, body, options) as unknown as Promise<T>);
  }
}

export const api = new ApiClient();
export default api;
