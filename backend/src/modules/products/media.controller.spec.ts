import { BadRequestException } from '@nestjs/common';
import { MediaController } from './media.controller';

describe('MediaController.uploadFile (raw bytes upload)', () => {
  function setup() {
    const mediaService = {
      uploadProductMediaBuffer: jest
        .fn()
        .mockResolvedValue({ kind: 'application', url: '/u/1.jpg' }),
    };
    const products = { recordChange: jest.fn().mockResolvedValue(undefined) };
    const ctrl = new MediaController(
      mediaService as any,
      {} as any,
      products as any,
    );
    return { ctrl, mediaService, products };
  }

  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

  it('stores the body bytes with the labels from the query', async () => {
    const { ctrl, mediaService, products } = setup();
    await ctrl.uploadFile(
      'org-1',
      'user-1',
      'web',
      'p1',
      'stairs.jpg',
      'image/jpeg',
      'application',
      ['stairs', 'indoor'],
      'Main stair',
      'true',
      bytes,
    );
    expect(mediaService.uploadProductMediaBuffer).toHaveBeenCalledWith(
      'org-1',
      'p1',
      'stairs.jpg',
      'image/jpeg',
      bytes,
      {
        kind: 'application',
        tags: ['stairs', 'indoor'],
        caption: 'Main stair',
        aiGenerated: true,
      },
    );
    expect(products.recordChange).toHaveBeenCalledWith(
      'org-1',
      'p1',
      expect.anything(),
      'photo_added',
      { kind: 'application', fileName: 'stairs.jpg' },
    );
  });

  it('turns a single tag into a list and leaves missing labels empty', async () => {
    const { ctrl, mediaService } = setup();
    await ctrl.uploadFile(
      'org-1',
      'user-1',
      undefined,
      'p1',
      'a.png',
      'image/png',
      undefined,
      'stairs',
      undefined,
      undefined,
      bytes,
    );
    expect(mediaService.uploadProductMediaBuffer.mock.calls[0][5]).toEqual({
      kind: undefined,
      tags: ['stairs'],
      caption: undefined,
      aiGenerated: false,
    });
  });

  it('rejects a request without file bytes or details', async () => {
    const { ctrl, mediaService } = setup();
    const call = (body: unknown, productId = 'p1') =>
      ctrl.uploadFile(
        'org-1',
        'user-1',
        undefined,
        productId,
        'a.png',
        'image/png',
        undefined,
        undefined,
        undefined,
        undefined,
        body,
      );
    await expect(call({ fileData: 'abc' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(call(Buffer.alloc(0))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(call(bytes, '')).rejects.toBeInstanceOf(BadRequestException);
    expect(mediaService.uploadProductMediaBuffer).not.toHaveBeenCalled();
  });
});
