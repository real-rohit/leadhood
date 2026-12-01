import { BadRequestException } from '@nestjs/common';
import { MarketingMaterialsService } from './marketing-materials.service.js';

function makeService(rows: any[] = []) {
  const service = Object.create(
    MarketingMaterialsService.prototype,
  ) as MarketingMaterialsService;
  const chain: any = {
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: jest.fn().mockResolvedValue(rows),
  };
  const inserted: any[] = [];
  (service as any).db = {
    db: {
      select: jest.fn(() => chain),
      insert: jest.fn(() => ({
        values: (v: any) => {
          inserted.push(v);
          return { returning: jest.fn().mockResolvedValue([{ id: 'new', ...v }]) };
        },
      })),
    },
  };
  (service as any).storage = {
    buildObjectKey: jest.fn((...parts: string[]) => parts.join('/')),
    buildUniqueFileName: jest.fn((name: string) => `123-${name}`),
    uploadBuffer: jest.fn(async (key: string) => ({ key, publicUrl: `https://cdn/${key}` })),
    getPublicUrl: jest.fn((key: string) => `https://cdn/${key}`),
  };
  (service as any).aiCore = { generateEmbedding: jest.fn().mockResolvedValue([0.1, 0.2]) };
  (service as any).logger = { warn: jest.fn() };
  return { service, inserted };
}

const row = (id: string, url = `https://cdn/products/org/marketing/${id}.jpg`) => ({
  id,
  name: id,
  description: '',
  mediaType: 'image',
  url,
  storageKey: url.replace('https://cdn/', ''),
  tags: [],
});

describe('MarketingMaterialsService', () => {
  it('stores uploads in the public products bucket under marketing/ with a video extension', async () => {
    const { service, inserted } = makeService();
    const out = await service.create('org', 'user', {
      name: ' Factory video ',
      description: 'Cutting line',
      tags: ['trust', 'TRUST'],
      fileName: 'factory',
      mimeType: 'video/quicktime',
      fileData: Buffer.from('fake-video').toString('base64'),
    });
    const storage = (service as any).storage;
    expect(storage.buildObjectKey).toHaveBeenCalledWith('products', 'org', 'marketing', '123-factory.mov');
    expect(inserted[0]).toMatchObject({
      organizationId: 'org',
      name: 'Factory video',
      mediaType: 'video',
      tags: ['trust'],
      storageKey: 'products/org/marketing/123-factory.mov',
      createdBy: 'user',
      embedding: [0.1, 0.2],
    });
    expect(out.url).toBe('https://cdn/products/org/marketing/123-factory.mov');
  });

  it('rejects non-media files and bad base64', async () => {
    const { service } = makeService();
    const base = { name: 'x', fileName: 'a.pdf', mimeType: 'application/pdf' };
    await expect(
      service.create('org', null, { ...base, fileData: Buffer.from('pdf').toString('base64') }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create('org', null, { ...base, mimeType: 'image/png', fileData: '%%%' }),
    ).rejects.toThrow('Invalid base64');
  });

  it('skips already-sent items and does not embed when everything fits the prompt', async () => {
    const { service } = makeService([row('a'), row('b'), row('c')]);
    const out = await service.findCandidates('org', {
      queryText: 'showroom',
      sentMediaKeys: new Set(['products/org/marketing/b.jpg']),
      limit: 5,
    });
    expect(out.map((m) => m.id)).toEqual(['a', 'c']);
    expect((service as any).aiCore.generateEmbedding).not.toHaveBeenCalled();
  });

  it('sends an item into a chat through the inbox with the caller scope, then counts it', async () => {
    const { service } = makeService();
    const material = row('a');
    (service as any).getCandidate = jest.fn().mockResolvedValue(material);
    (service as any).recordSent = jest.fn().mockResolvedValue(undefined);
    const sendMessage = jest.fn().mockResolvedValue({ id: 'msg-1' });
    (service as any).inbox = { sendMessage };
    const scope = { userId: 'agent-1', role: 'agent' };

    await service.sendToConversation('org', scope, 'a', { conversationId: 'conv-1', message: ' Hi ' }, { client: 'mobile' });

    const [org, user, conv, content, meta, instance, passedScope] = sendMessage.mock.calls[0];
    expect([org, user, conv, instance, passedScope]).toEqual(['org', 'agent-1', 'conv-1', undefined, scope]);
    expect(JSON.parse(content)).toEqual({
      message: 'Hi',
      images: [{ url: material.url, key: material.storageKey, caption: 'a' }],
    });
    expect(meta).toEqual({ client: 'mobile', marketingMaterial: { id: 'a', name: 'a' } });
    expect((service as any).recordSent).toHaveBeenCalledWith('org', ['a']);

    (service as any).getCandidate = jest.fn().mockResolvedValue(null);
    await expect(
      service.sendToConversation('org', scope, 'zz', { conversationId: 'conv-1' }),
    ).rejects.toThrow('Marketing material not found');
  });
});
