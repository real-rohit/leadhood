import {
  keepOrReplaceSecret,
  maskSecret,
  redactChannelSecrets,
  redactChannelSecretsForMcp,
} from './channel-secrets.util.js';

describe('channel-secrets.util', () => {
  const row = {
    id: 'i1',
    appId: '1157964333176519',
    appSecret: 'abcdef0123456789',
    pageAccessToken: 'IGAAlongtokenvalueWXYZ',
    verifyToken: 'verify123',
    status: 'CONNECTED',
  };

  it('masks to the last 4 characters', () => {
    expect(maskSecret('abcdef0123456789')).toBe('••••6789');
    expect(maskSecret('')).toBe('');
    expect(maskSecret(null)).toBe('');
  });

  it('never returns the full secret or token to the web', () => {
    const out = redactChannelSecrets(row);
    expect(JSON.stringify(out)).not.toContain(row.appSecret);
    expect(JSON.stringify(out)).not.toContain(row.pageAccessToken);
    expect(out).toMatchObject({
      id: 'i1',
      appId: row.appId,
      appSecret: '••••6789',
      pageAccessToken: '••••WXYZ',
      verifyToken: 'verify123',
      hasAppSecret: true,
      hasAccessToken: true,
    });
  });

  it('flags missing secrets', () => {
    const out = redactChannelSecrets({ appSecret: null, pageAccessToken: '' });
    expect(out.hasAppSecret).toBe(false);
    expect(out.hasAccessToken).toBe(false);
  });

  it('drops the verify token for MCP', () => {
    const out = redactChannelSecretsForMcp(row);
    expect(out).not.toHaveProperty('verifyToken');
    expect(out.hasVerifyToken).toBe(true);
    expect(JSON.stringify(out)).not.toContain(row.pageAccessToken);
  });

  it('keeps the stored secret when the submitted one is blank or masked', () => {
    expect(keepOrReplaceSecret('', 'stored')).toBe('stored');
    expect(keepOrReplaceSecret(undefined, 'stored')).toBe('stored');
    expect(keepOrReplaceSecret('••••ored', 'stored')).toBe('stored');
    expect(keepOrReplaceSecret('  new  ', 'stored')).toBe('new');
    expect(keepOrReplaceSecret('', undefined)).toBe('');
  });
});
