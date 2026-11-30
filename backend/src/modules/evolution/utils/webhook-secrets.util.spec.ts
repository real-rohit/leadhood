import { stripWebhookSecrets } from './webhook-secrets.util.js';

describe('stripWebhookSecrets', () => {
  it('drops the Evolution API key and keeps everything the CRM reads', () => {
    const body = {
      event: 'messages.update',
      instance: 'org_x_1',
      apikey: 'F2312C7F-SECRET',
      data: { keyId: '3EB0ABC', status: 'READ', messageId: 'cmwg8' },
      server_url: 'https://evo.example',
    };
    const out = stripWebhookSecrets(body);
    expect(out).not.toHaveProperty('apikey');
    expect(out).toEqual({
      event: 'messages.update',
      instance: 'org_x_1',
      data: { keyId: '3EB0ABC', status: 'READ', messageId: 'cmwg8' },
      server_url: 'https://evo.example',
    });
    expect(JSON.stringify(out)).not.toContain('SECRET');
  });

  it('also drops other spellings, and leaves bodies without a key untouched', () => {
    expect(stripWebhookSecrets({ apiKey: 'a', api_key: 'b', event: 'x' })).toEqual({ event: 'x' });
    const plain = { event: 'connection.update' };
    expect(stripWebhookSecrets(plain)).toBe(plain);
    expect(stripWebhookSecrets(null)).toBeNull();
    expect(stripWebhookSecrets([1, 2] as any)).toEqual([1, 2]);
  });
});
