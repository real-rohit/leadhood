'use client';

import { useEffect, useRef, useState } from 'react';
import { env } from '@/config/env.config';
import { buildActionCardMediaUrl } from '@/utils/action-card-media';
import { getActiveOrgId } from '@/utils/active-org';
import { ELEVATION_HEADER, getElevationToken } from '@/utils/super-admin-elevation';

export type ActionCardMediaContext = {
  leadId: string;
  agentId: string;
};

export type ResolvedMediaState = {
  url: string | null;
  loading: boolean;
  failed: boolean;
};

const STORAGE_KEY_PREFIXES = [
  'inbound/',
  'outbound/',
  'products/',
  'action-card/',
  'ops/',
  'vastu/',
] as const;

function extractStorageKey(mediaUrl?: string | null): string | null {
  if (!mediaUrl) return null;
  const trimmed = mediaUrl.replace(/^\/+/, '').trim();
  if (STORAGE_KEY_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return trimmed;
  }
  const marker = '/api/storage/media/';
  const idx = mediaUrl.indexOf(marker);
  if (idx !== -1) {
    return decodeURIComponent(mediaUrl.slice(idx + marker.length).split('?')[0]);
  }

  // Private Garage/S3 public-base URLs still embed our storage key in the path.
  try {
    const url = new URL(mediaUrl);
    const path = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    for (const prefix of STORAGE_KEY_PREFIXES) {
      const at = path.indexOf(prefix);
      if (at !== -1) return path.slice(at);
    }
  } catch {
    // not a URL
  }

  return null;
}

function isProtectedStorageUrl(url: string): boolean {
  return url.includes('/api/storage/media') || url.includes('/storage/media/');
}

function isPrivateObjectStorageUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('s3.ventaiq.in') ||
    lower.includes('/ai-crm-media/') ||
    extractStorageKey(url) !== null
  );
}

function isUnreliableDirectMediaUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('mmg.whatsapp.net') ||
    lower.includes('whatsapp.net') ||
    lower.includes('lookaside.fbsbx.com') ||
    lower.includes('fbcdn.net') ||
    lower.includes('fbsbx.com') ||
    lower.includes('doubletick.io') ||
    lower.includes('data-storage.doubletick')
  );
}

function isDirectBrowserMediaUrl(url: string): boolean {
  if (!url.startsWith('http')) return false;
  if (isProtectedStorageUrl(url)) return false;
  if (isPrivateObjectStorageUrl(url)) return false;
  if (isUnreliableDirectMediaUrl(url)) return false;
  return true;
}

const MEDIA_FETCH_CONCURRENCY = 2;
let mediaFetchesInFlight = 0;
const mediaFetchWaiters: Array<() => void> = [];

async function withMediaFetchSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (mediaFetchesInFlight >= MEDIA_FETCH_CONCURRENCY) {
    await new Promise<void>((resolve) => mediaFetchWaiters.push(resolve));
  }
  mediaFetchesInFlight += 1;
  try {
    return await fn();
  } finally {
    mediaFetchesInFlight -= 1;
    mediaFetchWaiters.shift()?.();
  }
}

/** Photo preview width for chat bubbles: a few dozen KB instead of the full photo. */
export const CHAT_PHOTO_PREVIEW_WIDTH = 720;

