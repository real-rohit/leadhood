import { MessageNormalizer } from './message.normalizer.js';

describe('MessageNormalizer', () => {
  const normalizer = new MessageNormalizer();

  const baseKey = {
    id: '3EB0366A81F5B93951281C',
    fromMe: true,
    remoteJid: '918340219184@s.whatsapp.net',
  };

  it('ingests send.message outbound (Evolution Manager / web)', () => {
    const result = normalizer.normalize({
      event: 'send.message',
      instance: 'inst_priyanka',
      data: {
        key: baseKey,
        source: 'web',
        message: { conversation: 'Hello Sir \nGood Morning' },
        messageTimestamp: 1785995274,
        pushName: 'Você',
      },
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: '3EB0366A81F5B93951281C',
      customerPhone: '918340219184',
      content: 'Hello Sir \nGood Morning',
      fromMe: true,
      providerInstanceId: 'inst_priyanka',
    });
  });

  it('drops the AI footer from our own echoed message', () => {
    const result = normalizer.normalize({
      event: 'messages.upsert',
      instance: 'inst_priyanka',
      data: {
        key: baseKey,
        message: {
          conversation: 'Hello Sir\n\n────────────\n_powered by *ventaiq.si*_',
        },
        messageTimestamp: 1785995274,
      },
    });
    expect(result[0].content).toBe('Hello Sir');
  });

  it('ingests SEND_MESSAGE alias and forces fromMe', () => {
    const result = normalizer.normalize({
      event: 'SEND_MESSAGE',
      instance: 'inst_priyanka',
      data: {
        key: { ...baseKey, fromMe: false },
        message: { conversation: 'ping' },
        messageTimestamp: 1785995274,
      },
    });

    expect(result).toHaveLength(1);
    expect(result[0].fromMe).toBe(true);
  });

  it('still ingests messages.upsert', () => {
    const result = normalizer.normalize({
      event: 'messages.upsert',
      instance: 'inst_priyanka',
      data: {
        key: {
          id: 'A54CA06CDEFA3BA771BA47168C27B8C8',
          fromMe: true,
          remoteJid: '918340219184@s.whatsapp.net',
        },
        message: {
          conversation: 'Sir kuch update ho skta hai',
        },
        messageTimestamp: 1785995334,
      },
    });

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('A54CA06CDEFA3BA771BA47168C27B8C8');
    expect(result[0].fromMe).toBe(true);
  });

  it('uses remoteJidAlt phone when remoteJid is LID', () => {
    const result = normalizer.normalize({
      event: 'messages.upsert',
      instance: 'inst_priyanka',
      data: {
        key: {
          id: 'A54CA06CDEFA3BA771BA47168C27B8C8',
          fromMe: true,
          remoteJid: '255868499149052@lid',
          remoteJidAlt: '918340219184@s.whatsapp.net',
          addressingMode: 'lid',
        },
        message: { conversation: 'LID outbound' },
        messageTimestamp: 1785995301,
      },
    });

    expect(result).toHaveLength(1);
    expect(result[0].customerPhone).toBe('918340219184');
  });

  it('skips a LID message that has no phone number (no chat under LID digits)', () => {
    const result = normalizer.normalize({
      event: 'messages.upsert',
      instance: 'inst_ankit',
      data: {
        key: { id: 'AC0E330FEADD0F4513F5DB8A93D35EF2', fromMe: false, remoteJid: '34316805492979@lid' },
        message: { conversation: 'Hello' },
        messageTimestamp: 1793810000,
      },
    });
    expect(result).toEqual([]);
  });

  it('ignores non-message events', () => {
    expect(
      normalizer.normalize({
        event: 'messages.update',
        instance: 'inst',
        data: { key: baseKey, status: 'DELIVERY_ACK' },
      }),
    ).toEqual([]);
  });

  it('skips group jids', () => {
    expect(
      normalizer.normalize({
        event: 'send.message',
        instance: 'inst',
        data: {
          key: {
            id: 'g1',
            fromMe: true,
            remoteJid: '120363@g.us',
          },
          message: { conversation: 'group hi' },
          messageTimestamp: 1,
        },
      }),
    ).toEqual([]);
  });

  it('extracts group messages separately for admin-group ingest', () => {
    const result = normalizer.normalizeGroups({
      event: 'messages.upsert',
      instance: 'inst',
      data: {
        key: {
          id: 'g1',
          fromMe: false,
          remoteJid: '120363@g.us',
          participant: '919216233380@s.whatsapp.net',
        },
        pushName: 'Priyanka',
        message: { conversation: 'factory visit Tuesday' },
        messageTimestamp: 1,
      },
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'g1',
      groupJid: '120363@g.us',
      participantPhone: '919216233380',
      content: 'factory visit Tuesday',
      fromMe: false,
    });
  });

  it('uses participantAlt when Evolution stores the sender as a LID', () => {
    const result = normalizer.normalizeGroups({
      event: 'messages.upsert',
      instance: 'inst',
      data: {
        message: [
          {
            key: {
              id: 'g2',
              fromMe: false,
              remoteJid: '120363@g.us',
              participant: '52931193778352@lid',
              participantAlt: '919571510000@s.whatsapp.net',
            },
            pushName: 'Ankit Singhal',
            message: { conversation: 'Hi' },
            messageTimestamp: 1,
          },
        ],
      },
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'g2',
      participantPhone: '919571510000',
      participantName: 'Ankit Singhal',
    });
  });

  it('extracts group voice notes as audio for transcription', () => {
    const result = normalizer.normalizeGroups({
      event: 'messages.upsert',
      instance: 'inst',
      data: {
        key: {
          id: 'voice1',
          fromMe: false,
          remoteJid: '120363@g.us',
          participant: '919216233380@s.whatsapp.net',
        },
        pushName: 'Priyanka',
        message: {
          audioMessage: {
            url: 'https://mmg.whatsapp.net/v/voice.enc',
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true,
          },
        },
        messageTimestamp: 1,
      },
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'voice1',
      type: 'audio',
      content: '[audio]',
      mimeType: 'audio/ogg; codecs=opus',
    });
    expect(result[0].rawPayload).toBeTruthy();
  });
});
