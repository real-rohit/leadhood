import {
  avatarFileMime,
  avatarFileProblem,
  cleanAvatarRequest,
  cleanItemPatch,
  cleanLandmarks,
  cleanProjectAvatar,
  defaultFirst,
  nextDefaultId,
  sniffAvatarMime,
} from './studio-avatar.util.js';

const LANDMARKS = {
  leftEye: { x: 100, y: 120 },
  rightEye: { x: 160, y: 120 },
  mouth: { x: 130, y: 200 },
  mouthWidth: 40,
};
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16)]);
const JPEG = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(16)]);
const GLB = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(16)]);

describe('cleanAvatarRequest', () => {
  it('takes a named stock presenter without consent', () => {
    expect(cleanAvatarRequest({ name: '  Aarav   sales ', kind: 'stock', stockId: 'aarav' })).toEqual({
      value: { name: 'Aarav sales', kind: 'stock', stockId: 'aarav', landmarks: null, consent: false },
      error: null,
    });
  });

  it('refuses an unknown stock id, a missing name or kind', () => {
    expect(cleanAvatarRequest({ name: 'x', kind: 'stock', stockId: 'bob' }).error).toMatch(/stock presenters/);
    expect(cleanAvatarRequest({ name: ' ', kind: 'stock', stockId: 'aarav' }).error).toMatch(/name/);
    expect(cleanAvatarRequest({ name: 'x', kind: 'gif' }).error).toMatch(/kind of avatar/);
  });

  it('needs consent for a photo or model, and the face points for a photo', () => {
    expect(cleanAvatarRequest({ name: 'Me', kind: 'photo', landmarks: LANDMARKS }).error).toMatch(/consent/);
    expect(cleanAvatarRequest({ name: 'Me', kind: 'photo', consent: true }).error).toMatch(/eyes/);
    expect(cleanAvatarRequest({ name: 'Me', kind: 'photo', consent: true, landmarks: LANDMARKS }).value).toMatchObject({
      kind: 'photo',
      landmarks: LANDMARKS,
      consent: true,
    });
    expect(cleanAvatarRequest({ name: '3D', kind: 'vrm', consent: true }).value).toMatchObject({
      kind: 'vrm',
      landmarks: null,
    });
  });
});

describe('cleanLandmarks', () => {
  it('keeps numbers in range only', () => {
    expect(cleanLandmarks(LANDMARKS)).toEqual(LANDMARKS);
    expect(cleanLandmarks({ ...LANDMARKS, mouthWidth: 0 })).toBeNull();
    expect(cleanLandmarks({ ...LANDMARKS, leftEye: { x: 'a', y: 2 } })).toBeNull();
    expect(cleanLandmarks({ ...LANDMARKS, leftEye: { x: 30000, y: 2 } })).toBeNull();
    expect(cleanLandmarks({})).toBeNull();
    expect(cleanLandmarks([LANDMARKS])).toBeNull();
  });

  it('moves a point just outside the photo (face at the edge) onto it', () => {
    expect(cleanLandmarks({ ...LANDMARKS, leftEye: { x: -3.26, y: 2 } })?.leftEye).toEqual({ x: 0, y: 2 });
  });
});

