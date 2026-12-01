import { EasyStoneLotService } from './easystone-lot.service.js';

const dto = {
  name: 'Statuario',
  type: 'product' as const,
  basePrice: 500,
  pricingType: 'unit' as const,
};
const fields = {
  block_name: 'A12',
  product_name: 'Statuario',
  category_name: 'Marble',
  slab_type_name: 'Slab',
  slab_dimension: '8x4',
  slab_thickness: '18',
  total_slabs: '20',
};
const files = [
  { fileName: 'stone.jpg', mimeType: 'image/jpeg', fileData: 'aGVsbG8=' },
  { fileName: 'stone.mp4', mimeType: 'video/mp4', fileData: 'aGVsbG8=' },
];
function setup(settings: any = {}) {
  const db = {
    db: {
      select: jest.fn(() => ({
        from: () => ({ where: () => ({ limit: async () => [{ settings }] }) }),
      })),
    },
  };
  const easy = {
    addBlockDetails: jest
      .fn()
      .mockResolvedValue({
        ok: true,
        data: { id: 123 },
        messages: 'Saved',
        uploadedImages: [],
      }),
  };
  const sync = { enqueueOrgSync: jest.fn().mockResolvedValue({}) };
  const products = { create: jest.fn().mockResolvedValue({ id: 'local-id' }) };
  const media = {
    uploadMany: jest.fn().mockResolvedValue([]),
    uploadProductMediaBuffer: jest.fn().mockImplementation(async (_o, _p, fileName) => ({ id: `m-${fileName}` })),
    downloadForUpload: jest.fn().mockResolvedValue({
      fileName: 'room.png',
      mimeType: 'image/png',
      buffer: Buffer.from('png-bytes'),
    }),
    getMediaSettings: jest.fn().mockResolvedValue({
      kinds: [{ key: 'installed', label: 'Installed', description: '', scenes: [], aiCanSend: true }],
    }),
  };
  const service = new EasyStoneLotService(
    db as any,
    easy as any,
    sync as any,
    products as any,
    media as any,
  );
  return { service, easy, sync, products, media };
}
const connected = {
  externalIntegrations: {
    productApi: { enabled: true },
    blockBot: {
      enabled: true,
      userId: 10,
      sanctumToken: 'private-test-token',
      baseUrl: 'https://example.test/api',
    },
  },
};
describe('MCP product destination routing', () => {
  it('uploads photos and videos to EasyStone when connected, without creating local stock', async () => {
    const s = setup(connected);
    expect(
      await s.service.createProduct('org', dto, fields, files),
    ).toMatchObject({
      destination: 'easystone',
      externalId: 123,
      syncQueued: true,
    });
    expect(s.easy.addBlockDetails).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 10 }),
      fields,
      files.map((f) => ({
        fileName: f.fileName,
        mimeType: f.mimeType,
        base64: f.fileData,
      })),
    );
    expect(s.products.create).not.toHaveBeenCalled();
    expect(s.media.uploadProductMediaBuffer).not.toHaveBeenCalled();
  });
  it('uses CRM media storage when no integration is enabled', async () => {
    const s = setup();
    expect(
      await s.service.createProduct('org', dto, undefined, files),
    ).toMatchObject({ destination: 'crm', id: 'local-id' });
    // base64 is decoded and stored as a file — the text itself is never saved.
    expect(s.media.uploadProductMediaBuffer).toHaveBeenCalledWith(
      'org',
      'local-id',
      'stone.jpg',
      'image/jpeg',
      Buffer.from('hello'),
      expect.objectContaining({ aiGenerated: false }),
    );
    expect(s.media.uploadProductMediaBuffer).toHaveBeenCalledTimes(2);
    expect(s.easy.addBlockDetails).not.toHaveBeenCalled();
  });
  it('downloads fileUrl files before creating, stores them as files with their photo type', async () => {
    const s = setup();
    const res = await s.service.createProduct('org', { ...dto, metadata: { size: '60x120' } } as any, undefined, [
      { fileUrl: 'https://cdn.example/room.png', kind: 'installed', tags: ['hotel washroom'], aiGenerated: true },
    ]);
    expect(res).toMatchObject({ destination: 'crm', id: 'local-id' });
    expect(s.media.downloadForUpload).toHaveBeenCalledWith('https://cdn.example/room.png', { fileName: undefined, mimeType: undefined });
    expect(s.media.downloadForUpload.mock.invocationCallOrder[0]).toBeLessThan(s.products.create.mock.invocationCallOrder[0]);
    expect(s.products.create).toHaveBeenCalledWith('org', expect.objectContaining({ metadata: { size: '60x120' } }), undefined);
    expect(s.media.uploadProductMediaBuffer).toHaveBeenCalledWith(
      'org',
      'local-id',
      'room.png',
      'image/png',
      Buffer.from('png-bytes'),
      expect.objectContaining({ kind: 'installed', tags: ['hotel washroom'], aiGenerated: true }),
    );
  });
  it('creates nothing when a link fails to download or a photo type is unknown', async () => {
    const s = setup();
    s.media.downloadForUpload.mockRejectedValueOnce(new Error('Could not download'));
    await expect(
      s.service.createProduct('org', dto, undefined, [{ fileUrl: 'https://bad.example/x.jpg' }]),
    ).rejects.toThrow('Could not download');
    await expect(
      s.service.createProduct('org', dto, undefined, [{ ...files[0], kind: 'nope' }]),
    ).rejects.toThrow('Unknown photo type');
    await expect(
      s.service.createProduct('org', dto, undefined, [{ fileName: 'a.jpg' }]),
    ).rejects.toThrow('fileUrl, or fileName + mimeType');
    expect(s.products.create).not.toHaveBeenCalled();
  });
  it('returns the product id and the failed files when a file fails after creation', async () => {
    const s = setup();
    s.media.uploadProductMediaBuffer.mockRejectedValueOnce(new Error('storage down'));
    expect(await s.service.createProduct('org', dto, undefined, files)).toMatchObject({
      productId: 'local-id',
      mediaUploadError: 'stone.jpg: storage down',
    });
    expect(s.products.create).toHaveBeenCalledTimes(1);
  });
  it('refuses a read-only external connection instead of silently creating local stock', async () => {
    const s = setup({
      externalIntegrations: { productApi: { enabled: true } },
    });
    await expect(
      s.service.createProduct('org', dto, fields, files),
    ).rejects.toThrow('read-only');
    expect(s.products.create).not.toHaveBeenCalled();
    expect(await s.service.getUploadSettings('org')).toMatchObject({
      destination: 'easystone',
      writeReady: false,
    });
  });
  it('validates required external fields and media before writing', async () => {
    const s = setup(connected);
    await expect(s.service.createProduct('org', dto, {})).rejects.toThrow(
      'Missing EasyStone fields',
    );
    await expect(
      s.service.createProduct('org', dto, fields, [
        { ...files[0], fileData: '%%%' },
      ]),
    ).rejects.toThrow('Invalid base64');
    expect(s.easy.addBlockDetails).not.toHaveBeenCalled();
  });
  it('reports uncertain external outcomes without falling back or retrying', async () => {
    const s = setup(connected);
    s.easy.addBlockDetails.mockResolvedValue({
      ok: false,
      maybeSaved: true,
      messages: 'Timed out',
    });
    expect(await s.service.createProduct('org', dto, fields)).toMatchObject({
      ok: false,
      maybeSaved: true,
      retrySafe: false,
      destination: 'easystone',
    });
    expect(s.easy.addBlockDetails).toHaveBeenCalledTimes(1);
    expect(s.products.create).not.toHaveBeenCalled();
  });
  it('never exposes write credentials in upload settings', async () => {
    expect(
      JSON.stringify(await setup(connected).service.getUploadSettings('org')),
    ).not.toContain('private-test-token');
  });
});
