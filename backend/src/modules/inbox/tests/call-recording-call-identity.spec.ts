import { sameRecordingCall } from '../utils/call-recording-call-identity.util.js';

describe('recording duplicate call identity', () => {
  const a = { sourceFingerprint: 'calllog:2:9876543210:1700000000000' };
  it('accepts a retry of the exact call fingerprint', () => {
    expect(sameRecordingCall(a, a)).toBe(true);
  });
  it('rejects a reused filename from another call even on the same number', () => {
    expect(sameRecordingCall(a, { sourceFingerprint: 'calllog:2:9876543210:1700000060000' })).toBe(false);
  });
  it('can identify a growing-file retry despite a changed file fingerprint', () => {
    expect(sameRecordingCall(a, { sourceFingerprint: 'sz:4000:mt:100',
      startedAt: new Date(1700000000000).toISOString(), phone: '+919876543210' })).toBe(true);
  });
  it('does not identify calls from a filename or phone alone', () => {
    expect(sameRecordingCall({ phone: '9876543210' }, { phone: '9876543210' })).toBe(false);
  });
});
