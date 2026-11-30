import { statusReplyContext, statusReplyIntent } from './status-reply.util.js';

describe('statusReplyContext', () => {
  it('finds a reply to our image status', () => {
    const msg = {
      key: { id: 'R1', remoteJid: '919812345678@s.whatsapp.net' },
      message: {
        extendedTextMessage: {
          text: 'Price kya hai?',
          contextInfo: {
            stanzaId: '3EB0STATUS1',
            participant: '919999999999@s.whatsapp.net',
            remoteJid: 'status@broadcast',
            quotedMessage: { imageMessage: { caption: 'Makrana White' } },
          },
        },
      },
    };
    expect(statusReplyContext(msg)).toEqual({
      statusMessageId: '3EB0STATUS1',
      quotedType: 'image',
      quotedCaption: 'Makrana White',
    });
  });

  it('handles a text status quote', () => {
    const msg = {
      message: {
        conversation: 'hi',
        messageContextInfo: {},
        extendedTextMessage: {
          contextInfo: { stanzaId: 'S2', remoteJid: 'status@broadcast', quotedMessage: { conversation: 'Diwali offer' } },
        },
      },
    };
    expect(statusReplyContext(msg)).toEqual({ statusMessageId: 'S2', quotedType: 'text', quotedCaption: 'Diwali offer' });
  });

  it('ignores normal quoted replies and plain messages', () => {
    expect(statusReplyContext({ message: { extendedTextMessage: { contextInfo: { stanzaId: 'X', remoteJid: '91@s.whatsapp.net' } } } })).toBeNull();
    expect(statusReplyContext({ message: { conversation: 'hello' } })).toBeNull();
    expect(statusReplyContext(null)).toBeNull();
  });
});

describe('statusReplyIntent', () => {
  it('spots price asks', () => {
    for (const t of ['Rate?', 'price kya hai', 'kitne ka hai ye', 'Is ka bhav batao', 'रेट बताइए', 'per sq ft kya padega']) {
      expect(statusReplyIntent(t)).toBe('price');
    }
  });
  it('spots interest asks', () => {
    for (const t of ['Available hai?', 'details bhejo', 'mujhe chahiye', 'showroom ka address?', 'सैंपल भेजिए']) {
      expect(statusReplyIntent(t)).toBe('interest');
    }
  });
  it('ignores greetings, emoji and thanks', () => {
    for (const t of ['👍', '👌👌🙂🙂', 'Hi mam', 'nice', 'thank you', 'damage ho gaya', '']) {
      expect(statusReplyIntent(t)).toBeNull();
    }
  });
});
