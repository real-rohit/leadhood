import { redactUrlSecrets } from './redact-url.util';

describe('redactUrlSecrets', () => {
  it('redacts the Meta webhook verify token and keeps the rest', () => {
    expect(
      redactUrlSecrets(
        '/api/webhooks/messenger?hub.mode=subscribe&hub.verify_token=abc123&hub.challenge=999',
      ),
    ).toBe(
      '/api/webhooks/messenger?hub.mode=subscribe&hub.verify_token=[redacted]&hub.challenge=999',
    );
  });

  it('redacts an encoded key name', () => {
    expect(redactUrlSecrets('/api/webhooks/instagram?hub%2Everify_token=x')).toBe(
      '/api/webhooks/instagram?hub%2Everify_token=[redacted]',
    );
  });

  it('redacts other secret carriers case-insensitively', () => {
    expect(redactUrlSecrets('/x?Access_Token=t&page=2')).toBe(
      '/x?Access_Token=[redacted]&page=2',
    );
  });

  it('leaves urls without a query untouched', () => {
    expect(redactUrlSecrets('/api/leads/1')).toBe('/api/leads/1');
  });
});
