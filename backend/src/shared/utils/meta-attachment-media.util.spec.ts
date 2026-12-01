import {
  bufferLooksLikeHtml,
  extractMetaReelVideoId,
  isHtmlMediaMime,
  isMetaSharePermalink,
  pickMetaAttachmentMediaUrl,
} from './meta-attachment-media.util.js';

describe('meta-attachment-media.util', () => {
  it('detects Instagram reel permalinks', () => {
    expect(
      isMetaSharePermalink('https://www.instagram.com/reel/Db99pgysdOA/'),
    ).toBe(true);
    expect(
      isMetaSharePermalink(
        'https://scontent.cdninstagram.com/v/t50.2886-16/x.mp4?_nc_ht=...',
      ),
    ).toBe(false);
  });

  it('prefers video_url over permalink url', () => {
    expect(
      pickMetaAttachmentMediaUrl({
        type: 'ig_reel',
        payload: {
          url: 'https://www.instagram.com/reel/Db99pgysdOA/',
          video_url: 'https://cdn.example.com/v.mp4',
          reel_video_id: '17981493960026653',
        },
      }),
    ).toBe('https://cdn.example.com/v.mp4');
  });

  it('falls back to permalink when no CDN field exists', () => {
    expect(
      pickMetaAttachmentMediaUrl({
        type: 'ig_reel',
        payload: {
          url: 'https://www.instagram.com/reel/Db99pgysdOA/',
          reel_video_id: '17981493960026653',
        },
      }),
    ).toBe('https://www.instagram.com/reel/Db99pgysdOA/');
  });

  it('extracts reel_video_id from webhook attachment', () => {
    expect(
      extractMetaReelVideoId({
        message: {
          attachments: [
            {
              type: 'ig_reel',
              payload: {
                url: 'https://www.instagram.com/reel/Db99pgysdOA/',
                // Keep as string — Meta IDs exceed JS safe integer range.
                reel_video_id: '17981493960026653',
              },
            },
          ],
        },
      }),
    ).toBe('17981493960026653');
  });

  it('ignores unsafe numeric reel ids that already lost precision', () => {
    expect(
      extractMetaReelVideoId({
        message: {
          attachments: [
            {
              type: 'ig_reel',
              payload: {
                // This literal is already rounded by JS before the call.
                reel_video_id: 17981493960026653,
              },
            },
          ],
        },
      }),
    ).toBeUndefined();
  });

  it('detects html mime and buffers', () => {
    expect(isHtmlMediaMime('text/html; charset=utf-8')).toBe(true);
    expect(isHtmlMediaMime('video/mp4')).toBe(false);
    expect(
      bufferLooksLikeHtml(Buffer.from('<!DOCTYPE html><html><head>')),
    ).toBe(true);
  });
});
