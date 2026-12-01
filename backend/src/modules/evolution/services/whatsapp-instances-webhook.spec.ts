import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WhatsappInstancesService } from './whatsapp-instances.service.js';
import {
  allowedWebhookBaseUrls,
  resolveWebhookBaseUrl,
  webhookUrlFor,
} from '../utils/webhook-base-url.util.js';

describe('webhook base URL helpers', () => {
  it('always allows BACKEND_URL and adds WEBHOOK_BASE_URLS, normalized', () => {
    expect(
      allowedWebhookBaseUrls(
        'https://api.a.in',
        ' https://api.a.si/ , https://api.a.in/api,',
      ),
    ).toEqual(['https://api.a.in', 'https://api.a.si']);
  });

  it('defaults to the first allowed base and refuses unknown hosts', () => {
    const allowed = ['https://api.a.in', 'https://api.a.si'];
    expect(resolveWebhookBaseUrl(undefined, allowed)).toBe('https://api.a.in');
    expect(resolveWebhookBaseUrl('https://api.a.si/api/', allowed)).toBe(
      'https://api.a.si',
    );
    expect(resolveWebhookBaseUrl('https://evil.example', allowed)).toBeNull();
  });

  it('builds the provider webhook path', () => {
    expect(webhookUrlFor('doubletick', 'https://x', 'org_1_2')).toBe(
      'https://x/api/webhooks/doubletick/org_1_2',
    );
    expect(webhookUrlFor('evolution', 'https://x', 'org_1_2')).toBe(
      'https://x/api/webhooks/evolution',
    );
  });
});

describe('WhatsappInstancesService.reregisterWebhook', () => {
  let rows: any[];
  let updateSet: jest.Mock;
  let evolution: { findWebhook: jest.Mock; setWebhooks: jest.Mock };
  let doubletick: { setWebhooks: jest.Mock };
  let service: WhatsappInstancesService;
  let health: { ok: boolean; error?: string };

  const build = () => {
    updateSet = jest
      .fn()
      .mockReturnValue({ where: jest.fn().mockResolvedValue([]) });
    const db = {
      db: {
        select: jest.fn().mockReturnValue({
          from: jest
            .fn()
            .mockReturnValue({
              where: jest.fn().mockImplementation(() => Promise.resolve(rows)),
            }),
        }),
        update: jest.fn().mockReturnValue({ set: updateSet }),
      },
    };
    evolution = {
      findWebhook: jest
        .fn()
        .mockResolvedValue({
          url: 'https://api.a.in/api/webhooks/evolution',
          enabled: true,
        }),
      setWebhooks: jest.fn().mockResolvedValue(undefined),
    };
    doubletick = { setWebhooks: jest.fn().mockResolvedValue({}) };
    const config = {
      get: jest.fn((k: string) =>
        k === 'BACKEND_URL'
          ? 'https://api.a.in'
          : k === 'WEBHOOK_BASE_URLS'
            ? 'https://api.a.si'
            : undefined,
      ),
    };
    service = new WhatsappInstancesService(
      db as any,
      {} as any,
      evolution as any,
      doubletick as any,
      {} as any,
      config as any,
      {} as any,
    );
    jest
      .spyOn(service as any, 'checkWebhookBaseHealth')
      .mockImplementation(() => Promise.resolve(health));
  };

  beforeEach(() => {
    health = { ok: true };
    rows = [];
    build();
  });

  const evo = {
    id: 'i1',
    name: 'Sourabh',
    provider: 'evolution',
    providerInstanceId: 'org_x_1',
    phoneNumber: '91',
    metadata: null,
  };
  const dt = {
    id: 'i2',
    name: 'DT',
    provider: 'doubletick',
    providerInstanceId: 'org_x_2',
    phoneNumber: '919119114151',
    metadata: { apiKey: 'key_1' },
  };

  it('moves an Evolution number to the new base and records it', async () => {
    rows = [evo];
    const res: any = await service.reregisterWebhook('org', 'i1', {
      baseUrl: 'https://api.a.si',
    });
    expect(evolution.setWebhooks).toHaveBeenCalledWith(
      'org_x_1',
      'https://api.a.si/api/webhooks/evolution',
    );
    expect(res.currentUrl).toBe('https://api.a.in/api/webhooks/evolution');
    expect(updateSet.mock.calls[0][0].metadata.webhookUrl).toBe(
      'https://api.a.si/api/webhooks/evolution',
    );
  });

  it('registers DoubleTick with the saved key and keeps the key in metadata', async () => {
    rows = [dt];
    await service.reregisterWebhook('org', 'i2', {
      baseUrl: 'https://api.a.si',
    });
    expect(doubletick.setWebhooks).toHaveBeenCalledWith(
      'key_1',
      'https://api.a.si/api/webhooks/doubletick/org_x_2',
      ['919119114151'],
    );
    expect(updateSet.mock.calls[0][0].metadata.apiKey).toBe('key_1');
  });

  it('dryRun changes nothing', async () => {
    rows = [evo];
    const res: any = await service.reregisterWebhook('org', 'i1', {
      baseUrl: 'https://api.a.si',
      dryRun: true,
    });
    expect(res.targetUrl).toBe('https://api.a.si/api/webhooks/evolution');
    expect(evolution.setWebhooks).not.toHaveBeenCalled();
    expect(updateSet).not.toHaveBeenCalled();
  });

  it('refuses a host that is not allowed', async () => {
    rows = [evo];
    await expect(
      service.reregisterWebhook('org', 'i1', {
        baseUrl: 'https://evil.example',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(evolution.setWebhooks).not.toHaveBeenCalled();
  });

  it('refuses when the new base fails its health check', async () => {
    rows = [evo];
    health = { ok: false, error: 'ENOTFOUND' };
    await expect(
      service.reregisterWebhook('org', 'i1', { baseUrl: 'https://api.a.si' }),
    ).rejects.toThrow(/ENOTFOUND/);
    expect(evolution.setWebhooks).not.toHaveBeenCalled();
  });

  it('refuses Meta Cloud and playground numbers, 404s unknown ids', async () => {
    rows = [{ ...evo, provider: 'meta_cloud' }];
    await expect(service.reregisterWebhook('org', 'i1')).rejects.toThrow(
      /Meta/,
    );
    rows = [{ ...evo, providerInstanceId: 'playground_instance_x' }];
    await expect(service.reregisterWebhook('org', 'i1')).rejects.toThrow(
      BadRequestException,
    );
    rows = [];
    await expect(service.reregisterWebhook('org', 'nope')).rejects.toThrow(
      NotFoundException,
    );
  });
});
