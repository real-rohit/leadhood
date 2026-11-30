import {
  instagramGraphBase,
  instagramMePath,
  buildTokenHealth,
  graphApiErrorMessage,
  isInstagramTokenInvalidError,
  isInstagramTokenTooNewError,
} from './instagram-token.util.js';

describe('instagram-token.util', () => {
  it('detects Meta session-expired errors', () => {
    expect(
      isInstagramTokenInvalidError(
        'Error validating access token: Session has expired on Sunday, 09-Aug-26',
      ),
    ).toBe(true);
    expect(isInstagramTokenInvalidError('24-hour messaging window closed')).toBe(
      false,
    );
  });

  it('detects tokens that are too new to refresh', () => {
    expect(
      isInstagramTokenTooNewError(
        'The access token does not meet the minimum age',
      ),
    ).toBe(true);
  });

  it('reads Graph API nested error messages', () => {
    expect(
      graphApiErrorMessage({
        response: {
          data: { error: { message: 'Session has expired' } },
        },
      }),
    ).toBe('Session has expired');
  });

  it('marks health expired / expiring / ok from metadata', () => {
    const now = new Date('2026-08-27T08:00:00.000Z');
    expect(
      buildTokenHealth({
        status: 'CONNECTED',
        metadata: { tokenExpiresAt: '2026-08-20T00:00:00.000Z' },
        now,
      }).state,
    ).toBe('expired');
    expect(
      buildTokenHealth({
        status: 'CONNECTED',
        metadata: { tokenExpiresAt: '2026-08-30T00:00:00.000Z' },
        now,
      }).state,
    ).toBe('expiring');
    expect(
      buildTokenHealth({
        status: 'CONNECTED',
        metadata: { tokenExpiresAt: '2026-10-26T00:00:00.000Z' },
        now,
      }).state,
    ).toBe('ok');
    expect(
      buildTokenHealth({
        status: 'ERROR',
        metadata: {
          tokenRefreshError: 'Error validating access token: Session has expired',
        },
        now,
      }).state,
    ).toBe('invalid');
  });
});

describe('Instagram graph host by token type', () => {
  it('sends Instagram-login tokens to graph.instagram.com', () => {
    expect(instagramGraphBase('IGAAabc', 'v21.0')).toBe(
      'https://graph.instagram.com/v21.0',
    );
    expect(instagramMePath('IGAAabc', '1784')).toBe('/me');
  });

  it('sends Facebook Page tokens to graph.facebook.com and uses the account id', () => {
    expect(instagramGraphBase('EAAGpage', 'v21.0')).toBe(
      'https://graph.facebook.com/v21.0',
    );
    expect(instagramMePath('EAAGpage', '1784')).toBe('/1784');
    expect(instagramMePath('EAAGpage', null)).toBe('/me');
  });
});
