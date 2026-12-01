import { extractDoubletickTemplateHeader } from './doubletick-template-header.util.js';

describe('DoubleTick template header previews', () => {
  it('keeps media from Meta component arrays', () => {
    expect(
      extractDoubletickTemplateHeader({
        components: [
          {
            type: 'HEADER',
            format: 'IMAGE',
            example: { header_handle: ['https://example.com/photo.jpg'] },
          },
        ],
      }),
    ).toMatchObject({
      headerType: 'IMAGE',
      headerMediaUrl: 'https://example.com/photo.jpg',
    });
  });
  it('keeps media from DoubleTick component objects', () => {
    expect(
      extractDoubletickTemplateHeader({
        components: {
          header: {
            format: 'VIDEO',
            example: { link: 'https://example.com/video.mp4' },
          },
        },
      }),
    ).toMatchObject({
      headerType: 'VIDEO',
      headerMediaUrl: 'https://example.com/video.mp4',
    });
  });
  it('does not mistake an opaque sample upload handle for a media URL', () => {
    expect(
      extractDoubletickTemplateHeader({
        components: [
          {
            type: 'HEADER',
            format: 'IMAGE',
            example: { header_handle: ['opaque-upload-handle'] },
          },
        ],
      }).headerMediaUrl,
    ).toBeNull();
  });
  it('keeps editable header text', () => {
    expect(
      extractDoubletickTemplateHeader({
        components: { header: { format: 'TEXT', text: 'Hello {{1}}' } },
      }),
    ).toMatchObject({ headerType: 'TEXT', headerText: 'Hello {{1}}' });
  });
});
