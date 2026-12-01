/**
 * The "is social set up?" checklist. Pure functions: the service gathers the facts, these turn
 * them into checks the screen can show. Checks carry codes and numbers only; the screen words them.
 */

export type SetupStatus = 'ok' | 'warn' | 'missing' | 'unknown';
export type SetupGroup = 'general' | 'meta' | 'linkedin' | 'youtube';

export interface SetupCheck {
  id: string;
  group: SetupGroup;
  status: SetupStatus;
  data?: Record<string, unknown>;
}

export interface MetaAccountFact {
  id: string;
  name: string;
  connected: boolean;
}

export interface SetupFacts {
  now: Date;
  env: {
    metaAppId: boolean;
    metaAppSecret: boolean;
    metaLoginConfig: boolean;
    metaVerifyToken: boolean;
    encryptionKey: boolean;
    publicApiUrl: boolean;
  };
  meta: {
    pages: MetaAccountFact[];
    instagram: MetaAccountFact[];
    lastPageWebhookAt: Date | null;
    lastInstagramWebhookAt: Date | null;
    lastFacebookCommentAt: Date | null;
    lastInstagramCommentAt: Date | null;
  };
  linkedin: {
    configured: boolean;
    source: 'org' | 'platform' | null;
    companyPages: boolean;
    connected: number;
    expired: number;
  };
  youtube: {
    configured: boolean;
    source: 'org' | 'platform' | null;
    privacyStatus: string;
    connected: number;
    expired: number;
  };
}

/** A webhook that has not delivered anything for this long is treated as not working. */
export const WEBHOOK_QUIET_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

function iso(d: Date | null): string | null {
  return d ? d.toISOString() : null;
}

function recent(at: Date | null, now: Date): boolean {
  return Boolean(
    at && now.getTime() - at.getTime() <= WEBHOOK_QUIET_DAYS * DAY_MS,
  );
}

function accountsCheck(
  id: string,
  group: SetupGroup,
  connected: number,
  expired: number,
): SetupCheck {
  if (connected + expired === 0) {
    return { id, group, status: 'unknown', data: { connected, expired } };
  }
  return {
    id,
    group,
    status: expired > 0 ? 'warn' : 'ok',
    data: { connected, expired },
  };
}

export function buildSetupChecks(f: SetupFacts): SetupCheck[] {
  const checks: SetupCheck[] = [];

  checks.push({
    id: 'encryption_key',
    group: 'general',
    status: f.env.encryptionKey ? 'ok' : 'warn',
  });
  checks.push({
    id: 'public_url',
    group: 'general',
    status: f.env.publicApiUrl ? 'ok' : 'missing',
  });

  // ---- Meta
  const missingMeta = [
    !f.env.metaAppId ? 'META_APP_ID' : null,
    !f.env.metaAppSecret ? 'META_APP_SECRET' : null,
  ].filter((v): v is string => Boolean(v));
  checks.push({
    id: 'meta_app',
    group: 'meta',
    status: missingMeta.length ? 'missing' : 'ok',
    data: { missing: missingMeta },
  });
  checks.push({
    id: 'meta_login_config',
    group: 'meta',
    status: f.env.metaLoginConfig ? 'ok' : 'warn',
  });
  checks.push({
    id: 'meta_verify_token',
    group: 'meta',
    status: f.env.metaVerifyToken ? 'ok' : 'missing',
  });

  const pages = f.meta.pages;
  const instagram = f.meta.instagram;
  const metaAccounts = [...pages, ...instagram];
  const connectedMeta = metaAccounts.filter((a) => a.connected).length;
  const needReconnect = metaAccounts.length - connectedMeta;
  checks.push({
    id: 'meta_accounts',
    group: 'meta',
    status:
      metaAccounts.length === 0 ? 'missing' : needReconnect > 0 ? 'warn' : 'ok',
    data: {
      pages: pages.length,
      instagram: instagram.length,
      needReconnect,
      names: metaAccounts.filter((a) => !a.connected).map((a) => a.name),
    },
  });

  const webhook = (
    id: string,
    has: boolean,
    last: Date | null,
  ): SetupCheck => ({
    id,
    group: 'meta',
    status: !has ? 'unknown' : recent(last, f.now) ? 'ok' : 'warn',
    data: { lastAt: iso(last), quietDays: WEBHOOK_QUIET_DAYS },
  });
  checks.push(
    webhook('meta_webhook_pages', pages.length > 0, f.meta.lastPageWebhookAt),
    webhook(
      'meta_webhook_instagram',
      instagram.length > 0,
      f.meta.lastInstagramWebhookAt,
    ),
  );

  const lastComment =
    [f.meta.lastFacebookCommentAt, f.meta.lastInstagramCommentAt]
      .filter((d): d is Date => Boolean(d))
      .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  checks.push({
    id: 'meta_comments',
    group: 'meta',
    status: metaAccounts.length === 0 ? 'unknown' : lastComment ? 'ok' : 'warn',
    data: {
      lastAt: iso(lastComment),
      facebookAt: iso(f.meta.lastFacebookCommentAt),
      instagramAt: iso(f.meta.lastInstagramCommentAt),
    },
  });

  // ---- LinkedIn
  checks.push({
    id: 'linkedin_app',
    group: 'linkedin',
    status: !f.linkedin.configured
      ? 'missing'
      : f.linkedin.companyPages
        ? 'ok'
        : 'warn',
    data: { source: f.linkedin.source, companyPages: f.linkedin.companyPages },
  });
  checks.push(
    accountsCheck(
      'linkedin_accounts',
      'linkedin',
      f.linkedin.connected,
      f.linkedin.expired,
    ),
  );

  // ---- YouTube
  checks.push({
    id: 'youtube_app',
    group: 'youtube',
    status: !f.youtube.configured
      ? 'missing'
      : f.youtube.privacyStatus === 'public'
        ? 'ok'
        : 'warn',
    data: { source: f.youtube.source, privacyStatus: f.youtube.privacyStatus },
  });
  checks.push(
    accountsCheck(
      'youtube_accounts',
      'youtube',
      f.youtube.connected,
      f.youtube.expired,
    ),
  );

  return checks;
}

