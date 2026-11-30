import { createHmac } from 'node:crypto';
import { isValidMetaSignature } from './meta-cloud-signature.util.js';

describe('isValidMetaSignature', () => {
  const secret = 'app-secret';
  // Meta escapes non-ASCII in the body — the check must use the exact bytes.
  const body = Buffer.from(
    '{"object":"whatsapp_business_account","x":"\\u00e9"}',
  );
  const sign = (b: Buffer, s = secret) =>
    `sha256=${createHmac('sha256', s).update(b).digest('hex')}`;

  it('accepts the signature Meta computes over the raw body', () => {
    expect(isValidMetaSignature(body, sign(body), secret)).toBe(true);
  });

  it('rejects a body that was changed', () => {
    expect(
      isValidMetaSignature(Buffer.from(`${body} `), sign(body), secret),
    ).toBe(false);
  });

  it('rejects a signature made with another secret', () => {
    expect(isValidMetaSignature(body, sign(body, 'other'), secret)).toBe(false);
  });

  it('rejects missing header, missing secret, missing body and wrong scheme', () => {
    expect(isValidMetaSignature(body, undefined, secret)).toBe(false);
    expect(isValidMetaSignature(body, sign(body), undefined)).toBe(false);
    expect(isValidMetaSignature(undefined, sign(body), secret)).toBe(false);
    expect(
      isValidMetaSignature(body, sign(body).replace('sha256', 'sha1'), secret),
    ).toBe(false);
    expect(isValidMetaSignature(body, 'sha256=nothex', secret)).toBe(false);
  });
});
