import {
  AVATAR_CLIP_STALE_MS,
  avatarClipBusy,
  avatarClipView,
  consentGroupId,
  heygenAspect,
  isAvatarConsentError,
  heygenCreatedVideoId,
  heygenLooks,
  heygenVideoResult,
  parseAvatarClipInput,
  type AvatarClipState,
} from './studio-avatar-clip.util.js';

const state = (over: Partial<AvatarClipState> = {}): AvatarClipState => ({
  status: 'queued',
  source: 'studio',
  startedAt: '2026-11-12T20:00:00.000Z',
  updatedAt: '2026-11-12T20:00:00.000Z',
  ...over,
});

describe('presenter clip input', () => {
  it('takes a Studio presenter with defaults', () => {
    const r = parseAvatarClipInput({ source: 'studio' });
    expect(r).toEqual({
      ok: true,
      value: {
        source: 'studio',
        lookId: null,
        stockId: 'aarav',
        backgroundId: 'studio',
        confirm: false,
        testSeconds: null,
        scenes: null,
      },
    });
  });

  it('needs a HeyGen look id and keeps confirm', () => {
    expect(parseAvatarClipInput({ source: 'heygen' })).toEqual({
      ok: false,
      error: 'Pick a HeyGen presenter (lookId) first.',
    });
    const r = parseAvatarClipInput({
      source: 'heygen',
      lookId: 'Abigail_expressive_2024',
      confirm: true,
    });
    expect(r.ok && r.value).toMatchObject({
      lookId: 'Abigail_expressive_2024',
      confirm: true,
    });
  });

  it('refuses unknown sources, stock ids and backgrounds', () => {
    expect(parseAvatarClipInput({ source: 'x' }).ok).toBe(false);
    expect(
      parseAvatarClipInput({ source: 'studio', stockId: 'nobody' }).ok,
    ).toBe(false);
    expect(
      parseAvatarClipInput({ source: 'studio', backgroundId: 'moon' }).ok,
    ).toBe(false);
    expect(
      parseAvatarClipInput({ source: 'heygen', lookId: '../etc' }).ok,
    ).toBe(false);
  });
});

describe('presenter clip state', () => {
  const t0 = Date.parse('2026-11-12T20:00:00.000Z');
  it('is busy while working and free when done, failed or cut off', () => {
    expect(avatarClipBusy(null)).toBe(false);
    expect(avatarClipBusy(state(), t0 + 1000)).toBe(true);
    expect(avatarClipBusy(state({ status: 'done' }), t0)).toBe(false);
    expect(
      avatarClipBusy(
        state({ status: 'rendering' }),
        t0 + AVATAR_CLIP_STALE_MS + 1,
      ),
    ).toBe(false);
    // Waiting on HeyGen stays busy longer than a local step.
    expect(
      avatarClipBusy(
        state({ status: 'waiting' }),
        t0 + AVATAR_CLIP_STALE_MS + 1,
      ),
    ).toBe(true);
  });

  it('shows a cut-off job as failed, without words or keys', () => {
    const v = avatarClipView(
      state({
        status: 'voicing',
        words: [{ text: 'a', startMs: 0, endMs: 1 }],
        audioKey: 'k',
      }),
      t0 + AVATAR_CLIP_STALE_MS + 1,
    );
    expect(v.status).toBe('failed');
    expect(v.error).toMatch(/cut off/);
    expect(v).not.toHaveProperty('words');
    expect(v).not.toHaveProperty('audioKey');
    expect(avatarClipView(null)).toEqual({ status: 'none' });
  });
});

describe('HeyGen answers', () => {
  it('maps the project shape', () => {
    expect(heygenAspect('16:9')).toBe('16:9');
    expect(heygenAspect('1:1')).toBe('1:1');
    expect(heygenAspect('9:16')).toBe('9:16');
    expect(heygenAspect(null)).toBe('9:16');
  });

  it('spots a HeyGen consent error and the avatar group in it', () => {
    const msg =
      'HeyGen: {"error": true, "message": "Avatar group \'3c28c6ba885d46dab2e9340c71dce589\' requires consent before video generation.", "error_code": "avatar_consent_required"}';
    expect(isAvatarConsentError(msg)).toBe(true);
    expect(consentGroupId(msg)).toBe('3c28c6ba885d46dab2e9340c71dce589');
    expect(isAvatarConsentError('HeyGen: Insufficient credits.')).toBe(false);
    expect(avatarClipView({ ...state({ status: 'failed', error: 'x' }), consentUrl: 'https://app.heygen.com/c/1' }).consentUrl).toBe('https://app.heygen.com/c/1');
  });

  it("gives a look without a voice the voice of its avatar's twin look", () => {
    const looks = heygenLooks(
      {
        data: [
          { id: 'motion_1', group_id: 'g1', avatar_type: 'digital_twin', default_voice_id: null },
          { id: 'photo_1', group_id: 'g1', avatar_type: 'photo_avatar', default_voice_id: 'v_photo' },
          { id: 'twin_1', group_id: 'g1', avatar_type: 'digital_twin', default_voice_id: 'v_twin' },
          { id: 'other', group_id: 'g2' },
        ],
      },
      true,
    );
    expect(looks.map((l) => l.groupId)).toEqual(['g1', 'g1', 'g1', 'g2']);
    expect(looks.map((l) => [l.id, l.voiceId])).toEqual([
      ['motion_1', 'v_twin'],
      ['photo_1', 'v_photo'],
      ['twin_1', 'v_twin'],
      ['other', null],
    ]);
  });

  it('reads looks with pictures, skipping unfinished ones and bad ids', () => {
    const looks = heygenLooks(
      {
        data: [
          {
            id: 'look_1',
            name: 'Anika',
            preview_image_url: 'https://x.test/a.jpg',
            gender: 'female',
          },
          { id: 'look_2', name: 'Ravi', status: 'processing' },
          { id: 'bad id!', name: 'Nope' },
          { look_id: 'look_3', image_url: 'http://insecure.test/x.jpg' },
        ],
      },
      false,
    );
    expect(looks).toEqual([
      {
        id: 'look_1',
        name: 'Anika',
        imageUrl: 'https://x.test/a.jpg',
        videoUrl: null,
        gender: 'female',
        own: false,
        voiceId: null,
        groupId: null,
      },
      {
        id: 'look_3',
        name: 'Presenter',
        imageUrl: null,
        videoUrl: null,
        gender: null,
        own: false,
        voiceId: null,
        groupId: null,
      },
    ]);
  });

  it('reads the created video id and the video state', () => {
    expect(heygenCreatedVideoId({ data: { video_id: 'v123' } })).toBe('v123');
    expect(heygenCreatedVideoId({})).toBeNull();
    expect(heygenVideoResult({ status: 'processing' })).toEqual({
      state: 'working',
    });
    expect(
      heygenVideoResult({
        data: { status: 'completed', video_url: 'https://h.test/v.mp4' },
      }),
    ).toEqual({
      state: 'done',
      url: 'https://h.test/v.mp4',
    });
    expect(
      heygenVideoResult({
        status: 'failed',
        failure_message: 'Audio too long',
      }),
    ).toEqual({
      state: 'failed',
      error: 'Audio too long',
    });
  });
});
