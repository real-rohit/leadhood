import { twinFootageProblem } from './heygen-twin-footage.util.js';
import { photoAvatarIds, sameTwinName } from './heygen-videos.util.js';

describe('twinFootageProblem', () => {
  it('passes a normal talking-head video', () => {
    expect(twinFootageProblem({ durationSec: 96.6, hasAudio: true, hasVideo: true })).toBeNull();
  });
  it('names the reason HeyGen cannot train from it', () => {
    expect(twinFootageProblem({ durationSec: 96, hasAudio: false, hasVideo: true })).toBe('noSound');
    expect(twinFootageProblem({ durationSec: 96, hasAudio: true, hasVideo: false })).toBe('noVideo');
    expect(twinFootageProblem({ durationSec: 9, hasAudio: true, hasVideo: true })).toBe('length');
    expect(twinFootageProblem({ durationSec: 900, hasAudio: true, hasVideo: true })).toBe('length');
  });
  it('does not block when the length is unknown', () => {
    expect(twinFootageProblem({ durationSec: 0, hasAudio: true, hasVideo: true })).toBeNull();
  });
});

describe('sameTwinName', () => {
  it('matches the name typed in the HeyGen app, ignoring case, spaces and look suffixes', () => {
    expect(sameTwinName('Jatin', 'jatin ')).toBe(true);
    expect(sameTwinName('Jatin -- 3', 'Jatin')).toBe(true);
    expect(sameTwinName('Jatin-2', 'Jatin')).toBe(true);
    expect(sameTwinName('Jatin Avatar', 'Jatin')).toBe(false);
    expect(sameTwinName('', '')).toBe(false);
  });
});

describe('photoAvatarIds on a create_digital_twin answer', () => {
  it('reads the group and look from the HeyGen MCP shape (no data wrapper)', () => {
    const created = {
      avatar_item: { id: 'facd42a3', group_id: 'd4e9d20a', status: 'processing' },
      avatar_group: { id: 'd4e9d20a', consent_status: 'pending' },
    };
    expect(photoAvatarIds(created)).toEqual({ lookId: 'facd42a3', groupId: 'd4e9d20a' });
  });
  it('reads the REST v3 shape (data wrapper)', () => {
    expect(photoAvatarIds({ data: { avatar_item: { id: 'l1' }, avatar_group: { id: 'g1' } } })).toEqual({ lookId: 'l1', groupId: 'g1' });
  });
});
