import { fileNamePhone } from './call-recordings-report.service.js';

describe('fileNamePhone', () => {
  it('reads the number from phone recording file names', () => {
    expect(fileNamePhone('call_7206244478_20261124_110257.mp3')).toBe('7206244478');
    expect(fileNamePhone('9038278385-2611241111.mp3')).toBe('9038278385');
    expect(fileNamePhone('+919038278385_x.m4a')).toBe('+919038278385');
  });

  it('ignores dates and names without a number', () => {
    expect(fileNamePhone('Recording_20261124_110257.mp3')).toBeNull();
    expect(fileNamePhone(null)).toBeNull();
  });
});
