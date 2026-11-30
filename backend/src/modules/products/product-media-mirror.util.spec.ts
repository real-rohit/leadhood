import {
  applyMirrorMap,
  mirrorObjectKey,
  sourceMediaOfProduct,
  urlSetKey,
} from './product-media-mirror.util.js';

describe('product media mirror util', () => {
  it('builds a stable key under the product prefix, keeping known extensions', () => {
    const a = mirrorObjectKey(
      'org',
      'p1',
      'https://easystone.co.in//public/uploads/1.mp4',
    );
    const b = mirrorObjectKey(
      'org',
      'p1',
      'https://easystone.co.in//public/uploads/1.mp4',
    );
    expect(a).toBe(b);
    expect(a).toMatch(/^products\/org\/p1\/[0-9a-f]{40}\.mp4$/);
    expect(mirrorObjectKey('org', 'p1', 'https://x.test/file')).toMatch(
      /\.bin$/,
    );
    expect(mirrorObjectKey('org', 'p1', 'not a url')).toMatch(/\.bin$/);
  });

  it('reads source media from the stored Meili hit, split into images and videos', () => {
    expect(
      sourceMediaOfProduct({
        metadata: {
          image: [{ url: 'https://s/a.jpg' }, { url: 'https://s/b.mp4' }],
        },
      }),
    ).toEqual({ images: ['https://s/a.jpg'], videos: ['https://s/b.mp4'] });
    expect(sourceMediaOfProduct({ metadata: null })).toEqual({
      images: [],
      videos: [],
    });
  });

  it('swaps mirrored URLs and keeps unmirrored ones in order', () => {
    const map = new Map([['https://s/b.jpg', 'https://media/b.jpg']]);
    expect(applyMirrorMap(['https://s/a.jpg', 'https://s/b.jpg'], map)).toEqual(
      ['https://s/a.jpg', 'https://media/b.jpg'],
    );
  });

  it('compares source sets ignoring order', () => {
    expect(urlSetKey(['b', 'a'])).toBe(urlSetKey(['a', 'b']));
  });
});