/** `?w=` on our own photo links (server-made preview); other links stay as they are. */
function withPreviewWidth(url: string, width?: number): string {
  if (!width || !url.includes('/public/sent-photo/')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}w=${width}`;
}

async function fetchAuthenticatedBlob(
  storageKey: string,
  previewWidth?: number,
): Promise<Blob | null> {
  const token =
    typeof window !== 'undefined'
      ? localStorage.getItem('accessToken')
      : null;
  const orgId = getActiveOrgId();
  if (!token) return null;

  const baseUrl = env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
  // Prefer query-param form (reliable across Nest/Fastify path matching).
  // Fall back to encodeURIComponent path segment (same as mobile).
  const normalizedKey = storageKey.replace(/^\/+/, '');
  const w = previewWidth ? `w=${previewWidth}` : '';
  const queryUrl = `${baseUrl}/storage/media?key=${encodeURIComponent(normalizedKey)}${w ? `&${w}` : ''}`;
  const pathUrl = `${baseUrl}/storage/media/${encodeURIComponent(normalizedKey)}${w ? `?${w}` : ''}`;

  // A Super Admin looking at another org is a member there only through the gate: send its
  // elevation token like the API client does, or the server reads the request as their own org.
  const elevationToken = getElevationToken();
  const headers: HeadersInit = {
    Authorization: `Bearer ${token}`,
    ...(orgId ? { 'x-organization-id': orgId } : {}),
    ...(elevationToken ? { [ELEVATION_HEADER]: elevationToken } : {}),
  };

  return withMediaFetchSlot(async () => {
    let response = await fetch(queryUrl, { headers });
    if (!response.ok) {
      response = await fetch(pathUrl, { headers });
    }
    if (!response.ok) return null;
    return response.blob();
  });
}

export function useResolvedMediaUrl(
  mediaUrl?: string | null,
  storageKey?: string | null,
  actionCardMedia?: ActionCardMediaContext | null,
  options?: {
    enabled?: boolean;
    reloadKey?: number;
    /** Photos only: load a small preview this wide (chat bubbles); the full photo when opened. */
    previewWidth?: number;
  },
): ResolvedMediaState {
  const enabled = options?.enabled !== false;
  const reloadKey = options?.reloadKey ?? 0;
  const previewWidth = options?.previewWidth;
  const [state, setState] = useState<ResolvedMediaState>({
    url: null,
    loading: false,
    failed: false,
  });
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const revokeObjectUrl = () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };

    const resolve = async () => {
      revokeObjectUrl();

      if (!enabled) {
        if (!cancelled) {
          setState({ url: null, loading: false, failed: false });
        }
        return;
      }

      if (!mediaUrl && !storageKey) {
        if (!cancelled) {
          setState({ url: null, loading: false, failed: false });
        }
        return;
      }

      if (mediaUrl?.startsWith('blob:') || mediaUrl?.startsWith('data:')) {
        if (!cancelled) {
          setState({ url: mediaUrl, loading: false, failed: false });
        }
        return;
      }

      if (mediaUrl?.includes('/public/action-card/media')) {
        if (!cancelled) {
          setState({ url: mediaUrl, loading: false, failed: false });
        }
        return;
      }

      // Always prefer authenticated proxy when we have a storage key — Garage
      // rejects anonymous browser access to S3_PUBLIC_BASE_URL.
      const key = storageKey || extractStorageKey(mediaUrl);

      if (!key && mediaUrl && isDirectBrowserMediaUrl(mediaUrl)) {
        if (!cancelled) {
          setState({ url: withPreviewWidth(mediaUrl, previewWidth), loading: false, failed: false });
        }
        return;
      }

      if (!key) {
        if (!cancelled) {
          setState({ url: null, loading: false, failed: !!mediaUrl });
        }
        return;
      }

      if (actionCardMedia) {
        if (!cancelled) {
          setState({
            url: buildActionCardMediaUrl(
              key,
              actionCardMedia.leadId,
              actionCardMedia.agentId,
            ),
            loading: false,
            failed: false,
          });
        }
        return;
      }

      if (!cancelled) {
        setState({ url: null, loading: true, failed: false });
      }

      try {
        const blob = await fetchAuthenticatedBlob(key, previewWidth);
        if (cancelled) return;

        if (!blob) {
          setState({ url: null, loading: false, failed: true });
          return;
        }

        const objectUrl = URL.createObjectURL(blob);
        objectUrlRef.current = objectUrl;
        setState({ url: objectUrl, loading: false, failed: false });
      } catch {
        if (!cancelled) {
          setState({ url: null, loading: false, failed: true });
        }
      }
    };

    void resolve();

    return () => {
      cancelled = true;
      revokeObjectUrl();
    };
  }, [
    enabled,
    reloadKey,
    mediaUrl,
    storageKey,
    previewWidth,
    actionCardMedia?.leadId,
    actionCardMedia?.agentId,
  ]);

  return state;
}

/** Fetch media bytes for download (works with blob + authenticated storage). */
export async function fetchMediaBlob(
  url: string,
  storageKey?: string | null,
): Promise<Blob> {
  if (url.startsWith('blob:')) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Download failed');
    return response.blob();
  }

  const key = storageKey || extractStorageKey(url);

  if (key) {
    const blob = await fetchAuthenticatedBlob(key);
    if (blob) return blob;
    throw new Error('Authenticated media download failed');
  }

  if (url.includes('/public/action-card/media') || isDirectBrowserMediaUrl(url)) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Download failed');
    return response.blob();
  }

  throw new Error('Download failed');
}