/** Permissions the Page token needs for posting, messaging and comments. */
export const FACEBOOK_REQUIRED_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'pages_messaging',
  'pages_read_user_content',
  'pages_manage_engagement',
];

/** Permissions the token behind an Instagram account needs. */
export const INSTAGRAM_REQUIRED_SCOPES = [
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_messages',
  'instagram_manage_comments',
  'instagram_manage_insights',
];

/** Webhook fields a connected Page must be subscribed to. */
export const REQUIRED_PAGE_FIELDS = ['feed', 'messages'];

export interface LiveAccountResult {
  channel: 'facebook' | 'instagram';
  name: string;
  /** False when Meta no longer accepts the token (password change, access removed). */
  tokenValid: boolean | null;
  missingScopes: string[];
  /** Page webhook fields we are not subscribed to; null when it could not be read. */
  missingFields: string[] | null;
  error: string | null;
  /** The Meta app the token was made with, when it is not Leadhood's own (a manual connection). */
  tokenApp?: { id: string; name: string | null } | null;
}

export function buildLiveChecks(accounts: LiveAccountResult[]): SetupCheck[] {
  if (!accounts.length) {
    return [
      { id: 'meta_permissions', group: 'meta', status: 'unknown' },
      { id: 'meta_subscriptions', group: 'meta', status: 'unknown' },
    ];
  }
  const permissionsBad = accounts.filter(
    (a) => a.tokenValid === false || a.missingScopes.length > 0,
  );
  const subscriptionsBad = accounts.filter(
    (a) => a.missingFields && a.missingFields.length > 0,
  );
  const unreadable = accounts.filter((a) => a.error && a.tokenValid === null);
  return [
    {
      id: 'meta_permissions',
      group: 'meta',
      status: permissionsBad.length
        ? 'warn'
        : unreadable.length === accounts.length
          ? 'unknown'
          : 'ok',
      data: {
        accounts: accounts.map((a) => ({
          channel: a.channel,
          name: a.name,
          tokenValid: a.tokenValid,
          missingScopes: a.missingScopes,
          tokenApp: a.tokenApp ?? null,
          error: a.error,
        })),
      },
    },
    {
      id: 'meta_subscriptions',
      group: 'meta',
      status: subscriptionsBad.length
        ? 'warn'
        : accounts.every((a) => a.missingFields === null)
          ? 'unknown'
          : 'ok',
      data: {
        accounts: accounts.map((a) => ({
          channel: a.channel,
          name: a.name,
          missingFields: a.missingFields,
        })),
      },
    },
  ];
}

/** Summary counts the screen shows at the top. */
export function summarize(checks: SetupCheck[]) {
  return {
    ok: checks.filter((c) => c.status === 'ok').length,
    needsAttention: checks.filter(
      (c) => c.status === 'warn' || c.status === 'missing',
    ).length,
  };
}
