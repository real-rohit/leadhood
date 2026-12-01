import { ForbiddenException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import {
  buildLiveChecks,
  buildSetupChecks,
  summarize,
  type SetupFacts,
} from './social-setup-status.util.js';
import { SocialSetupStatusService } from './social-setup-status.service.js';

const now = new Date('2026-11-10T00:00:00Z');
const day = 24 * 60 * 60 * 1000;

function facts(over: Partial<SetupFacts> = {}): SetupFacts {
  return {
    now,
    env: {
      metaAppId: true,
      metaAppSecret: true,
      metaLoginConfig: true,
      metaVerifyToken: true,
      encryptionKey: true,
      publicApiUrl: true,
    },
    meta: {
      pages: [{ id: 'p1', name: 'Shop', connected: true }],
      instagram: [{ id: 'i1', name: '@shop', connected: true }],
      lastPageWebhookAt: new Date(now.getTime() - 2 * day),
      lastInstagramWebhookAt: new Date(now.getTime() - 3 * day),
      lastFacebookCommentAt: new Date(now.getTime() - day),
      lastInstagramCommentAt: null,
    },
    linkedin: {
      configured: true,
      source: 'platform',
      companyPages: true,
      connected: 1,
      expired: 0,
    },
    youtube: {
      configured: true,
      source: 'platform',
      privacyStatus: 'public',
      connected: 1,
      expired: 0,
    },
    ...over,
  };
}

const byId = (checks: ReturnType<typeof buildSetupChecks>, id: string) =>
  checks.find((c) => c.id === id)!;

describe('buildSetupChecks', () => {
  it('shows everything ok when set up and events are arriving', () => {
    const checks = buildSetupChecks(facts());
    expect(checks.filter((c) => c.status !== 'ok')).toEqual([]);
    expect(summarize(checks).needsAttention).toBe(0);
  });

  it('names the missing Meta keys without exposing values', () => {
    const checks = buildSetupChecks(
      facts({
        env: {
          ...facts().env,
          metaAppSecret: false,
          metaVerifyToken: false,
        },
      }),
    );
    expect(byId(checks, 'meta_app')).toMatchObject({
      status: 'missing',
      data: { missing: ['META_APP_SECRET'] },
    });
    expect(byId(checks, 'meta_verify_token').status).toBe('missing');
  });

  it('flags a quiet webhook and a Page that never delivered a comment', () => {
    const checks = buildSetupChecks(
      facts({
        meta: {
          ...facts().meta,
          lastPageWebhookAt: new Date(now.getTime() - 40 * day),
          lastFacebookCommentAt: null,
        },
      }),
    );
    expect(byId(checks, 'meta_webhook_pages').status).toBe('warn');
    expect(byId(checks, 'meta_comments').status).toBe('warn');
  });

  it('does not judge webhooks when nothing is connected', () => {
    const checks = buildSetupChecks(
      facts({
        meta: {
          pages: [],
          instagram: [],
          lastPageWebhookAt: null,
          lastInstagramWebhookAt: null,
          lastFacebookCommentAt: null,
          lastInstagramCommentAt: null,
        },
      }),
    );
    expect(byId(checks, 'meta_accounts').status).toBe('missing');
    expect(byId(checks, 'meta_webhook_pages').status).toBe('unknown');
    expect(byId(checks, 'meta_comments').status).toBe('unknown');
  });

  it('warns about accounts that need a new sign-in and expired LinkedIn', () => {
    const checks = buildSetupChecks(
      facts({
        meta: {
          ...facts().meta,
          pages: [{ id: 'p1', name: 'Shop', connected: false }],
        },
        linkedin: { ...facts().linkedin, connected: 0, expired: 1 },
      }),
    );
    expect(byId(checks, 'meta_accounts')).toMatchObject({
      status: 'warn',
      data: { needReconnect: 1, names: ['Shop'] },
    });
    expect(byId(checks, 'linkedin_accounts').status).toBe('warn');
  });

  it('warns when LinkedIn lacks company pages and YouTube uploads are private', () => {
    const checks = buildSetupChecks(
      facts({
        linkedin: { ...facts().linkedin, companyPages: false },
        youtube: { ...facts().youtube, privacyStatus: 'private' },
      }),
    );
    expect(byId(checks, 'linkedin_app').status).toBe('warn');
    expect(byId(checks, 'youtube_app').status).toBe('warn');
  });
});

describe('buildLiveChecks', () => {
  it('reports missing permissions and webhook fields per account', () => {
    const checks = buildLiveChecks([
      {
        channel: 'facebook',
        name: 'Shop',
        tokenValid: true,
        missingScopes: ['pages_read_user_content'],
        missingFields: ['feed'],
        error: null,
      },
    ]);
    expect(checks[0].status).toBe('warn');
    expect(checks[1].status).toBe('warn');
  });

  it('is ok when everything is granted and subscribed', () => {
    const checks = buildLiveChecks([
      {
        channel: 'facebook',
        name: 'Shop',
        tokenValid: true,
        missingScopes: [],
        missingFields: [],
        error: null,
      },
    ]);
    expect(checks.map((c) => c.status)).toEqual(['ok', 'ok']);
  });

  it('treats an invalid token as needing a new sign-in', () => {
    const [permissions] = buildLiveChecks([
      {
        channel: 'instagram',
        name: '@shop',
        tokenValid: false,
        missingScopes: [],
        missingFields: null,
        error: null,
      },
    ]);
    expect(permissions.status).toBe('warn');
  });
});

describe('SocialSetupStatusService live check', () => {
  const rowsByCall: unknown[][] = [];
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => rowsByCall.shift() ?? [] }),
      }),
    }),
  };
  const get = jest.fn();
  const service = new SocialSetupStatusService(
    { db } as never,
    { get } as never,
    {} as never,
  );

  beforeEach(() => {
    process.env.META_APP_ID = 'app1';
    process.env.META_APP_SECRET = 'sec1';
    rowsByCall.length = 0;
    get.mockReset();
  });

  it('is for the owner or an admin only', async () => {
    await expect(
      service.liveMetaCheck('org', { role: 'agent' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reads permissions and webhook fields from Meta for each account', async () => {
    rowsByCall.push(
      [{ name: 'Shop', pageId: 'p1', pageAccessToken: 'EAAGtoken' }],
      [],
    );
    get.mockImplementation((url: string) => {
      if (url.endsWith('/debug_token')) {
        return of({
          data: {
            data: {
              is_valid: true,
              scopes: [
                'pages_show_list',
                'pages_manage_posts',
                'pages_messaging',
              ],
            },
          },
        });
      }
      return of({
        data: {
          data: [{ id: 'app1', subscribed_fields: ['messages'] }],
        },
      });
    });
    const res = await service.liveMetaCheck('org', { role: 'owner' });
    expect(res.accounts[0].missingScopes).toEqual([
      'pages_read_user_content',
      'pages_manage_engagement',
    ]);
    expect(res.accounts[0].missingFields).toEqual(['feed']);
    expect(res.checks.map((c) => c.status)).toEqual(['warn', 'warn']);
  });

  it('keeps going when Meta refuses to answer for one account', async () => {
    rowsByCall.push(
      [{ name: 'Shop', pageId: 'p1', pageAccessToken: 'EAAGtoken' }],
      [{ name: '@shop', pageId: 'p1', pageAccessToken: 'IGAAtoken' }],
    );
    get.mockReturnValue(
      throwError(() => ({
        response: {
          data: { error: { message: 'Invalid OAuth access token' } },
        },
      })),
    );
    const res = await service.liveMetaCheck('org', { role: 'owner' });
    expect(res.accounts).toHaveLength(2);
    expect(res.accounts[0].error).toContain('Invalid OAuth');
    expect(res.accounts[1].error).toBe('Instagram-login token');
  });
});
