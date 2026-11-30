import sharp from 'sharp';
import { DiscoveryMediaService } from './discovery-media.service.js';
import type { PhotoKindClassifier } from './contracts.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const LOT_WHITE = '22222222-2222-4222-8222-222222222222';
const LOT_BEIGE = '33333333-3333-4333-8333-333333333333';

async function jpeg() {
  const b = await sharp({
    create: {
      width: 80,
      height: 80,
      channels: 3,
      background: { r: 240, g: 240, b: 235 },
    },
  })
    .jpeg()
    .toBuffer();
  return {
    bytes: b,
    mimeType: 'image/jpeg',
    base64: b.toString('base64'),
    id: 'img1',
  };
}

function make(
  opts: {
    orgSettings?: Record<string, unknown>;
    kind?: 'close_up' | 'not_product';
    kindConf?: number;
  } = {},
) {
  const orgSettings = opts.orgSettings ?? {
    discoveryV2: { enabled: true },
    discoveryMedia: { enabled: true, verdictBy: 'vision' },
  };
  const selects: any[] = [];
  const db = {
    select: jest.fn(() => {
      const chain: any = {
        from: () => chain,
        where: (w: any) => {
          selects.push(w);
          return chain;
        },
        limit: async () => [{ settings: orgSettings }],
        then: (res: any) =>
          res([
            {
              id: LOT_WHITE,
              name: 'Snow White',
              images: [
                'products/a/1.jpg',
                'products/a/2.jpg',
                'products/a/v.mp4',
              ],
              basePrice: '180',
              categoryId: null,
            },
            {
              id: LOT_BEIGE,
              name: 'Botti Beige',
              images: ['products/b/1.jpg'],
              basePrice: '150',
              categoryId: null,
            },
          ]),
      };
      return chain;
    }),
    execute: jest.fn(async () => [
      { product_id: LOT_BEIGE, kind: 'image:1', distance: 0.12 },
      { product_id: LOT_WHITE, kind: 'vframe:0:2', distance: 0.15 },
    ]),
    update: jest.fn(),
  };
  const redis = {
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
  };
  const aiCore = {
    getSettings: jest.fn(async () => ({ photoReadModel: 'gemini-3.5-flash' })),
    generateJsonFromMedia: jest.fn(async (_o: string, op: string) => {
      if (op === 'discovery_photo_read')
        return {
          data: {
            product_box: null,
            attributes: { base_colour: { value: 'white', confidence: 0.92 } },
          },
          model: 'gemini-3.5-flash',
        };
      if (op === 'discovery_photo_verdict')
        return {
          data: { lots: [{ lot: 1, verdict: 'same', confidence: 0.9 }] },
          model: 'gemini-3.5-flash',
        };
      throw new Error(`unexpected ${op}`);
    }),
    geminiKeyForPaidCall: jest.fn(async () => 'k'),
    logExternalMediaUsage: jest.fn(async () => ({})),
  };
  const embeddings = {
    currentModel: jest.fn(async () => 'gemini-embedding-2'),
    textFormatCutover: jest.fn(async () => false),
    embedImage: jest.fn(async () => [0.1, 0.2, 0.3]),
    cropToDataUrl: jest.fn(),
    resolveVisionImageInput: jest.fn(),
  };
  const truthCards = {
    listDefs: jest.fn(async () => [
      {
        key: 'base_colour',
        label: 'Base colour',
        type: 'select',
        allowedValues: ['white', 'beige', 'black'],
        synonyms: {},
        groupKey: 'look',
        fill: 'feed_vision',
        useAsFilter: true,
        useInSearchText: true,
        useInIndex: true,
        sortOrder: 1,
        categoryId: null,
      },
    ]),
    getCard: jest.fn(async (_o: string, id: string) => ({
      reviewBelow: 0.7,
      fields: [
        {
          key: 'base_colour',
          label: 'Base colour',
          value: id === LOT_WHITE ? 'white' : 'beige',
          standing: 'confirmed',
          confidence: 1,
        },
      ],
    })),
  };
  const svc = new DiscoveryMediaService(
    { db } as any,
    redis as any,
    aiCore as any,
    embeddings as any,
    truthCards as any,
    undefined,
  );
  const classify = jest.fn(async () => ({
    kind: opts.kind ?? 'close_up',
    confidence: opts.kindConf ?? 0.9,
    by: 'decision' as const,
    ms: 5,
    costUsd: 0.0001,
  }));
  svc.classifierOverride = {
    id: 'decision',
    classify,
  } as unknown as PhotoKindClassifier;
  svc.mediaLoader = async () => jpeg();
  return { svc, db, aiCore, embeddings, truthCards, classify, selects };
}

