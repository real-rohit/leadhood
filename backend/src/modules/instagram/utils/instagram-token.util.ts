export const IG_LONG_LIVED_TTL_MS = 60 * 24 * 60 * 60 * 1000;
export const IG_REFRESH_MIN_AGE_MS = 24 * 60 * 60 * 1000;
export const IG_EXPIRING_SOON_MS = 7 * 24 * 60 * 60 * 1000;

export type InstagramTokenHealthState =
  | 'ok'
  | 'expiring'
  | 'expired'
  | 'invalid';

export type InstagramTokenHealth = {
  expiresAt: string | null;
  refreshedAt: string | null;
  issuedAt: string | null;
  daysRemaining: number | null;
  state: InstagramTokenHealthState;
  error: string | null;
  username: string | null;
};

export type InstagramTokenMetadata = {
  tokenExpiresAt?: string | null;
  tokenRefreshedAt?: string | null;
  tokenIssuedAt?: string;
  tokenRefreshError?: string | null;
  igUserId?: string;
  igUsername?: string;
};

/** Instagram-login tokens start with "IG" and only work on graph.instagram.com. */
export function isInstagramLoginToken(token: string | null | undefined): boolean {
  return String(token || '').trim().startsWith('IG');
}

/**
 * Graph host for an Instagram account's token: Instagram-login tokens use graph.instagram.com,
 * Facebook-login Page tokens (the combined Meta login) use graph.facebook.com.
 */
export function instagramGraphBase(
  token: string | null | undefined,
  version: string,
): string {
  return isInstagramLoginToken(token)
    ? `https://graph.instagram.com/${version}`
    : `https://graph.facebook.com/${version}`;
}

/** "/me" for an Instagram-login token; the account id for a Facebook Page token ("/me" is the Page there). */
export function instagramMePath(
  token: string | null | undefined,
  igUserId: string | null | undefined,
): string {
  return isInstagramLoginToken(token) || !igUserId ? '/me' : `/${igUserId}`;
}

export function graphApiErrorMessage(error: unknown): string {
  const err = error as {
    response?: { data?: { error?: { message?: string }; message?: string } };
    message?: string;
  };
  return (
    err?.response?.data?.error?.message ||
    err?.response?.data?.message ||
    err?.message ||
    'Instagram API error'
  );
}

export function isInstagramTokenInvalidError(message: string): boolean {
  const msg = (message || '').toLowerCase();
  return (
    msg.includes('session has expired') ||
    msg.includes('error validating access token') ||
    msg.includes('invalid oauth') ||
    msg.includes('access token has expired') ||
    msg.includes('cannot parse access token') ||
    msg.includes('session key invalid')
  );
}

export function isInstagramTokenTooNewError(message: string): boolean {
  const msg = (message || '').toLowerCase();
  return (
    msg.includes('minimum age') ||
    msg.includes('at least 24 hours') ||
    msg.includes('token is not old enough') ||
    msg.includes('cannot be refreshed')
  );
}

export function defaultLongLivedExpiry(from = new Date()): Date {
  return new Date(from.getTime() + IG_LONG_LIVED_TTL_MS);
}

export function buildTokenHealth(input: {
  status?: string | null;
  metadata?: Record<string, unknown> | null;
  now?: Date;
}): InstagramTokenHealth {
  const meta = (input.metadata || {}) as InstagramTokenMetadata;
  const now = input.now || new Date();
  const expiresAt = parseDate(meta.tokenExpiresAt);
  const refreshedAt = parseDate(meta.tokenRefreshedAt);
  const issuedAt = parseDate(meta.tokenIssuedAt);
  const error = meta.tokenRefreshError || null;
  const username = meta.igUsername || null;

  let daysRemaining: number | null = null;
  if (expiresAt) {
    daysRemaining = Math.floor(
      (expiresAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
    );
  }

  let state: InstagramTokenHealthState = 'ok';
  if (
    input.status === 'ERROR' ||
    (error && isInstagramTokenInvalidError(error))
  ) {
    state = 'invalid';
  } else if (expiresAt && expiresAt.getTime() <= now.getTime()) {
    state = 'expired';
  } else if (
    expiresAt &&
    expiresAt.getTime() - now.getTime() <= IG_EXPIRING_SOON_MS
  ) {
    state = 'expiring';
  }

  return {
    expiresAt: expiresAt?.toISOString() ?? null,
    refreshedAt: refreshedAt?.toISOString() ?? null,
    issuedAt: issuedAt?.toISOString() ?? null,
    daysRemaining,
    state,
    error,
    username,
  };
}

export function mergeTokenMetadata(
  current: Record<string, unknown> | null | undefined,
  patch: InstagramTokenMetadata,
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...(current || {}),
    ...patch,
  };
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) delete next[key];
  }
  return next;
}

function parseDate(value?: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}
