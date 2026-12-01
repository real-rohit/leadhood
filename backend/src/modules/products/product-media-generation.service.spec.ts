import { ProductMediaGenerationService } from './product-media-generation.service';
import { resolveProductMediaSettings } from './product-media-settings.util';

const settings = (over: Record<string, unknown> = {}) =>
  resolveProductMediaSettings({
    kinds: [
      { key: 'kitchen', label: 'Kitchen', description: 'Kitchen tops' },
      { key: 'stairs', label: 'Stairs', description: 'Steps' },
    ],
    ...over,
  });

function setup(opts: { products?: any[]; existing?: any[]; missing?: Record<string, any[]>; on?: boolean } = {}) {
  const results = [opts.products ?? [], opts.existing ?? []];
  const db = {
    db: {
      select: jest.fn(() => ({ from: () => ({ where: async () => results.shift() ?? [] }) })),
    },
  };
  const media = {
    getMediaSettings: jest.fn().mockResolvedValue(settings(opts.on === false ? { aiGenerationEnabled: false } : {})),
    listProductsMissingMedia: jest.fn(async (_org: string, { kind }: { kind: string }) => ({
      kind,
      items: opts.missing?.[kind] ?? [],
    })),
  };
  const queue = { addBulk: jest.fn() };
  return { service: new ProductMediaGenerationService(db as any, media as any, queue as any), media, queue };
}

const p = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `P${id}`,
  images: ['https://cdn/x.jpg'],
  source: 'local',
  ...extra,
});

describe('AI photo generation plan', () => {
  it('makes products × types × scenes in one run (count when no scenes)', async () => {
    const { service } = setup({ products: [p('1'), p('2')] });
    const r = await service.plan('org', {
      productIds: ['1', '2'],
      plan: [{ kind: 'kitchen', scenes: ['Modular kitchen', 'island'] }, { kind: 'stairs', count: 2 }],
    });
    expect(r.photos).toBe(8);
    expect(r.products).toBe(2);
    expect(r.estimatedCostUsd).toBe(0.32);
    expect(r.items.filter((i) => i.kind === 'kitchen').map((i) => i.scene)).toEqual([
      'modular kitchen',
      'island',
      'modular kitchen',
      'island',
    ]);
  });

  it('prices the photos with the org photo model (Pro costs more than the default)', async () => {
    const { service, media } = setup({ products: [p('1')] });
    (media as any).aiPhotoEstimateUsd = jest.fn().mockResolvedValue(0.1434);
    const r = await service.plan('org', { productIds: ['1'], plan: [{ kind: 'kitchen', count: 2 }] });
    expect(r.estimatedCostUsd).toBe(0.29);
    expect((media as any).aiPhotoEstimateUsd).toHaveBeenCalledWith('org');
  });

  it('skips synced products and products without a product photo', async () => {
    const { service } = setup({ products: [p('1', { source: 'external_mirror' }), p('2', { images: [] }), p('3')] });
    const r = await service.plan('org', { productIds: ['1', '2', '3'], plan: [{ kind: 'kitchen' }] });
    expect(r.items.map((i) => i.productId)).toEqual(['3']);
    expect(r.skippedSynced).toEqual(['P1']);
    expect(r.skippedNoPhoto).toEqual(['P2']);
  });

  it('onlyMissing with productIds skips a type the product already has', async () => {
    const { service } = setup({ products: [p('1'), p('2')], existing: [{ productId: '1', kind: 'kitchen' }] });
    const r = await service.plan('org', {
      productIds: ['1', '2'],
      onlyMissing: true,
      plan: [{ kind: 'kitchen' }, { kind: 'stairs' }],
    });
    expect(r.items.map((i) => `${i.productId}:${i.kind}`).sort()).toEqual(['1:stairs', '2:kitchen', '2:stairs']);
  });

  it('without productIds picks, per type, the products missing it', async () => {
    const ref = { referencePhotoUrl: 'https://cdn/x.jpg', editable: true };
    const { service } = setup({
      missing: { kitchen: [{ id: 'a', name: 'A', ...ref }], stairs: [{ id: 'a', name: 'A', ...ref }, { id: 'b', name: 'B', ...ref }] },
    });
    const r = await service.plan('org', { plan: [{ kind: 'kitchen' }, { kind: 'stairs' }] });
    expect(r.items.map((i) => `${i.productId}:${i.kind}`).sort()).toEqual(['a:kitchen', 'a:stairs', 'b:stairs']);
  });

  it('refuses when AI photos are off, unknown or repeated types, or nothing to plan', async () => {
    await expect(setup({ on: false }).service.plan('org', { plan: [{ kind: 'kitchen' }] })).rejects.toThrow('turned off');
    await expect(setup().service.plan('org', { plan: [{ kind: 'flooring' }] })).rejects.toThrow('Unknown photo type');
    await expect(setup().service.plan('org', { plan: [{ kind: 'kitchen' }, { kind: 'Kitchen' }] })).rejects.toThrow('twice');
    await expect(setup().service.plan('org', { plan: [] })).rejects.toThrow('at least one photo type');
  });

  it('dryRun returns the count and cost without starting anything', async () => {
    const { service, queue } = setup({ products: [p('1')] });
    const r: any = await service.start('org', { source: 'mcp' }, { productIds: ['1'], plan: [{ kind: 'kitchen', count: 3 }] }, true);
    expect(r).toMatchObject({ dryRun: true, photos: 3, estimatedCostUsd: 0.12 });
    expect(queue.addBulk).not.toHaveBeenCalled();
  });
});
