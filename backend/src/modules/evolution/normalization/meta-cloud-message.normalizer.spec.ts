import {
  MetaCloudMessageNormalizer,
  metaCloudMediaId,
} from './meta-cloud-message.normalizer.js';

const value = (messages: any[], contacts: any[] = []) => ({
  messaging_product: 'whatsapp',
  metadata: {
    display_phone_number: '15550001111',
    phone_number_id: '1234567890',
  },
  contacts,
  messages,
});

describe('MetaCloudMessageNormalizer', () => {
  const normalizer = new MetaCloudMessageNormalizer();

  it('maps a text message with the sender profile name and timestamp', () => {
    const [msg] = normalizer.normalize(
      value(
        [
          {
            from: '919876543210',
            id: 'wamid.A',
            timestamp: '1760500000',
            type: 'text',
            text: { body: 'Rate kya hai?' },
          },
        ],
        [{ wa_id: '919876543210', profile: { name: 'Ramesh' } }],
      ),
    );
    expect(msg).toMatchObject({
      id: 'wamid.A',
      providerInstanceId: '1234567890',
      customerPhone: '919876543210',
      customerName: 'Ramesh',
      type: 'text',
      content: 'Rate kya hai?',
      fromMe: false,
      channel: 'whatsapp',
      mediaSource: 'meta_cloud',
    });
    expect(msg.timestamp.getTime()).toBe(1760500000 * 1000);
  });

  it('keeps media id in rawPayload and maps document name/mime', () => {
    const raw = {
      from: '91999',
      id: 'wamid.B',
      timestamp: '1760500001',
      type: 'document',
      document: {
        id: 'MEDIA1',
        filename: 'quote.pdf',
        mime_type: 'application/pdf',
      },
    };
    const [msg] = normalizer.normalize(value([raw]));
    expect(msg).toMatchObject({
      type: 'document',
      fileName: 'quote.pdf',
      mimeType: 'application/pdf',
      content: 'quote.pdf',
    });
    expect(metaCloudMediaId(msg.rawPayload)).toBe('MEDIA1');
  });

  it('turns button and interactive replies into text', () => {
    const out = normalizer.normalize(
      value([
        {
          from: '91',
          id: 'w1',
          timestamp: '1',
          type: 'button',
          button: { text: 'Haan', payload: 'YES' },
        },
        {
          from: '91',
          id: 'w2',
          timestamp: '1',
          type: 'interactive',
          interactive: {
            type: 'list_reply',
            list_reply: { id: 'l1', title: 'Italian marble' },
          },
        },
      ]),
    );
    expect(out.map((m) => m.content)).toEqual(['Haan', 'Italian marble']);
    expect(out.every((m) => m.type === 'text')).toBe(true);
  });

  it('links replies to the quoted message', () => {
    const [msg] = normalizer.normalize(
      value([
        {
          from: '91',
          id: 'w3',
          timestamp: '1',
          type: 'text',
          text: { body: 'ok' },
          context: { from: '1555', id: 'wamid.PARENT' },
        },
      ]),
    );
    expect(msg.parentMessageId).toBe('wamid.PARENT');
    expect(msg.replyContextMessageIds).toEqual(['wamid.PARENT']);
  });

  it('skips reactions / system messages and empty payloads', () => {
    expect(
      normalizer.normalize(
        value([
          {
            from: '91',
            id: 'r1',
            timestamp: '1',
            type: 'reaction',
            reaction: { emoji: '👍' },
          },
          { from: '91', id: 's1', timestamp: '1', type: 'system', system: {} },
        ]),
      ),
    ).toEqual([]);
    expect(normalizer.normalize({})).toEqual([]);
    expect(
      normalizer.normalize({ metadata: { phone_number_id: '1' } }),
    ).toEqual([]);
  });

  it('maps a Click-to-WhatsApp ad referral for the Ad ROI funnel', () => {
    const [msg] = normalizer.normalize(
      value([
        {
          from: '91',
          id: 'w4',
          timestamp: '1',
          type: 'text',
          text: { body: 'Hi' },
          referral: {
            source_type: 'ad',
            source_id: 'AD123',
            headline: 'Marble sale',
            ctwa_clid: 'CLID',
          },
        },
      ]),
    );
    expect(msg.referral).toMatchObject({
      adId: 'AD123',
      adTitle: 'Marble sale',
      source: 'ad',
      ref: 'CLID',
    });
  });
});
