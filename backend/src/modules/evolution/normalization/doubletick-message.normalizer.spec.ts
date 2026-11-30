import { DoubletickMessageNormalizer } from './doubletick-message.normalizer.js';

const inbound = (extra: Record<string, any> = {}) => ({
  from: '919876543210',
  to: '15550001111',
  dtMessageId: 'dt-1',
  contact: { name: 'Ramesh' },
  message: { type: 'TEXT', text: 'Rate kya hai?' },
  ...extra,
});

describe('DoubletickMessageNormalizer', () => {
  const normalizer = new DoubletickMessageNormalizer();

  it('maps a plain text message with no referral', () => {
    const [msg] = normalizer.normalize(inbound());
    expect(msg).toMatchObject({
      customerPhone: '919876543210',
      customerName: 'Ramesh',
      type: 'text',
      content: 'Rate kya hai?',
      channel: 'whatsapp',
      mediaSource: 'doubletick',
    });
    expect(msg.referral).toBeNull();
  });

  it('drops the id-less "conversation opened" copy of a message', () => {
    const copy = inbound({ dtMessageId: undefined, conversationOpened: true });
    expect(normalizer.normalize(copy)).toEqual([]);
  });

  it('falls back to metaMessageId when DoubleTick ids are missing', () => {
    const [msg] = normalizer.normalize(
      inbound({ dtMessageId: undefined, metaMessageId: 'wamid.X' }),
    );
    expect(msg.id).toBe('wamid.X');
  });

  it('maps a Click-to-WhatsApp ad referral (top-level, snake_case)', () => {
    const [msg] = normalizer.normalize(
      inbound({
        referral: {
          source_type: 'ad',
          source_id: '120243991187730205',
          source_url: 'https://fb.me/abc',
          ctwa_clid: 'ARBxyz123',
          headline: 'Premium Italian Marble',
          media_type: 'image',
          image_url: 'https://cdn/x.jpg',
        },
      }),
    );
    expect(msg.referral).toMatchObject({
      adId: '120243991187730205',
      adTitle: 'Premium Italian Marble',
      source: 'ad',
      type: 'image',
      ref: 'ARBxyz123',
      photoUrl: 'https://cdn/x.jpg',
    });
    // CAPI reads raw_payload->>'ctwa_clid', so the snake_case key must survive.
    expect(msg.referral?.raw?.ctwa_clid).toBe('ARBxyz123');
  });

  it('reads the click id from referralObject when referral is missing (M0)', () => {
    const [msg] = normalizer.normalize(
      inbound({
        referralObject: { source_type: 'ad', source_id: '120243991187730205', ctwa_clid: 'ARBobj' },
      }),
    );
    expect(msg.referral?.ref).toBe('ARBobj');
    expect(msg.referral?.raw?.ctwa_clid).toBe('ARBobj');
  });

  it("reads the click id from Meta's own webhook envelope (M0)", () => {
    const [msg] = normalizer.normalize(
      inbound({
        entry: [{ changes: [{ value: { messages: [{ referral: { source_type: 'ad', source_id: '120243991187730205', ctwa_clid: 'ARBenv' } }] } }] }],
      }),
    );
    expect(msg.referral?.ref).toBe('ARBenv');
  });

  it('reads a referral nested under message and in camelCase', () => {
    const [msg] = normalizer.normalize(
      inbound({
        message: {
          type: 'TEXT',
          text: 'Hi',
          referral: {
            sourceType: 'ad',
            sourceId: '999',
            ctwaClid: 'CLID999',
          },
        },
      }),
    );
    expect(msg.referral).toMatchObject({
      adId: '999',
      ref: 'CLID999',
      source: 'ad',
    });
    expect(msg.referral?.raw?.ctwa_clid).toBe('CLID999');
  });

  it('ignores a referral object with nothing usable for attribution', () => {
    const [msg] = normalizer.normalize(
      inbound({ referral: { source_type: 'ad' } }),
    );
    expect(msg.referral).toBeNull();
  });
});
