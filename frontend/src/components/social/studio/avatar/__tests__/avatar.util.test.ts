import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { StudioSavedAvatar } from '../../../../../services/video-studio.service';
import {
  avatarAddProblem,
  avatarFileCheck,
  avatarPhotoMime,
  clampLandmarks,
  initialAvatarPick,
  projectAvatarBody,
  splitAvatars,
} from '../avatar.util';

const ME = 'me';
function avatar(over: Partial<StudioSavedAvatar>): StudioSavedAvatar {
  return {
    id: 'a',
    userId: ME,
    userName: 'Me',
    name: 'A',
    kind: 'stock',
    stockId: 'priya',
    landmarks: null,
    mimeType: null,
    sizeBytes: null,
    ready: true,
    isDefault: false,
    canManage: true,
    filePath: null,
    createdAt: '2026-11-01T00:00:00Z',
    ...over,
  };
}

describe('initialAvatarPick', () => {
  const mineDefault = avatar({ id: 'd', isDefault: true });
  const teamOne = avatar({ id: 't', userId: 'other', kind: 'photo', stockId: null, filePath: '/x' });

  it('keeps the video pick while it is there', () => {
    assert.deepEqual(initialAvatarPick({ kind: 'stock', stockId: 'meera' }, [mineDefault], ME), {
      kind: 'stock',
      stockId: 'meera',
    });
    assert.equal(initialAvatarPick({ kind: 'saved', avatarId: 't' }, [mineDefault, teamOne], ME).kind, 'saved');
    const pick = initialAvatarPick({ kind: 'saved', avatarId: 't' }, [mineDefault, teamOne], ME);
    assert.equal(pick.kind === 'saved' && pick.avatar.id, 't');
  });

  it('falls back to my default, then the stock presenter', () => {
    const gone = initialAvatarPick({ kind: 'saved', avatarId: 'deleted' }, [mineDefault, teamOne], ME);
    assert.equal(gone.kind === 'saved' && gone.avatar.id, 'd');
    assert.deepEqual(initialAvatarPick(null, [teamOne], ME), { kind: 'stock', stockId: 'aarav' });
    // A default that is not ready yet is not used.
    assert.deepEqual(initialAvatarPick(null, [avatar({ isDefault: true, ready: false })], ME), {
      kind: 'stock',
      stockId: 'aarav',
    });
  });
});

describe('splitAvatars', () => {
  it('puts my default first, newest next, and only ready team avatars', () => {
    const list = [
      avatar({ id: 'old', createdAt: '2026-10-01T00:00:00Z' }),
      avatar({ id: 'new', createdAt: '2026-11-02T00:00:00Z' }),
      avatar({ id: 'def', isDefault: true, createdAt: '2026-09-01T00:00:00Z' }),
      avatar({ id: 'team', userId: 'x' }),
      avatar({ id: 'teamPending', userId: 'x', ready: false }),
    ];
    const { mine, team } = splitAvatars(list, ME);
    assert.deepEqual(mine.map((a) => a.id), ['def', 'new', 'old']);
    assert.deepEqual(team.map((a) => a.id), ['team']);
  });
});

describe('projectAvatarBody', () => {
  it('sends the saved id over the stock id, or nothing', () => {
    assert.deepEqual(projectAvatarBody({ savedId: 's', stockId: 'aarav' }), { avatarId: 's' });
    assert.deepEqual(projectAvatarBody({ stockId: 'aarav' }), { stockId: 'aarav' });
    assert.equal(projectAvatarBody({}), null);
  });
});

describe('avatarAddProblem (Add an avatar dialog)', () => {
  const selfie = { name: 'download.jpg', type: 'image/jpeg', size: 200_000 };
  const ready = { kind: 'photo' as const, name: 'Me', file: selfie, hasFace: true, consent: true };

  it('lets a named selfie with a marked face and consent save (the prod case)', () => {
    assert.equal(avatarAddProblem(ready), null);
  });

  it('names the first thing still missing instead of a silent grey button', () => {
    assert.equal(avatarAddProblem({ ...ready, name: '   ' }), 'name');
    assert.equal(avatarAddProblem({ ...ready, file: null }), 'file');
    assert.equal(avatarAddProblem({ ...ready, hasFace: false }), 'face');
    assert.equal(avatarAddProblem({ ...ready, consent: false }), 'consent');
    assert.equal(avatarAddProblem({ ...ready, file: { ...selfie, name: 'me.heic', type: 'image/heic' } }), 'fileType');
    assert.equal(avatarAddProblem({ ...ready, file: { ...selfie, size: 11 * 1024 * 1024 } }), 'fileSize');
  });

  it('a stock presenter needs only a name; a 3D model needs no face', () => {
    assert.equal(avatarAddProblem({ kind: 'stock', name: 'Aarav', file: null, hasFace: false, consent: false }), null);
    assert.equal(avatarAddProblem({ kind: 'stock', name: '', file: null, hasFace: false, consent: false }), 'name');
    const vrm = { name: 'me.vrm', type: '', size: 5_000_000 };
    assert.equal(avatarAddProblem({ kind: 'vrm', name: '3D', file: vrm, hasFace: false, consent: true }), null);
    assert.equal(
      avatarAddProblem({ kind: 'vrm', name: '3D', file: { ...vrm, name: 'me.fbx' }, hasFace: false, consent: true }),
      'fileType',
    );
  });
});

describe('avatar files', () => {
  it('reads the photo type from the browser, phone aliases or the extension', () => {
    assert.equal(avatarPhotoMime({ name: 'a.jpg', type: 'image/jpeg' }), 'image/jpeg');
    assert.equal(avatarPhotoMime({ name: 'a.jpg', type: 'image/jpg' }), 'image/jpeg');
    assert.equal(avatarPhotoMime({ name: 'download.jpg', type: '' }), 'image/jpeg');
    assert.equal(avatarPhotoMime({ name: 'a.webp', type: 'application/octet-stream' }), 'image/webp');
    assert.equal(avatarPhotoMime({ name: 'a.heic', type: 'image/heic' }), null);
    assert.equal(avatarPhotoMime({ name: 'a.jpg', type: 'image/heic' }), null);
  });

  it('checks size by kind', () => {
    assert.equal(avatarFileCheck('photo', { name: 'a.png', type: 'image/png', size: 10 * 1024 * 1024 }), null);
    assert.equal(avatarFileCheck('vrm', { name: 'a.vrm', type: '', size: 41 * 1024 * 1024 }), 'fileSize');
    assert.equal(avatarFileCheck('stock', { name: 'x', type: '', size: 1 }), null);
  });
});

describe('clampLandmarks', () => {
  const lm = { leftEye: { x: 100, y: 120 }, rightEye: { x: 160, y: 120 }, mouth: { x: 130, y: 200 }, mouthWidth: 40 };
  it('keeps good points as they are', () => {
    assert.deepEqual(clampLandmarks(lm), lm);
  });
  it('moves points outside the photo onto it and keeps the mouth wider than zero', () => {
    const out = clampLandmarks(
      { ...lm, leftEye: { x: -4, y: 120 }, mouth: { x: 130, y: 900 }, mouthWidth: 0 },
      { width: 400, height: 600 },
    );
    assert.deepEqual(out.leftEye, { x: 0, y: 120 });
    assert.deepEqual(out.mouth, { x: 130, y: 600 });
    assert.ok(out.mouthWidth > 0);
  });
});
