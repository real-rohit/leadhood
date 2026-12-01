import { ServiceUnavailableException } from '@nestjs/common';
import {
  WhatsappInstancesService,
  WHATSAPP_WEB_NOT_SET_UP,
  WHATSAPP_WEB_UNREACHABLE,
} from './whatsapp-instances.service.js';

function build(opts: { configured: boolean; createError?: unknown }) {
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
  const evolutionProvider = {
    createInstance: jest.fn(async () => {
      if (opts.createError) throw opts.createError;
      return { instance: {}, hash: '' };
    }),
  };
  const evolutionApiClient = {
    isConfigured: () => opts.configured,
    setWebhooks: jest.fn(async () => ({})),
    applyDefaultSettings: jest.fn(async () => ({})),
  };
  const config = { get: () => 'https://api.example.com' };
  const service = new WhatsappInstancesService(
    db as any,
    evolutionProvider as any,
    evolutionApiClient as any,
    {} as any,
    {} as any,
    config as any,
    {} as any,
  );
  return { service, inserted, evolutionProvider };
}

describe('WhatsappInstancesService.createInstance without a WhatsApp Web service', () => {
  it('says plainly that QR numbers are not set up on this server, and saves nothing', async () => {
    const { service, inserted, evolutionProvider } = build({ configured: false });
    const run = service.createInstance('org-1', 'ABC AGENCY');
    await expect(run).rejects.toThrow(ServiceUnavailableException);
    await expect(run).rejects.toThrow(WHATSAPP_WEB_NOT_SET_UP);
    expect(evolutionProvider.createInstance).not.toHaveBeenCalled();
    expect(inserted).toHaveLength(0);
  });

  it('says the service could not be reached on a network error', async () => {
    const err = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    const { service, inserted } = build({ configured: true, createError: err });
    await expect(service.createInstance('org-1', 'ABC AGENCY')).rejects.toThrow(
      WHATSAPP_WEB_UNREACHABLE,
    );
    expect(inserted).toHaveLength(0);
  });

  it('passes an error the service answered with through unchanged', async () => {
    const err = Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403, data: { message: 'Forbidden' } },
    });
    const { service } = build({ configured: true, createError: err });
    await expect(service.createInstance('org-1', 'ABC AGENCY')).rejects.toBe(err);
  });

  it('still creates the number when the service is set up and answers', async () => {
    const { service, inserted } = build({ configured: true });
    await service.createInstance('org-1', 'ABC AGENCY');
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ name: 'ABC AGENCY', status: 'QR_REQUIRED' });
  });
});
