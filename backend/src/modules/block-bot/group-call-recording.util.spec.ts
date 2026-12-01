import {
  audioSeconds,
  isCallAudio,
  namesRecordingNumber,
  phonesInText,
  spacedPhone,
} from './group-call-recording.util.js';

describe('group call recording util', () => {
  it('reads Indian mobile numbers in the usual spellings', () => {
    expect(phonesInText('9876543210')).toEqual(['9876543210']);
    expect(phonesInText('Customer no: 98765 43210')).toEqual(['9876543210']);
    expect(phonesInText('+91-98765-43210')).toEqual(['9876543210']);
    expect(phonesInText('+91 9876543210 and 09123456789')).toEqual(['9876543210', '9123456789']);
    expect(phonesInText('919876543210')).toEqual(['9876543210']);
    expect(phonesInText('9876543210 9123456789\n9876543210')).toEqual(['9876543210', '9123456789']);
  });

  it('ignores summaries, dates, amounts and landlines', () => {
    expect(phonesInText('7oct Total calls 97, Connected 38, Not connected 59')).toEqual([]);
    expect(phonesInText('date 07-10-2026, amount 125000')).toEqual([]);
    expect(phonesInText('0141 2345678')).toEqual([]);
    expect(phonesInText('12345678901234')).toEqual([]);
    expect(phonesInText('')).toEqual([]);
  });

  it('knows a recording: audio messages and audio files sent as documents', () => {
    expect(isCallAudio({ type: 'audio' })).toBe(true);
    expect(isCallAudio({ type: 'document', mimeType: 'audio/mpeg' })).toBe(true);
    expect(isCallAudio({ type: 'document', mimeType: 'application/octet-stream', fileName: 'Call_9876543210.amr' })).toBe(true);
    expect(isCallAudio({ type: 'document', mimeType: 'application/pdf', fileName: 'quote.pdf' })).toBe(false);
    expect(isCallAudio({ type: 'image' })).toBe(false);
  });

  it('takes a recording number only from a plain text, not a photo caption', () => {
    expect(namesRecordingNumber({ type: 'text' })).toBe(true);
    expect(namesRecordingNumber({ type: 'image' })).toBe(false);
    expect(namesRecordingNumber({ type: 'video' })).toBe(false);
    expect(namesRecordingNumber({ type: 'document' })).toBe(false);
  });

  it('formats and reads small bits', () => {
    expect(spacedPhone('9876543210')).toBe('98765 43210');
    expect(audioSeconds({ message: { audioMessage: { seconds: 95 } } })).toBe(95);
    expect(audioSeconds({})).toBeNull();
  });
});
