import {
  collectMetaMessagingItems,
  isMetaOutboundMessagingItem,
  isMetaPlatformAutomatedReply,
  META_PAGE_MESSAGING_SUBSCRIBED_FIELDS,
  META_PAGE_SUBSCRIBED_FIELDS_WITHOUT_LEADGEN,
  parseMetaLeadgenChange,
} from './meta-webhook-messaging.util.js';

describe('meta-webhook-messaging.util', () => {
  describe('collectMetaMessagingItems', () => {
    it('merges messaging and standby arrays', () => {
      const items = collectMetaMessagingItems({
        messaging: [{ sender: { id: 'u1' }, message: { text: 'hi' } }],
        standby: [
          {
            sender: { id: 'page' },
            message: { text: 'echo', is_echo: true },
          },
        ],
      });
      expect(items).toHaveLength(2);
      expect(items[1].message.is_echo).toBe(true);
    });

    it('tolerates missing arrays', () => {
      expect(collectMetaMessagingItems({})).toEqual([]);
      expect(collectMetaMessagingItems(null)).toEqual([]);
      expect(
        collectMetaMessagingItems({ messaging: [{ id: 1 }] }),
      ).toHaveLength(1);
    });
  });

  describe('isMetaOutboundMessagingItem', () => {
    it('treats is_echo as outbound even if sender ids drift', () => {
      expect(
        isMetaOutboundMessagingItem(
          {
            sender: { id: 'unknown' },
            recipient: { id: 'user' },
            message: { mid: 'm1', text: 'From Inbox', is_echo: true },
          },
          { pageId: 'page-1' },
        ),
      ).toBe(true);
    });

    it('treats page / IG account sender as outbound', () => {
      expect(
        isMetaOutboundMessagingItem(
          {
            sender: { id: 'page-1' },
            recipient: { id: 'user' },
            message: { mid: 'm1', text: 'hi' },
          },
          { pageId: 'page-1' },
        ),
      ).toBe(true);
      expect(
        isMetaOutboundMessagingItem(
          {
            sender: { id: 'ig-1' },
            recipient: { id: 'user' },
            message: { mid: 'm1', text: 'hi' },
          },
          { pageId: 'page-1', instagramAccountId: 'ig-1' },
        ),
      ).toBe(true);
    });

    it('keeps customer messages inbound', () => {
      expect(
        isMetaOutboundMessagingItem(
          {
            sender: { id: 'user-1' },
            recipient: { id: 'page-1' },
            message: { mid: 'm1', text: 'price?' },
          },
          { pageId: 'page-1', instagramAccountId: 'ig-1' },
        ),
      ).toBe(false);
    });
  });

  describe('isMetaPlatformAutomatedReply', () => {
    it('detects Meta Axon / ai_generated page auto-replies', () => {
      expect(
        isMetaPlatformAutomatedReply({
          sender: { id: 'page-1' },
          recipient: { id: 'user-1' },
          message: {
            mid: 'm1',
            text: 'Welcome',
            is_echo: true,
            app_id: 263902037430900,
            ai_generated: true,
            metadata: '{"source":"axon"}',
          },
        }),
      ).toBe(true);
    });

    it('does not treat a human Page Inbox echo as automated', () => {
      expect(
        isMetaPlatformAutomatedReply({
          sender: { id: 'page-1' },
          recipient: { id: 'user-1' },
          message: {
            mid: 'm2',
            text: 'I will call you',
            is_echo: true,
            app_id: 263902037430900,
          },
        }),
      ).toBe(false);
    });
  });

  describe('META_PAGE_MESSAGING_SUBSCRIBED_FIELDS', () => {
    it('includes message_echoes and standby', () => {
      expect(META_PAGE_MESSAGING_SUBSCRIBED_FIELDS).toContain('message_echoes');
      expect(META_PAGE_MESSAGING_SUBSCRIBED_FIELDS).toContain('standby');
      expect(META_PAGE_MESSAGING_SUBSCRIBED_FIELDS).toContain('messages');
    });

    it('subscribes to lead-form leads, with a fallback list without them', () => {
      expect(META_PAGE_MESSAGING_SUBSCRIBED_FIELDS).toContain('leadgen');
      expect(META_PAGE_SUBSCRIBED_FIELDS_WITHOUT_LEADGEN).not.toContain('leadgen');
      expect(META_PAGE_SUBSCRIBED_FIELDS_WITHOUT_LEADGEN).toHaveLength(META_PAGE_MESSAGING_SUBSCRIBED_FIELDS.length - 1);
    });
  });

  describe('parseMetaLeadgenChange', () => {
    const value = {
      leadgen_id: '444444444444',
      page_id: '111111111111',
      form_id: '222222222222',
      ad_id: '333333333333',
      adgroup_id: '555555555555',
      created_time: 1794391200,
    };

    it('reads the ids and the time of a leadgen change', () => {
      expect(parseMetaLeadgenChange({ field: 'leadgen', value })).toEqual({
        leadgenId: '444444444444',
        pageId: '111111111111',
        formId: '222222222222',
        adId: '333333333333',
        adgroupId: '555555555555',
        createdTime: new Date(1794391200 * 1000),
      });
    });

    it('accepts numeric ids and falls back to the entry page id (organic lead: no ad)', () => {
      expect(parseMetaLeadgenChange({ field: 'leadgen', value: { leadgen_id: 444444444444, form_id: '222222222222' } }, '111111111111')).toEqual({
        leadgenId: '444444444444',
        pageId: '111111111111',
        formId: '222222222222',
        adId: null,
        adgroupId: null,
        createdTime: null,
      });
    });

    it('ignores other fields and broken payloads', () => {
      expect(parseMetaLeadgenChange({ field: 'feed', value })).toBeNull();
      expect(parseMetaLeadgenChange({ field: 'leadgen', value: {} })).toBeNull();
      expect(parseMetaLeadgenChange({ field: 'leadgen', value: { leadgen_id: 'abc; drop' } })).toBeNull();
      expect(parseMetaLeadgenChange({ field: 'leadgen' })).toBeNull();
      expect(parseMetaLeadgenChange(null)).toBeNull();
    });
  });
});
