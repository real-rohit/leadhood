import { MetaCloudHealthService } from './meta-cloud-health.service';

/** Minimal drizzle stand-in: every query resolves to the next queued result. */
function fakeDb(results: unknown[][]) {
  const updates: any[] = [];
  const make = () => {
    const chain: any = {};
    for (const m of ['select', 'from', 'where', 'limit', 'update', 'innerJoin']) chain[m] = jest.fn(() => chain);
    chain.set = jest.fn((v: unknown) => {
      updates.push(v);
      return chain;
    });
    chain.then = (resolve: (v: unknown) => unknown) => resolve(results.shift() ?? []);
    return chain;
  };
  return { db: { select: () => make(), update: () => make() }, updates };
}

const instance = {
  id: 'inst-1',
  organizationId: 'org-1',
  name: 'Sales line',
  phoneNumber: '919829012345',
  provider: 'meta_cloud',
  providerInstanceId: '1055',
  metadata: { wabaId: '77', accessToken: 'saved' },
  health: { qualityRating: 'GREEN', messagingLimitTier: 'TIER_10K', restrictions: [], events: [] },
  healthCheckedAt: new Date(),
};

describe('MetaCloudHealthService', () => {
  const saved = { ...process.env };
  afterAll(() => {
    process.env = saved;
  });
  beforeEach(() => {
    process.env.META_APP_ID = '2186';
    process.env.META_APP_SECRET = 'secret';
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'verify';
  });

  it('saves a quality webhook on the right number and alerts owners and admins once', async () => {
    const { db, updates } = fakeDb([
      [instance, { ...instance, id: 'inst-2', phoneNumber: '919000000000' }], // numbers of the account
      [], // save
      [{ userId: 'owner-1' }, { userId: 'admin-1' }], // who to tell
    ]);
    const notifications = { createNotification: jest.fn(async () => ({})) };
    const service = new MetaCloudHealthService({ db } as any, {} as any, {} as any, notifications as any);
    await service.applyWebhook('77', 'phone_number_quality_update', {
      display_phone_number: '+91 98290 12345',
      event: 'FLAGGED',
      current_limit: 'TIER_10K',
    });
    expect(updates).toHaveLength(1);
    expect(updates[0].health).toMatchObject({ numberStatus: 'FLAGGED', qualityRating: 'RED' });
    expect(notifications.createNotification).toHaveBeenCalledTimes(2);
    const [org, user, title, , type, meta] = notifications.createNotification.mock.calls[0] as any[];
    expect([org, user, type]).toEqual(['org-1', 'owner-1', 'workflow_alert']);
    expect(title).toContain('Sales line');
    expect(meta.problems).toEqual(['number_flagged', 'quality_red']);
  });

  it('sends template webhooks to the template store and alerts on a rejection', async () => {
    const { db } = fakeDb([[{ userId: 'owner-1' }]]);
    const templates = {
      applyMetaWebhook: jest.fn(async () => [
        { organizationId: 'org-1', whatsappInstanceId: 'inst-1', name: 'offer', language: 'en', status: 'REJECTED', reason: 'INVALID_FORMAT' },
        { organizationId: 'org-1', whatsappInstanceId: 'inst-2', name: 'offer', language: 'en', status: 'REJECTED', reason: 'INVALID_FORMAT' },
      ]),
    };
    const notifications = { createNotification: jest.fn(async () => ({})) };
    const service = new MetaCloudHealthService({ db } as any, {} as any, templates as any, notifications as any);
    const value = { event: 'REJECTED', message_template_name: 'offer', message_template_language: 'en', reason: 'INVALID_FORMAT' };
    await service.applyWebhook('77', 'message_template_status_update', value);
    expect(templates.applyMetaWebhook).toHaveBeenCalledWith('77', 'message_template_status_update', value);
    // Two numbers on one account → still one alert.
    expect(notifications.createNotification).toHaveBeenCalledTimes(1);
    expect((notifications.createNotification.mock.calls[0] as any[])[2]).toContain('rejected');
  });

  it('adds the missing webhook fields and keeps the callback URL', async () => {
    const api = {
      getWhatsappWebhookSubscription: jest.fn(async () => ({
        callbackUrl: 'https://api.example.com/api/webhooks/meta-whatsapp',
        fields: ['messages'],
        active: true,
      })),
      setWhatsappWebhookFields: jest.fn(async () => ({ success: true })),
    };
    const service = new MetaCloudHealthService({ db: fakeDb([]).db } as any, api as any, {} as any);
    const check = await service.webhookFields(false);
    expect(check.missing).toContain('message_template_status_update');
    expect(api.setWhatsappWebhookFields).not.toHaveBeenCalled();
    const fixed = await service.webhookFields(true);
    expect(fixed).toMatchObject({ fixed: true, missing: [] });
    const [url, token, fields] = api.setWhatsappWebhookFields.mock.calls[0] as any[];
    expect(url).toBe('https://api.example.com/api/webhooks/meta-whatsapp');
    expect(token).toBe('verify');
    expect(fields).toEqual(expect.arrayContaining(['messages', 'phone_number_quality_update', 'account_update']));
  });
});
