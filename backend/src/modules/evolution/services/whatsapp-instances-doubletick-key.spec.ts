jest.mock('../../organizations/org-phone-hide.util.js', () => ({
  ...jest.requireActual('../../organizations/org-phone-hide.util.js'),
  hideForNewInstancePhone: jest.fn(async () => undefined),
}));

import { BadRequestException } from '@nestjs/common';
import { WhatsappInstancesService } from './whatsapp-instances.service.js';

function build(check: 'ok' | 'invalid' | 'unreachable') {
  const inserted: any[] = [];
  const db = {
    db: {
      insert: () => ({
        values: (v: any) => {
          inserted.push(v);
          return { returning: async () => [{ id: 'wa-1', ...v }] };
        },
      }),
    },
  };
  const doubletick = {
    verifyApiKey: jest.fn(async () => check),
    setWebhooks: jest.fn(async () => ({})),
  };
  const config = { get: () => 'https://api.example.com' };
  const service = new WhatsappInstancesService(
    db as any,
    {} as any,
    {} as any,
    doubletick as any,
    {} as any,
    config as any,
    {} as any,
  );
  return { service, inserted, doubletick };
}

describe('WhatsappInstancesService.createInstance DoubleTick key check', () => {
  it('refuses a key DoubleTick does not accept, and saves nothing', async () => {
    const { service, inserted, doubletick } = build('invalid');
    await expect(
      service.createInstance('org-1', 'Sales', 'doubletick', 'bad-key'),
    ).rejects.toThrow(/did not accept this API key/);
    expect(doubletick.verifyApiKey).toHaveBeenCalledWith('bad-key');
    expect(inserted).toHaveLength(0);
  });

  it('asks to try again when DoubleTick cannot be reached', async () => {
    const { service, inserted } = build('unreachable');
    await expect(
      service.createInstance('org-1', 'Sales', 'doubletick', 'k'),
    ).rejects.toThrow(/Try again/);
    expect(inserted).toHaveLength(0);
  });

  it('refuses an empty key without calling DoubleTick', async () => {
    const { service, doubletick } = build('ok');
    await expect(
      service.createInstance('org-1', 'Sales', 'doubletick', '  '),
    ).rejects.toThrow(BadRequestException);
    expect(doubletick.verifyApiKey).not.toHaveBeenCalled();
  });

  it('saves a checked key as connected (trimmed)', async () => {
    const { service, inserted } = build('ok');
    const res: any = await service.createInstance(
      'org-1',
      'Sales',
      'doubletick',
      ' good-key ',
      '919876543210',
    );
    expect(inserted[0]).toMatchObject({
      status: 'CONNECTED',
      provider: 'doubletick',
      metadata: { apiKey: 'good-key' },
    });
    expect(res.webhookConfigured).toBe(true);
  });
});