describe('avatar files', () => {
  it('accepts photo and model types by kind', () => {
    expect(avatarFileMime('photo', 'image/png; charset=binary')).toBe('image/png');
    expect(avatarFileMime('photo', 'model/gltf-binary')).toBeNull();
    expect(avatarFileMime('vrm', 'application/octet-stream')).toBe('application/octet-stream');
    expect(avatarFileMime('stock', 'image/png')).toBeNull();
  });

  it('takes the names phones give JPEG and PNG', () => {
    expect(avatarFileMime('photo', 'image/jpg')).toBe('image/jpeg');
    expect(avatarFileMime('photo', 'IMAGE/PJPEG')).toBe('image/jpeg');
    expect(avatarFileMime('photo', 'image/x-png')).toBe('image/png');
    expect(avatarFileMime('photo', 'image/heic')).toBeNull();
  });

  it('reads the real type from the first bytes', () => {
    const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)]);
    expect(sniffAvatarMime('photo', JPEG)).toBe('image/jpeg');
    expect(sniffAvatarMime('photo', PNG)).toBe('image/png');
    expect(sniffAvatarMime('photo', WEBP)).toBe('image/webp');
    expect(sniffAvatarMime('photo', GLB)).toBeNull();
    expect(sniffAvatarMime('vrm', GLB)).toBe('model/gltf-binary');
    expect(sniffAvatarMime('vrm', PNG)).toBeNull();
    expect(sniffAvatarMime('photo', 'not a buffer')).toBeNull();
    expect(sniffAvatarMime('stock', PNG)).toBeNull();
  });

  it('checks the file signature and size', () => {
    expect(avatarFileProblem('photo', PNG, 'image/png')).toBeNull();
    expect(avatarFileProblem('photo', JPEG, 'image/jpeg')).toBeNull();
    expect(avatarFileProblem('photo', GLB, 'image/png')).toMatch(/not a PNG/);
    expect(avatarFileProblem('vrm', GLB, 'model/gltf-binary')).toBeNull();
    expect(avatarFileProblem('vrm', PNG, 'model/gltf-binary')).toMatch(/VRM/);
    expect(avatarFileProblem('photo', Buffer.alloc(0), 'image/png')).toMatch(/did not arrive/);
    expect(avatarFileProblem('photo', PNG, null)).toMatch(/PNG, JPEG or WebP photo/);
    expect(avatarFileProblem('vrm', GLB, null)).toMatch(/\.vrm model/);
    expect(avatarFileProblem('photo', Buffer.alloc(11 * 1024 * 1024), 'image/png')).toBe('The photo is too big. Choose a photo of 10 MB or less.');
    expect(avatarFileProblem('vrm', Buffer.alloc(41 * 1024 * 1024), 'model/gltf-binary')).toMatch(/model is too big/);
    expect(avatarFileProblem('stock', PNG, 'image/png')).toMatch(/no file/);
  });
});

describe('cleanProjectAvatar', () => {
  const ID = '22222222-2222-4222-8222-222222222222';
  it('takes a stock id or a saved avatar id, never both', () => {
    expect(cleanProjectAvatar({ stockId: 'meera' })).toEqual({
      value: { kind: 'stock', stockId: 'meera' },
      error: null,
    });
    expect(cleanProjectAvatar({ avatarId: ID })).toEqual({
      value: { kind: 'saved', avatarId: ID },
      error: null,
    });
    expect(cleanProjectAvatar({ stockId: 'meera', avatarId: ID }).error).toMatch(/only one/);
    expect(cleanProjectAvatar({}).error).toMatch(/Pick an avatar/);
    expect(cleanProjectAvatar({ stockId: 'nobody' }).error).toMatch(/stock presenters/);
    expect(cleanProjectAvatar({ avatarId: 'x' }).error).toMatch(/not found/);
  });

  it('null clears the choice', () => {
    expect(cleanProjectAvatar(null)).toEqual({ value: null, error: null });
  });
});

describe('cleanItemPatch', () => {
  it('renames and / or sets the default; false is not a request', () => {
    expect(cleanItemPatch({ name: '  New  name ' })).toEqual({ value: { name: 'New name' }, error: null });
    expect(cleanItemPatch({ isDefault: true })).toEqual({ value: { isDefault: true }, error: null });
    expect(cleanItemPatch({ isDefault: false }).error).toMatch(/another one/);
    expect(cleanItemPatch({ name: '' }).error).toMatch(/empty/);
    expect(cleanItemPatch({}).error).toMatch(/new name/);
  });
});

describe('defaults', () => {
  const rows = [
    { id: 'a', isDefault: false, createdAt: '2026-01-01', usable: true },
    { id: 'b', isDefault: true, createdAt: '2026-01-02', usable: true },
    { id: 'c', isDefault: false, createdAt: '2026-01-03', usable: true },
    { id: 'd', isDefault: false, createdAt: '2026-01-04', usable: false },
  ];

  it('keeps the marked default, else picks the newest usable row', () => {
    expect(nextDefaultId(rows)).toBe('b');
    expect(nextDefaultId(rows, 'b')).toBe('c');
    expect(nextDefaultId(rows.map((r) => ({ ...r, isDefault: false })))).toBe('c');
    expect(nextDefaultId([rows[3]])).toBeNull();
    expect(nextDefaultId([])).toBeNull();
  });

  it('lists the default first, then newest first', () => {
    expect(defaultFirst(rows).map((r) => r.id)).toEqual(['b', 'd', 'c', 'a']);
  });
});
