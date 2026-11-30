import {
  assertOutboundAllowed,
  OutboundBlockedError,
} from './outbound-guard.util.js';

describe('assertOutboundAllowed', () => {
  it('does nothing when sends are not disabled (production)', () => {
    expect(() => assertOutboundAllowed('919800000001', {})).not.toThrow();
  });

  it('blocks every recipient when disabled with no allowlist', () => {
    const env = { WHATSAPP_SEND_DISABLED: 'true' };
    expect(() => assertOutboundAllowed('919800000001', env)).toThrow(
      OutboundBlockedError,
    );
    expect(() => assertOutboundAllowed('', env)).toThrow(OutboundBlockedError);
    expect(() => assertOutboundAllowed('120363000000@g.us', env)).toThrow(
      OutboundBlockedError,
    );
  });

  it('lets only allow-listed numbers through, in any format', () => {
    const env = {
      WHATSAPP_SEND_DISABLED: '1',
      WHATSAPP_SEND_ALLOWLIST: '+91 96643 07379, 911111111111',
    };
    expect(() => assertOutboundAllowed('919664307379', env)).not.toThrow();
    expect(() =>
      assertOutboundAllowed('919664307379@s.whatsapp.net', env),
    ).not.toThrow();
    expect(() => assertOutboundAllowed('9664307379', env)).not.toThrow();
    expect(() => assertOutboundAllowed('919664307370', env)).toThrow(
      OutboundBlockedError,
    );
  });
});