describe('DiscoveryMediaService', () => {
  it('setting off = old behavior: nothing runs, nothing is called', async () => {
    for (const orgSettings of [
      { discoveryMedia: { enabled: true } }, // engine v2 off
      { discoveryV2: { enabled: true }, discoveryMedia: { enabled: false } }, // media steps off
      {},
    ]) {
      const { svc, classify, embeddings, aiCore, db } = make({ orgSettings });
      const r = await svc.analyzeMessageMedia({
        organizationId: ORG,
        images: [{ storageKey: 'x.jpg' }],
        audio: { transcript: 'carara' },
      });
      expect(r).toEqual({
        used: false,
        photo: null,
        voice: null,
        video: null,
        mergedRequirement: null,
        costUsd: 0,
        ms: 0,
      });
      expect(classify).not.toHaveBeenCalled();
      expect(embeddings.embedImage).not.toHaveBeenCalled();
      expect(aiCore.generateJsonFromMedia).not.toHaveBeenCalled();
      expect(db.execute).not.toHaveBeenCalled();
    }
  });

  it('a "not a product" photo never triggers a product search', async () => {
    const { svc, db, truthCards } = make({
      kind: 'not_product',
      kindConf: 0.9,
    });
    const r = await svc.analyzeMessageMedia({
      organizationId: ORG,
      images: [{ storageKey: 'x.jpg' }],
    });
    expect(r.used).toBe(true);
    expect(r.photo!.searched).toBe(false);
    expect(r.photo!.candidates).toEqual([]);
    expect(r.photo!.wording.mayClaimHave).toBe(false);
    expect(r.photo!.wording.hint).toMatch(/does not show a product/);
    expect(db.execute).not.toHaveBeenCalled(); // no vector search
    expect(truthCards.getCard).not.toHaveBeenCalled();
  });

  it('a doubtful "not a product" still searches', async () => {
    const { svc, db } = make({ kind: 'not_product', kindConf: 0.3 });
    const r = await svc.analyzeMessageMedia({
      organizationId: ORG,
      images: [{ storageKey: 'x.jpg' }],
    });
    expect(r.photo!.searched).toBe(true);
    expect(db.execute).toHaveBeenCalledTimes(1);
  });

  it('photo + words: a lot breaking the stated colour is left out, the stated colour stays', async () => {
    const { svc } = make();
    const r = await svc.analyzeMessageMedia({
      organizationId: ORG,
      images: [{ storageKey: 'x.jpg' }],
      stated: {
        values: [{ key: 'base_colour', value: 'white', standing: 'said' }],
        priceMax: 200,
      },
    });
    const p = r.photo!;
    expect(p.excludedByStated.map((e) => e.productId)).toEqual([LOT_BEIGE]);
    expect(p.candidates.map((c) => c.productId)).toEqual([LOT_WHITE]);
    expect(p.candidates[0]).toMatchObject({
      verdict: 'same',
      evidence: {
        closestKind: 'vframe:0:2',
        photosCompared: 2,
        verdictBy: 'vision',
        attributeAgreement: 1,
      },
    });
    expect(p.wording.mayClaimHave).toBe(true);
    expect(r.mergedRequirement).toEqual({
      values: [{ key: 'base_colour', value: 'white', standing: 'said' }],
      priceMax: 200,
      priceMin: null,
    });
    expect(p.fragment.attrs).toEqual([
      {
        key: 'base_colour',
        label: 'Base colour',
        value: 'white',
        confidence: 0.92,
        source: 'photo',
      },
    ]);
  });

  it('compares several photos per lot (videos skipped) and reports timings', async () => {
    const { svc, aiCore } = make();
    const r = await svc.analyzeMessageMedia({
      organizationId: ORG,
      images: [{ storageKey: 'x.jpg' }],
    });
    const verdictCall = (aiCore.generateJsonFromMedia.mock.calls as any[]).find(
      (c) => c[1] === 'discovery_photo_verdict',
    );
    // customer photo + 2 photos of the white lot + 1 of the beige lot (video link not sent as a photo)
    expect(verdictCall[3]).toHaveLength(4);
    expect(r.photo!.timings.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('every query is scoped to the organization (tenant isolation)', async () => {
    const { svc, db } = make();
    await svc.analyzeMessageMedia({
      organizationId: ORG,
      images: [{ storageKey: 'x.jpg' }],
    });
    const q = (db.execute.mock.calls as any[])[0][0];
    const params = JSON.stringify(q.queryChunks ?? q);
    expect(params.split(ORG).length - 1).toBeGreaterThanOrEqual(2); // vector row AND product row
  });

  it('when the photo cannot be embedded, the reply never says "we do not have it"', async () => {
    const { svc, embeddings, db } = make();
    embeddings.embedImage.mockRejectedValue(new Error('402 credits depleted'));
    const r = await svc.analyzeMessageMedia({
      organizationId: ORG,
      images: [{ storageKey: 'x.jpg' }],
    });
    expect(r.photo!.searched).toBe(false);
    expect(r.photo!.wording.hint).toMatch(/could not be searched/);
    expect(r.photo!.wording.hint).not.toMatch(/nothing in stock/i);
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('decision mode: one call gives verdicts AND attributes; the slow vision reader is not called', async () => {
    const { svc, aiCore } = make({
      orgSettings: {
        discoveryV2: { enabled: true },
        discoveryMedia: { enabled: true, verdictBy: 'decision' },
      },
    });
    const realFetch = global.fetch;
    const bodies: any[] = [];
    global.fetch = jest.fn(async (_u: any, init: any) => {
      bodies.push(JSON.parse(init.body));
      return {
        ok: true,
        json: async () => ({
          answers: {
            lot_1: {
              type: 'choice',
              choice: 'very_similar',
              probabilities: { very_similar: 0.7, same: 0.2 },
            },
            attr_base_colour: {
              type: 'choice',
              choice: 'white',
              probabilities: { white: 0.85 },
            },
          },
          usage: { total_input_tokens: 1000 },
        }),
      } as any;
    }) as any;
    try {
      const r = await svc.analyzeMessageMedia({
        organizationId: ORG,
        images: [{ storageKey: 'x.jpg' }],
      });
      expect(
        (aiCore.generateJsonFromMedia.mock.calls as any[]).map((c) => c[1]),
      ).toEqual([]);
      expect(bodies).toHaveLength(1);
      expect(Object.keys(bodies[0].questions)).toEqual(
        expect.arrayContaining(['lot_1', 'lot_2', 'attr_base_colour']),
      );
      expect(r.photo!.fragment.attrs).toEqual([
        {
          key: 'base_colour',
          label: 'Base colour',
          value: 'white',
          confidence: 0.85,
          source: 'photo',
        },
      ]);
      // lot 1 = the beige lot (closest vector): the model said very similar, but beige vs white caps it at similar
      const beige = r.photo!.candidates.find((c) => c.productId === LOT_BEIGE)!;
      expect(beige).toMatchObject({
        verdict: 'similar',
        evidence: { modelVerdict: 'very_similar', verdictBy: 'decision' },
      });
      expect(beige.differences[0]).toMatchObject({
        key: 'base_colour',
        lot: 'beige',
        photo: 'white',
      });
    } finally {
      global.fetch = realFetch;
    }
  });

  it('voice: corrects names against the catalog vocabulary', async () => {
    const { svc } = make();
    (svc as any).catalogVocabulary = async () => [
      { name: 'Carrara White', by: 'product' },
    ];
    const r = await svc.analyzeMessageMedia({
      organizationId: ORG,
      audio: { transcript: 'carara white ka rate' },
    });
    expect(r.voice).toMatchObject({
      transcript: 'carara white ka rate',
      correctedText: 'Carrara White ka rate',
    });
  });
});
