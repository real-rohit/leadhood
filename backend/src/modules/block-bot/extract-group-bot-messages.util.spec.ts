import { extractGroupBotMessages } from './extract-group-bot-messages.util';

const meta = { organizationId: 'org', instanceDbId: 'inst', providerInstanceId: 'evo' };
const upsert = (key: Record<string, unknown>) => ({
  event: 'messages.upsert',
  data: { key: { remoteJid: '1203630@g.us', id: 'M1', ...key }, message: { conversation: 'hello' } },
});

describe('extractGroupBotMessages sender phone', () => {
  it('reads the number from a phone JID', () => {
    const [m] = extractGroupBotMessages(upsert({ participant: '919928180399@s.whatsapp.net' }), meta);
    expect(m.participantPhone).toBe('919928180399');
  });

  it('reads the number beside a LID sender, never the LID digits', () => {
    const [m] = extractGroupBotMessages(
      upsert({ participant: '49284816892016@lid', participantAlt: '919928180399:12@s.whatsapp.net' }),
      meta,
    );
    expect(m.participantJid).toBe('49284816892016@lid');
    expect(m.participantPhone).toBe('919928180399');
  });

  it('leaves the phone empty for a LID sender without a number', () => {
    const [m] = extractGroupBotMessages(upsert({ participant: '49284816892016@lid' }), meta);
    expect(m.participantPhone).toBe('');
  });
});

describe('extractGroupBotMessages sender missing from key (Evolution puts it in pushName)', () => {
  const withPush = (pushName: string) => ({
    event: 'messages.upsert',
    data: { key: { remoteJid: '1203630@g.us', id: 'M2' }, pushName, message: { conversation: 'Alaska gold' } },
  });

  it('reads bare LID digits in pushName as the sender LID', () => {
    const [m] = extractGroupBotMessages(withPush('236377887264959'), meta);
    expect(m.participantJid).toBe('236377887264959@lid');
    expect(m.participantPhone).toBe('');
  });

  it('reads a full JID in pushName', () => {
    const [m] = extractGroupBotMessages(withPush('34316805492979@lid'), meta);
    expect(m.participantJid).toBe('34316805492979@lid');
  });

  it('still skips a message with a real name and no sender', () => {
    expect(extractGroupBotMessages(withPush('Mohsin SRS'), meta)).toHaveLength(0);
  });
});

describe('extractGroupBotMessages edited posts', () => {
  const edited = (protocolMessage: Record<string, unknown>) => ({
    event: 'messages.upsert',
    data: {
      key: { remoteJid: '1203630@g.us', id: 'E9', participant: '919928180399@s.whatsapp.net' },
      message: { protocolMessage },
    },
  });

  it('an edit carries the new text and the id of the message it replaces', () => {
    const [m] = extractGroupBotMessages(
      edited({ type: 14, key: { id: 'ORIG1' }, editedMessage: { conversation: '11/2549 pcs 40 location Stone Expert' } }),
      meta,
    );
    expect(m.type).toBe('text');
    expect(m.content).toBe('11/2549 pcs 40 location Stone Expert');
    expect(m.editOf).toBe('ORIG1');
  });

  it('an edited photo caption is read too (MESSAGE_EDIT, wrapped message)', () => {
    const [m] = extractGroupBotMessages(
      edited({ type: 'MESSAGE_EDIT', key: { id: 'ORIG2' }, editedMessage: { message: { imageMessage: { caption: '3/2075 A 18mm' } } } }),
      meta,
    );
    expect(m.content).toBe('3/2075 A 18mm');
    expect(m.editOf).toBe('ORIG2');
  });

  it('other protocol messages (a delete) are not edits', () => {
    const out = extractGroupBotMessages(edited({ type: 0, key: { id: 'ORIG3' } }), meta);
    expect(out.every((m) => m.editOf === undefined && m.type === 'other')).toBe(true);
  });

  it('a normal post has no editOf', () => {
    const [m] = extractGroupBotMessages(upsert({ participant: '919928180399@s.whatsapp.net' }), meta);
    expect(m.editOf).toBeUndefined();
  });
});
