import sharp from 'sharp';
import { SentPhotoLogoService } from './sent-photo-logo.service.js';

const ORG = '11111111-1111-1111-1111-111111111111';
const png = (w: number, h: number, rgb: [number, number, number]) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } })
    .jpeg()
    .toBuffer();
const pixel = async (img: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(img).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
};

async function setup(onSentPhotos: boolean) {
  const photo = await png(400, 300, [255, 255, 255]);
  const logo = await sharp({ create: { width: 100, height: 50, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } })
    .png()
    .toBuffer();
  const files: Record<string, { buffer: Buffer; mimeType: string }> = {
    [`outbound/${ORG}/chat.jpg`]: { buffer: photo, mimeType: 'image/jpeg' },
    [`products/${ORG}/logo.png`]: { buffer: logo, mimeType: 'image/png' },
    [`outbound/other-org/chat.jpg`]: { buffer: photo, mimeType: 'image/jpeg' },
  };
  const settings = {
    productMedia: { watermark: { onSentPhotos, opacity: 100, position: 'bottom-right', margin: 'small', sizePct: 25 } },
    businessProfile: { logoUrl: `products/${ORG}/logo.png` },
  };
  const db = { db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ settings }] }) }) }) } };
  const storage = {
    ownedStorageKey: (key?: string | null, url?: string | null) => key || (url && !/^https?:/.test(url) ? url : null),
    readObject: async (key: string) => files[key] || null,
  };
  return { service: new SentPhotoLogoService(db as any, storage as any), photo };
}

describe('SentPhotoLogoService', () => {
  it('puts the logo on photo bytes when the setting is on', async () => {
    const { service, photo } = await setup(true);
    const out = await service.stampForSend(ORG, { key: `outbound/${ORG}/chat.jpg` });
    expect(out?.mimeType).toBe('image/jpeg');
    const stamped = Buffer.from(out!.base64, 'base64');
    const [r, g, b] = await pixel(stamped, 390, 290);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeLessThan(60);
    expect(b).toBeLessThan(60);
    // Top-left untouched; the stored photo itself is never changed.
    expect(await pixel(stamped, 5, 5)).toEqual(await pixel(photo, 5, 5));
  });

  it('sends the original when the setting is off or there is no org', async () => {
    const { service } = await setup(false);
    expect(await service.stampForSend(ORG, { key: `outbound/${ORG}/chat.jpg` })).toBeNull();
    expect(await service.linkForSend(ORG, { key: `outbound/${ORG}/chat.jpg` })).toBeNull();
    const on = await setup(true);
    expect(await on.service.stampForSend(null, { key: `outbound/${ORG}/chat.jpg` })).toBeNull();
  });

  it('serves a stamped photo from a signed link and rejects changed links', async () => {
    const { service } = await setup(true);
    const link = await service.linkForSend(ORG, { key: `outbound/${ORG}/chat.jpg` });
    expect(link).toMatch(/\/api\/public\/sent-photo\/[^/]+\/photo\.jpg$/);
    const token = link!.split('/sent-photo/')[1].split('/')[0];
    const served = await service.servePhoto(token);
    expect((await pixel(served!.buffer, 390, 290))[0]).toBeGreaterThan(200);
    expect((await pixel(served!.buffer, 390, 290))[1]).toBeLessThan(60);

    const [body, sig] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), key: 'outbound/other-org/chat.jpg' }),
    ).toString('base64url');
    expect(await service.servePhoto(`${forged}.${sig}`)).toBeNull();
    // A changed signature (its first character swapped for a different one) is refused.
    const otherFirst = sig[0] === 'x' ? 'y' : 'x';
    expect(await service.servePhoto(`${body}.${otherFirst}${sig.slice(1)}`)).toBeNull();
  });

  it('leaves GIFs and videos alone', async () => {
    const { service } = await setup(true);
    expect(await service.linkForSend(ORG, { key: `outbound/${ORG}/funny.gif` })).toBeNull();
    expect(await service.linkForSend(ORG, { url: 'https://example.com/clip.mp4' })).toBeNull();
  });
});
