import {
  avatarTrainingState,
  checkPhotoAvatar,
  imageSize,
  photoAvatarIds,
} from './heygen-videos.util.js';

/** A minimal PNG header with the given size (enough for the IHDR read). */
function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

/** A JPEG with an APP0 segment and then a SOF0 frame of the given size. */
function jpeg(width: number, height: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...Buffer.from('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const sof = Buffer.alloc(19);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.alloc(8)]);
}

describe('photo avatar util', () => {
  it('reads PNG and JPEG sizes', () => {
    expect(imageSize(png(1200, 1600))).toEqual({ mime: 'image/png', width: 1200, height: 1600 });
    expect(imageSize(jpeg(800, 1000))).toEqual({ mime: 'image/jpeg', width: 800, height: 1000 });
    expect(imageSize(Buffer.from('GIF89a................................'))).toBeNull();
  });

  it('accepts a good portrait and flags a soft one', () => {
    expect(checkPhotoAvatar(png(1200, 1600))).toMatchObject({ mime: 'image/png', ext: 'png', sharp: true });
    expect(checkPhotoAvatar(jpeg(600, 900))).toMatchObject({ mime: 'image/jpeg', ext: 'jpg', sharp: false, enlarge: false });
    // A WhatsApp-forwarded portrait is enlarged on upload, not refused.
    expect(checkPhotoAvatar(jpeg(355, 634))).toMatchObject({ width: 355, height: 634, enlarge: true });
  });

  it('refuses missing, tiny, huge or non-image files', () => {
    expect(checkPhotoAvatar(null)).toEqual({ error: 'Upload the photo first' });
    expect(checkPhotoAvatar(png(200, 400))).toHaveProperty('error');
    expect(checkPhotoAvatar(Buffer.alloc(11 * 1024 * 1024))).toEqual({ error: 'The photo must be under 10 MB' });
    expect(checkPhotoAvatar(Buffer.from('hello world, this is not an image'))).toEqual({
      error: 'Upload a JPEG or PNG photo',
    });
  });

  it('maps HeyGen training states', () => {
    expect(avatarTrainingState('completed')).toBe('completed');
    expect(avatarTrainingState('moderation_failed')).toBe('failed');
    expect(avatarTrainingState('pending_consent')).toBe('pending_consent');
    expect(avatarTrainingState('processing')).toBe('processing');
    expect(avatarTrainingState(undefined)).toBe('processing');
  });

  it('finds look and group ids in the v3 answer and older shapes', () => {
    expect(photoAvatarIds({ data: { avatar_item: { id: 'look1' }, avatar_group: { id: 'grp1' } } })).toEqual({
      lookId: 'look1',
      groupId: 'grp1',
    });
    expect(photoAvatarIds({ look_ids: ['l2'], avatar_group_id: 'g2' })).toEqual({ lookId: 'l2', groupId: 'g2' });
    expect(photoAvatarIds({})).toEqual({ lookId: null, groupId: null });
  });
});
