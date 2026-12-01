import {
  buildInboxWhatsAppBridgeFields,
  formatWhatsAppDisplayPhone,
  isMetaMessagingWindowClosed,
  planInboxWhatsAppOverride,
  shouldClearInstanceOnSocialWhatsAppRelink,
} from './inbox-social-wa-send.util.js';

describe('inbox-social-wa-send', () => {
  const psid = '1079297861232846';
  const evoPhone = '919537568130';

  describe('toEvolutionCustomerPhone cases via bridge fields', () => {
    it('exposes lead 10-digit phone as Evolution JID and closed Meta window', () => {
      const now = Date.parse('2026-09-05T12:00:00.000Z');
      const fields = buildInboxWhatsAppBridgeFields({
        customerPhone: psid,
        leadPhone: '9537568130',
        extractedData: {},
        lastCustomerChannel: 'instagram',
        lastCustomerMessageAt: '2026-08-23T10:00:00.000Z',
        defaultCountryCode: '91',
        now,
      });
      expect(fields.whatsappReachablePhone).toBe(evoPhone);
      expect(fields.metaWindowClosed).toBe(true);
    });

    it('keeps window open when the last customer IG message is within 24h', () => {
      const now = Date.parse('2026-09-05T12:00:00.000Z');
      const fields = buildInboxWhatsAppBridgeFields({
        customerPhone: psid,
        leadPhone: '9537568130',
        lastCustomerChannel: 'instagram',
        lastCustomerMessageAt: '2026-09-05T01:00:00.000Z',
        defaultCountryCode: '91',
        now,
      });
      expect(fields.metaWindowClosed).toBe(false);
    });
  });

  describe('planInboxWhatsAppOverride', () => {
    it('merges then sends Evolution on PSID + lead phone + WA instance', () => {
      expect(
        planInboxWhatsAppOverride({
          hasExplicitWhatsAppTarget: true,
          customerPhone: psid,
          lastCustomerChannel: 'instagram',
          reachableEvoPhone: evoPhone,
        }),
      ).toEqual({ action: 'bridge', evoPhone });
    });

    it('rejects when the agent picks WhatsApp but the lead has no phone', () => {
      expect(
        planInboxWhatsAppOverride({
          hasExplicitWhatsAppTarget: true,
          customerPhone: psid,
          lastCustomerChannel: 'messenger',
          reachableEvoPhone: null,
        }),
      ).toEqual({ action: 'reject_no_phone' });
    });

    it('does not merge a native WhatsApp thread', () => {
      expect(
        planInboxWhatsAppOverride({
          hasExplicitWhatsAppTarget: true,
          customerPhone: evoPhone,
          lastCustomerChannel: 'whatsapp',
          reachableEvoPhone: evoPhone,
        }),
      ).toEqual({ action: 'none' });
    });

    it('does not switch to WhatsApp when no instance was picked (stay on Meta)', () => {
      expect(
        planInboxWhatsAppOverride({
          hasExplicitWhatsAppTarget: false,
          customerPhone: psid,
          lastCustomerChannel: 'instagram',
          reachableEvoPhone: evoPhone,
        }),
      ).toEqual({ action: 'none' });
    });
  });

  describe('formatWhatsAppDisplayPhone', () => {
    it('formats Indian Evolution JIDs for the window-closed banner', () => {
      expect(formatWhatsAppDisplayPhone(evoPhone)).toBe('+91 9537568130');
    });
  });

  describe('isMetaMessagingWindowClosed', () => {
    it('treats a missing last customer message as closed', () => {
      expect(isMetaMessagingWindowClosed(null)).toBe(true);
    });
  });

  describe('shouldClearInstanceOnSocialWhatsAppRelink', () => {
    it('keeps an explicit Evolution pick', () => {
      expect(
        shouldClearInstanceOnSocialWhatsAppRelink({
          explicitOverride: true,
          targetIsWhatsAppInstance: true,
        }),
      ).toBe(false);
    });

    it('keeps an inferred WhatsApp instance on a merged Meta thread', () => {
      expect(
        shouldClearInstanceOnSocialWhatsAppRelink({
          explicitOverride: false,
          targetIsWhatsAppInstance: true,
        }),
      ).toBe(false);
    });

    it('drops a Messenger/IG page id so Evolution fallback can run', () => {
      expect(
        shouldClearInstanceOnSocialWhatsAppRelink({
          explicitOverride: false,
          targetIsWhatsAppInstance: false,
        }),
      ).toBe(true);
    });
  });
});
