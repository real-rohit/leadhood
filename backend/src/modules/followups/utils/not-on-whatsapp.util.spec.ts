import {
  NOT_ON_WHATSAPP_LABEL,
  RECHECK_AFTER_SECONDS,
  checkableNumber,
  clampScanWindowMinutes,
  hasNotOnWhatsappLabel,
  looksLikeNotOnWhatsapp,
  presenceFromCheck,
  recheckKey,
  withNotOnWhatsappLabel,
  withoutNotOnWhatsappLabel,
} from './not-on-whatsapp.util.js';

describe('not-on-whatsapp util', () => {
  it('error text is only a hint: number problems match, window / connection errors do not', () => {
    expect(looksLikeNotOnWhatsapp('Number does not exist on WhatsApp')).toBe(
      true,
    );
    expect(looksLikeNotOnWhatsapp('(#131026) Message undeliverable')).toBe(
      true,
    );
    expect(looksLikeNotOnWhatsapp('Recipient not on WhatsApp (HTTP 422)')).toBe(
      true,
    );
    expect(looksLikeNotOnWhatsapp('24-hour messaging window closed')).toBe(
      false,
    );
    expect(
      looksLikeNotOnWhatsapp('(#131047) Re-engagement message undeliverable'),
    ).toBe(false);
    expect(looksLikeNotOnWhatsapp('No WhatsApp instance configured')).toBe(
      false,
    );
    expect(
      looksLikeNotOnWhatsapp(
        'Message was not handed to WhatsApp. Send it again.',
      ),
    ).toBe(false);
    expect(looksLikeNotOnWhatsapp('Connection Closed')).toBe(false);
    expect(looksLikeNotOnWhatsapp(null)).toBe(false);
  });

  it('builds checkable numbers', () => {
    expect(checkableNumber('98290 12345')).toBe('919829012345');
    expect(checkableNumber('+91 98290-12345')).toBe('919829012345');
    expect(checkableNumber('+971 50 123 4567')).toBe('971501234567');
    expect(checkableNumber('12345')).toBeNull();
    expect(checkableNumber('')).toBeNull();
    expect(checkableNumber(null)).toBeNull();
  });

  it('fixes Indian number formats that would make WhatsApp wrongly answer "no account"', () => {
    expect(checkableNumber('09829012345')).toBe('919829012345');
    expect(checkableNumber('+91 09829012345')).toBe('919829012345');
    expect(checkableNumber('0091 98290 12345')).toBe('919829012345');
    expect(checkableNumber('919829012345')).toBe('919829012345');
  });

  it('skips numbers it cannot check reliably instead of guessing', () => {
    expect(checkableNumber('0141 2345678')).toBeNull(); // Indian landline
    expect(checkableNumber('1412345678')).toBeNull(); // 10 digits, not a mobile
    expect(checkableNumber('9198290123456')).toBeNull(); // 91 + 11 digits, not a real Indian number
    expect(checkableNumber('17841400000000000')).toBeNull(); // Instagram / Messenger PSID
    expect(checkableNumber('email:a@b.com')).toBeNull();
  });

  it('remembers answers per org + number: on WhatsApp for a week, unclear for an hour', () => {
    expect(recheckKey('org1', '919829012345')).toBe(
      'not-on-whatsapp:checked:org1:919829012345',
    );
    expect(RECHECK_AFTER_SECONDS.on_whatsapp).toBe(7 * 24 * 60 * 60);
    expect(RECHECK_AFTER_SECONDS.unknown).toBe(60 * 60);
  });

  it('tags only on an explicit exists:false for the same number', () => {
    const n = '919829012345';
    expect(presenceFromCheck(n, [{ number: n, exists: false }])).toBe(
      'not_on_whatsapp',
    );
    expect(
      presenceFromCheck(n, [
        { number: n, exists: true, jid: `${n}@s.whatsapp.net` },
      ]),
    ).toBe('on_whatsapp');
    // No answer for this number → unknown, never "not on WhatsApp".
    expect(presenceFromCheck(n, [])).toBe('unknown');
    expect(
      presenceFromCheck(n, [{ number: '919999999999', exists: false }]),
    ).toBe('unknown');
    // WhatsApp rewrote the number but the last 10 digits match.
    expect(
      presenceFromCheck(n, [{ number: '9829012345', exists: false }]),
    ).toBe('not_on_whatsapp');
    // Any yes wins over a no.
    expect(
      presenceFromCheck(n, [
        { number: n, exists: false },
        { number: n, exists: true },
      ]),
    ).toBe('on_whatsapp');
  });

  it('adds / removes the label once, any casing', () => {
    expect(withNotOnWhatsappLabel(['Hot Lead'])).toEqual([
      'Hot Lead',
      NOT_ON_WHATSAPP_LABEL,
    ]);
    expect(withNotOnWhatsappLabel(['not in whatsapp'])).toEqual([
      'not in whatsapp',
    ]);
    expect(hasNotOnWhatsappLabel([' Not In WhatsApp '])).toBe(true);
    expect(withoutNotOnWhatsappLabel(['Hot Lead', 'NOT IN WHATSAPP'])).toEqual([
      'Hot Lead',
    ]);
    expect(withNotOnWhatsappLabel(null)).toEqual([NOT_ON_WHATSAPP_LABEL]);
  });

  it('clamps the scan window', () => {
    expect(clampScanWindowMinutes({})).toBe(120);
    expect(clampScanWindowMinutes({ sinceMinutes: 30 })).toBe(30);
    expect(clampScanWindowMinutes({ sinceDays: 7 })).toBe(7 * 24 * 60);
    expect(clampScanWindowMinutes({ sinceDays: 999 })).toBe(180 * 24 * 60);
  });
});
