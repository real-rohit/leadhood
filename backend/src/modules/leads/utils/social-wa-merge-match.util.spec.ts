import {
  isFormPhoneTwinMatch,
  phoneLast10,
  phonesMatchLast10,
  resolveCustomerDeclaredPhone,
  resolveSurvivingLeadPhoneAfterMerge,
} from './social-wa-merge-match.util.js';

describe('social-wa-merge-match.util', () => {
  describe('phoneLast10 / phonesMatchLast10', () => {
    it('normalizes to last 10 digits', () => {
      expect(phoneLast10('+91 80027 64771')).toBe('8002764771');
      expect(phoneLast10('918002764771')).toBe('8002764771');
    });

    it('rejects platform sender IDs', () => {
      expect(phoneLast10('27582203461417935')).toBeNull();
    });

    it('matches across formatting', () => {
      expect(phonesMatchLast10('080027 64771', '918002764771')).toBe(true);
      expect(phonesMatchLast10('8002764771', '9852221291')).toBe(false);
    });
  });

  describe('resolveCustomerDeclaredPhone', () => {
    it('prefers extracted form phone over lead.phone', () => {
      expect(
        resolveCustomerDeclaredPhone({
          leadPhone: '9852221291',
          extractedData: { phone: '080027 64771' },
        }),
      ).toBe('8002764771');
    });

    it('falls back to real lead.phone', () => {
      expect(
        resolveCustomerDeclaredPhone({
          leadPhone: '8002764771',
          extractedData: {},
        }),
      ).toBe('8002764771');
    });

    it('ignores PSID on lead.phone', () => {
      expect(
        resolveCustomerDeclaredPhone({
          leadPhone: '27582203461417935',
          extractedData: {},
        }),
      ).toBeNull();
    });
  });

  describe('isFormPhoneTwinMatch', () => {
    it('matches when social form phone equals WA conversation JID', () => {
      expect(
        isFormPhoneTwinMatch({
          socialDeclaredPhone: '8002764771',
          waConversationPhone: '918002764771',
        }),
      ).toBe(true);
    });

    it('matches when both leads share the same declared form phone', () => {
      expect(
        isFormPhoneTwinMatch({
          socialDeclaredPhone: '8002764771',
          waDeclaredPhone: '080027 64771',
          waConversationPhone: '919852221291',
        }),
      ).toBe(true);
    });

    it('rejects name-only style cases with no shared phone evidence', () => {
      expect(
        isFormPhoneTwinMatch({
          socialDeclaredPhone: null,
          waDeclaredPhone: null,
          waConversationPhone: '919852221291',
        }),
      ).toBe(false);
    });

    it('rejects when social form phone differs from WA JID and WA form phone', () => {
      expect(
        isFormPhoneTwinMatch({
          socialDeclaredPhone: '8002764771',
          waDeclaredPhone: '9999999999',
          waConversationPhone: '919852221291',
        }),
      ).toBe(false);
    });
  });

  describe('resolveSurvivingLeadPhoneAfterMerge', () => {
    it('prefers WhatsApp chatting JID over a different form phone', () => {
      expect(
        resolveSurvivingLeadPhoneAfterMerge({
          socialLeadPhone: null,
          socialExtractedData: { phone: '080027 64771' },
          waLeadPhone: '9852221291',
          waConversationPhone: '919852221291',
          mergeTriggerPhone: '8002764771',
        }),
      ).toBe('9852221291');
    });

    it('falls back to WA JID only when no declared phone exists', () => {
      expect(
        resolveSurvivingLeadPhoneAfterMerge({
          socialLeadPhone: null,
          socialExtractedData: {},
          waConversationPhone: '919852221291',
        }),
      ).toBe('9852221291');
    });
  });
});
