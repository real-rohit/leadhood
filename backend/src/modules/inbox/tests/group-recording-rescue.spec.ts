import { customerPhoneTail, findAudioFile } from '../services/group-recording-rescue.service.js';

describe('group recording rescue: old form entries', () => {
  it('reads the lead-linked phone question first', () => {
    const snapshot = [
      { key: 'agent_no', type: 'phone' },
      { key: 'customer_no', type: 'phone', linkToLead: true },
    ];
    expect(customerPhoneTail({ agent_no: '9000000001', customer_no: '+91 98765 43210' }, snapshot)).toBe('9876543210');
  });

  it('falls back to the first phone answer with a full number', () => {
    const snapshot = [
      { key: 'a', type: 'phone' },
      { key: 'b', type: 'phone' },
    ];
    expect(customerPhoneTail({ a: '12345', b: '919876543210' }, snapshot)).toBe('9876543210');
    expect(customerPhoneTail({ a: '' }, snapshot)).toBeNull();
  });

  it('finds the audio file among the answers', () => {
    const audio = { storageKey: 'k/rec.ogg', mimeType: 'audio/ogg', fileName: 'rec.ogg' };
    expect(findAudioFile({ photo: [{ mimeType: 'image/jpeg' }], rec: [audio] })).toBe(audio);
    expect(findAudioFile({ photo: [{ mimeType: 'image/jpeg' }] })).toBeNull();
  });
});
