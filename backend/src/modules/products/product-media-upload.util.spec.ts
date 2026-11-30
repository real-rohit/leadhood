import {
  MAX_PRODUCT_IMAGE_BYTES,
  MAX_PRODUCT_VIDEO_BYTES,
  moveUrlToFront,
  productUploadError,
  productUploadKind,
} from './product-media-upload.util.js';

describe('product media upload util', () => {
  it('classifies by mime type, falling back to the extension', () => {
    expect(productUploadKind('image/jpeg', 'a.jpg')).toBe('image');
    expect(productUploadKind('video/quicktime', 'a.mov')).toBe('video');
    expect(productUploadKind('', 'clip.MOV')).toBe('video');
    expect(productUploadKind('', 'photo.heic')).toBe('image');
    expect(productUploadKind('application/pdf', 'doc.pdf')).toBeNull();
    expect(productUploadKind('', 'script.exe')).toBeNull();
  });

  it('enforces per-kind size limits', () => {
    expect(productUploadError('image', 1000)).toBeNull();
    expect(productUploadError('image', MAX_PRODUCT_IMAGE_BYTES + 1)).toMatch(
      /Photo is larger than 20 MB/,
    );
    expect(productUploadError('video', MAX_PRODUCT_IMAGE_BYTES + 1)).toBeNull();
    expect(productUploadError('video', MAX_PRODUCT_VIDEO_BYTES + 1)).toMatch(
      /Video is larger than 100 MB/,
    );
    expect(productUploadError('image', 0)).toMatch(/empty/);
    expect(productUploadError(null, 10)).toMatch(/Only photos and videos/);
  });

  it('moves the cover photo to the front and ignores unknown URLs', () => {
    expect(moveUrlToFront(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b']);
    expect(moveUrlToFront(['a', 'b'], 'x')).toEqual(['a', 'b']);
  });
});
