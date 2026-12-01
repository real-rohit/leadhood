import { createHmac } from 'node:crypto';
import {
  checkMetaWebhookSignature,
  metaWebhookEntryIds,
  metaWebhookSignatureMode,
  pickMetaWebhookInstance,
} from './meta-webhook-signature.util.js';

const sign = (body: string, secret: string) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe('checkMetaWebhookSignature', () => {
  const body = JSON.stringify({ object: 'page', entry: [{ id: 'P1' }] });
  const rawBody = Buffer.from(body);

  it('accepts the Leadhood app secret', () => {
    expect(
      checkMetaWebhookSignature({
        rawBody,
        signature: sign(body, 'app-secret'),
        appSecret: 'app-secret',
      }),
    ).toEqual({ valid: true, matched: 'app', reason: 'ok' });
  });

  it('accepts the own app secret of an old client app', () => {
    expect(
      checkMetaWebhookSignature({
        rawBody,
        signature: sign(body, 'client-secret'),
        appSecret: 'app-secret',
        legacySecrets: [null, ' ', 'other', 'client-secret'],
      }),
    ).toEqual({ valid: true, matched: 'legacy', reason: 'ok' });
  });

  it('rejects a wrong signature and a changed body', () => {
    expect(
      checkMetaWebhookSignature({
        rawBody,
        signature: sign(body, 'attacker'),
        appSecret: 'app-secret',
        legacySecrets: ['client-secret'],
      }),
    ).toEqual({ valid: false, matched: null, reason: 'mismatch' });
    expect(
      checkMetaWebhookSignature({
        rawBody: Buffer.from(body + ' '),
        signature: sign(body, 'app-secret'),
        appSecret: 'app-secret',
      }).valid,
    ).toBe(false);
  });

  it('names a missing signature, body or secret', () => {
    expect(
      checkMetaWebhookSignature({ rawBody, signature: undefined, appSecret: 's' })
        .reason,
    ).toBe('missing_signature');
    expect(
      checkMetaWebhookSignature({
        rawBody: undefined,
        signature: sign(body, 's'),
        appSecret: 's',
      }).reason,
    ).toBe('missing_body');
    expect(
      checkMetaWebhookSignature({
        rawBody,
        signature: sign(body, 's'),
        appSecret: undefined,
      }).reason,
    ).toBe('no_secret');
  });
});

describe('metaWebhookSignatureMode', () => {
  afterEach(() => delete process.env.META_WEBHOOK_SIGNATURE_MODE);

  it('is log unless enforce is set', () => {
    expect(metaWebhookSignatureMode()).toBe('log');
    process.env.META_WEBHOOK_SIGNATURE_MODE = 'anything';
    expect(metaWebhookSignatureMode()).toBe('log');
    process.env.META_WEBHOOK_SIGNATURE_MODE = ' Enforce ';
    expect(metaWebhookSignatureMode()).toBe('enforce');
  });
});

describe('metaWebhookEntryIds', () => {
  it('reads unique entry ids and ignores junk', () => {
    expect(
      metaWebhookEntryIds({
        entry: [{ id: 'P1' }, { id: 123 }, { id: 'P1' }, { id: {} }, {}, null],
      }),
    ).toEqual(['P1', '123']);
    expect(metaWebhookEntryIds({ entry: 'x' })).toEqual([]);
    expect(metaWebhookEntryIds(undefined)).toEqual([]);
  });
});

describe('pickMetaWebhookInstance', () => {
  const row = (id: string, status: string, lastConnectedAt?: string) => ({
    id,
    organizationId: `org-${id}`,
    status,
    lastConnectedAt: lastConnectedAt ? new Date(lastConnectedAt) : null,
    updatedAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  });

  it('returns nothing for no rows and the row itself for one row', () => {
    expect(pickMetaWebhookInstance([])).toEqual({ instance: undefined, others: [] });
    const only = row('a', 'DISCONNECTED');
    expect(pickMetaWebhookInstance([only])).toEqual({ instance: only, others: [] });
  });

  it('prefers a connected row over a newer one that is not connected', () => {
    const connected = row('a', 'CONNECTED', '2026-05-01T00:00:00Z');
    const errored = row('b', 'ERROR', '2026-09-01T00:00:00Z');
    const off = row('c', 'DISCONNECTED', '2026-10-01T00:00:00Z');
    const picked = pickMetaWebhookInstance([off, errored, connected]);
    expect(picked.instance).toBe(connected);
    expect(picked.others).toEqual([errored, off]);
  });

  it('gives the newest connection the event when several are connected', () => {
    const older = row('a', 'CONNECTED', '2026-05-01T00:00:00Z');
    const newer = row('b', 'CONNECTED', '2026-09-01T00:00:00Z');
    const never = row('c', 'CONNECTED');
    expect(pickMetaWebhookInstance([older, never, newer]).instance).toBe(newer);
    expect(pickMetaWebhookInstance([newer, older, never]).instance).toBe(newer);
  });
});
