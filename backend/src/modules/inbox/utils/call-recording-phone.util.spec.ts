import {
  phoneFromRecordingFileName,
  phoneFromRecordingFingerprint,
  phonesMatch,
  looksLikeMobileTail,
  truthPhoneFromRecordingMeta,
  unmatchedCallVaultPhone,
  isUnmatchedCallVaultPhone,
} from './call-recording-phone.util.js';

describe('call-recording-phone.util', () => {
  it('extracts phone from canonical filename', () => {
    expect(
      phoneFromRecordingFileName('call_9812516907_20260813_100509.mp3'),
    ).toBe('9812516907');
  });

  it('extracts phone from OEM {phone}-{yyMMddHHmm} filenames', () => {
    expect(phoneFromRecordingFileName('9788950000-2603021118.mp3')).toBe(
      '9788950000',
    );
    expect(phoneFromRecordingFileName('+919059306008-2603021214.mp3')).toBe(
      '9059306008',
    );
    expect(phoneFromRecordingFileName('9896052204-2603021117.mp3')).toBe(
      '9896052204',
    );
    expect(phoneFromRecordingFileName('9788950000_202603021118.mp3')).toBe(
      '9788950000',
    );
  });

  it('does not treat contact-name OEM files as a phone', () => {
    expect(
      phoneFromRecordingFileName('Chari ji Khammam Ab black-2603021132.mp3'),
    ).toBeNull();
  });

  it('ignores timestamp-like digit runs', () => {
    expect(
      phoneFromRecordingFileName('call_2608131004_20260813_100510.mp3'),
    ).toBeNull();
  });

  it('matches last-10 with country code', () => {
    expect(phonesMatch('919829092410', '9829092410')).toBe(true);
    expect(phonesMatch('9812516907', '9829092410')).toBe(false);
  });

  it('detects indian mobile tails', () => {
    expect(looksLikeMobileTail('9812516907')).toBe(true);
    expect(looksLikeMobileTail('2608131004')).toBe(false);
  });

  it('truthPhone prefers original OEM digits over forged canonical name', () => {
    expect(
      truthPhoneFromRecordingMeta({
        fileName: 'call_8460327435_20260906_174900.m4a',
        originalFileName: 'call_9876543210_20260906.m4a',
      }),
    ).toBe('9876543210');
    expect(
      truthPhoneFromRecordingMeta({
        fileName: 'call_9781983609_20260302_111904.mp3',
        originalFileName: '9788950000-2603021118.mp3',
      }),
    ).toBe('9788950000');
  });

  it('extracts phone from recording fingerprints', () => {
    expect(
      phoneFromRecordingFingerprint(
        'sz:123:mt:audio/mpeg:9896052204-2603021117.mp3',
      ),
    ).toBe('9896052204');
  });

  it('builds unmatched-call vault phones without colliding with mobiles', () => {
    const uid = '1d1c002f-9679-4929-8e8f-34dad410f52f';
    expect(unmatchedCallVaultPhone(uid)).toBe(`unmatched:${uid}`);
    expect(isUnmatchedCallVaultPhone(`unmatched:${uid}`)).toBe(true);
    expect(isUnmatchedCallVaultPhone('9812516907')).toBe(false);
    expect(unmatchedCallVaultPhone(uid).length).toBeLessThanOrEqual(50);
  });
});
