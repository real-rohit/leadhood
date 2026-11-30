import { hydrateMessageMediaForClient } from './media-url.util.js';
import { sentLogoLinksFor, verifySentPhotoToken } from './sent-photo-link.util.js';

const ORG = '11111111-1111-1111-1111-111111111111';
const proxy = (key: string) => `https://api.test/api/storage/media/${key}`;
const tokenOf = (link: string) => link.split('/sent-photo/')[1].split('/')[0];

describe('inbox photos sent with the logo', () => {
  it('shows marked photos through the logo link, others as before', () => {
    const msg = hydrateMessageMediaForClient(
      {
        content: JSON.stringify({
          message: 'Here',
          images: [{ key: `outbound/${ORG}/a.jpg`, caption: 'A' }, { key: `outbound/${ORG}/b.jpg` }],
        }),
        metadata: { logoOrgId: ORG, logoPhotos: [`outbound/${ORG}/a.jpg`] },
      },
      proxy,
      sentLogoLinksFor,
    );
    const images = JSON.parse(msg.content!).images;
    expect(images[0].key).toBeUndefined();
    expect(images[0].caption).toBe('A');
    expect(verifySentPhotoToken(tokenOf(images[0].url))).toMatchObject({ orgId: ORG, key: `outbound/${ORG}/a.jpg` });
    expect(images[1]).toEqual({ key: `outbound/${ORG}/b.jpg`, url: proxy(`outbound/${ORG}/b.jpg`) });
  });

  it('swaps a single-photo message (metadata.storageKey) and keeps one link all day', () => {
    const meta = { storageKey: `products/${ORG}/p/x.jpg`, logoOrgId: ORG, logoPhotos: [`products/${ORG}/p/x.jpg`] };
    const a = hydrateMessageMediaForClient({ content: 'photo', metadata: meta }, proxy, sentLogoLinksFor);
    const b = hydrateMessageMediaForClient({ content: 'photo', metadata: meta }, proxy, sentLogoLinksFor);
    const m = a.metadata as Record<string, unknown>;
    expect(m.storageKey).toBeUndefined();
    expect(String(m.mediaUrl)).toContain('/api/public/sent-photo/');
    expect(m.mediaUrl).toBe((b.metadata as Record<string, unknown>).mediaUrl);
  });

  it('leaves messages without the mark alone', () => {
    const meta = { storageKey: `outbound/${ORG}/c.jpg` };
    const out = hydrateMessageMediaForClient({ content: 'photo', metadata: meta }, proxy, sentLogoLinksFor);
    expect((out.metadata as Record<string, unknown>).mediaUrl).toBe(proxy(`outbound/${ORG}/c.jpg`));
  });
});
