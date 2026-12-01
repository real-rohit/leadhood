import { queueJobId } from './job-id.util.js';

describe('queueJobId', () => {
  it('never contains ":"', () => {
    expect(queueJobId('msg', 'org-1', 'm_ab:cd:ef')).toBe('msg-org-1-m_ab_cd_ef');
    expect(queueJobId('media', 'x')).toBe('media-x');
  });
});
