import { mkdtempSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaService } from './media.service.js';

/** Local disk storage: /api/media/file/<name> finds files in uploads/ and its sub-folders. */
describe('serving a local upload by its file name', () => {
  const cwd = process.cwd();
  // realpath: on macOS the temp folder is a symlink (/var → /private/var) and process.cwd() resolves it.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vq-media-')));
  let media: MediaService;

  beforeAll(() => {
    mkdirSync(join(root, 'uploads/products/org-1/marketing'), {
      recursive: true,
    });
    writeFileSync(join(root, 'uploads/media-old.jpg'), 'old');
    writeFileSync(
      join(root, 'uploads/products/org-1/marketing/1793-abc.png'),
      'new',
    );
    process.chdir(root);
    media = new MediaService({} as any, {} as any, {} as any, {} as any);
  });

  afterAll(() => process.chdir(cwd));

  it('finds a legacy file at the top and a newer one in a sub-folder', async () => {
    expect(await media.getFilePath('media-old.jpg')).toEqual({
      path: join(root, 'uploads/media-old.jpg'),
      mimeType: 'image/jpeg',
    });
    expect(await media.getFilePath('1793-abc.png')).toEqual({
      path: join(root, 'uploads/products/org-1/marketing/1793-abc.png'),
      mimeType: 'image/png',
    });
  });

  it('never leaves the uploads folder', async () => {
    for (const bad of [
      '../package.json',
      '..',
      '.env',
      'products/org-1/marketing/1793-abc.png',
      'missing.jpg',
    ])
      await expect(media.getFilePath(bad)).rejects.toThrow(
        'Requested file not found',
      );
  });
});
