import {
  isLidJid,
  lidDigits,
  lidPhonePair,
  needsLidPhone,
  phoneJidFromRecords,
} from './evolution-lid.util.js';

describe('evolution-lid.util', () => {
  it('reads LID digits', () => {
    expect(isLidJid('34316805492979@lid')).toBe(true);
    expect(lidDigits('34316805492979@lid')).toBe('34316805492979');
    expect(lidDigits('34316805492979:12@lid')).toBe('34316805492979');
    expect(lidDigits('919252101111@s.whatsapp.net')).toBeNull();
  });

  it('pairs a LID with its phone only when both are present', () => {
    expect(
      lidPhonePair({ remoteJid: '34316805492979@lid', remoteJidAlt: '919799068266@s.whatsapp.net' }),
    ).toEqual({ lid: '34316805492979', phoneJid: '919799068266@s.whatsapp.net' });
    expect(lidPhonePair({ remoteJid: '34316805492979@lid' })).toBeNull();
    expect(lidPhonePair({ remoteJid: '120363@g.us', remoteJidAlt: '919799068266@s.whatsapp.net' })).toBeNull();
  });

  it('flags LID-only keys', () => {
    expect(needsLidPhone({ remoteJid: '34316805492979@lid' })).toBe(true);
    expect(needsLidPhone({ remoteJid: '34316805492979@lid', remoteJidAlt: '919799068266@s.whatsapp.net' })).toBe(false);
    expect(needsLidPhone({ remoteJid: '919799068266@s.whatsapp.net' })).toBe(false);
  });

  it('finds the phone in a chat history', () => {
    expect(
      phoneJidFromRecords([
        { key: { remoteJid: '34316805492979@lid' } },
        { key: { remoteJid: '34316805492979@lid', remoteJidAlt: '919799068266@s.whatsapp.net' } },
      ]),
    ).toBe('919799068266@s.whatsapp.net');
    expect(phoneJidFromRecords([{ key: { remoteJid: '34316805492979@lid' } }])).toBeNull();
    expect(phoneJidFromRecords(null)).toBeNull();
  });
});
