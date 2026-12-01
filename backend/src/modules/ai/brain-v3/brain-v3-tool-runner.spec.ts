import { BrainV3ToolRunner, shadowProducts } from './brain-v3-tool-runner.js';

function deps() {
  const products: any = {
    aiLookup: jest.fn(async () => ({
      items: [],
      total: 0,
      page: 1,
      matchMode: 'empty',
      resolvedQuery: 'alaska',
      namedMatch: false,
    })),
    getProductSharingSettings: jest.fn(async () => ({
      productsPerReply: 3,
      lotsPerVariety: 2,
      maxPhotosPerProduct: 2,
      maxVideosPerProduct: 1,
      sendVideos: false,
      skipAlreadySent: false,
      resendAfterDays: 30,
    })),
    recentlySentMediaUrls: jest.fn(async () => new Set<string>()),
    countActiveLotsByVariety: jest.fn(async () => new Map()),
    getVarietyProfiles: jest.fn(async () => new Map()),
    getCategoryDefinitions: jest.fn(async () => []),
    recordMissingDemand: jest.fn(async () => undefined),
    getSendableKindPhotos: jest.fn(async () => null),
  };
  return {
    db: { db: {} } as any,
    products,
    stageProgression: { evaluate: jest.fn() } as any,
    proformas: { createAiDraft: jest.fn() } as any,
    tasks: { createAiInitiatedTask: jest.fn() } as any,
    commerce: { send: jest.fn() } as any,
    followups: { createAiInitiatedFollowup: jest.fn() } as any,
    logger: { warn: jest.fn(), error: jest.fn(), log: jest.fn() },
  };
}

const ctx = (shadow: boolean) => ({
  organizationId: 'org-1',
  conversationId: 'conv-1',
  leadId: 'lead-1',
  leadName: 'Rahul',
  assignedUserId: null,
  shadow,
  handbook: [
    {
      topic: 'freight',
      title: 'Freight and delivery',
      body: 'Within 300 km: ₹10 per sq ft.',
    },
  ],
  requiredFields: [],
  leadFieldProperties: {
    city: { type: 'string', description: 'City' },
    requirement_sqft: { type: 'number' },
  },
  catalogAvailable: false,
  preferredProductIds: [],
  inboundCustomerImages: [],
  marketingCandidates: [],
  leadState: {},
});

describe('BrainV3ToolRunner', () => {
  it('never runs a write tool in shadow; it records what would have run', async () => {
    const d = deps();
    const r = new BrainV3ToolRunner(d, ctx(true));
    await r.run('draft_proforma', {
      items: [{ productId: 'p1', quantity: 100, unit: 'sqft' }],
      note: '',
    });
    await r.run('schedule_followup', { whenText: 'kal', reason: 'r' });
    await r.run('send_catalog_products', { productIds: ['p1'], text: '' });
    await r.run('save_lead_memory', { key: 'site', value: 'villa' });
    await r.run('update_lead_info', { data: { city: 'Jaipur' } });
    expect(d.proformas.createAiDraft).not.toHaveBeenCalled();
    expect(d.followups.createAiInitiatedFollowup).not.toHaveBeenCalled();
    expect(d.commerce.send).not.toHaveBeenCalled();
    expect(d.stageProgression.evaluate).not.toHaveBeenCalled();
    expect(r.effects.wouldRun.map((w) => w.name)).toEqual([
      'draft_proforma',
      'schedule_followup',
      'send_catalog_products',
      'save_lead_memory',
      'update_lead_info',
    ]);
  });

  it('runs a write tool through its handler when live', async () => {
    const d = deps();
    d.followups.createAiInitiatedFollowup.mockResolvedValue({
      id: 'f1',
      scheduledAt: new Date(),
    });
    const r = new BrainV3ToolRunner(d, ctx(false));
    await r.run('schedule_followup', {
      whenText: 'tomorrow',
      reason: 'customer will confirm',
    });
    expect(d.followups.createAiInitiatedFollowup).toHaveBeenCalled();
    expect(r.effects.wouldRun).toHaveLength(0);
  });

  it('records a hand-over without pausing anything itself', async () => {
    const r = new BrainV3ToolRunner(deps(), ctx(false));
    const out = await r.run('escalate_to_human', { reason: 'wants to pay' });
    expect(r.effects.escalation).toEqual({ reason: 'wants to pay' });
    expect(out.content).toContain('send_reply');
  });

  it('reads the handbook and lists the topics for an unknown key', async () => {
    const r = new BrainV3ToolRunner(deps(), ctx(true));
    expect(
      (await r.run('look_up_handbook', { topic: 'freight' })).content,
    ).toContain('₹10 per sq ft');
    const miss = await r.run('look_up_handbook', { topic: 'nope' });
    expect(miss.isError).toBe(true);
    expect(miss.content).toContain('freight');
  });

  it('searches the catalogue in shadow as a test search, without the missing-demand report', async () => {
    const d = deps();
    const r = new BrainV3ToolRunner(d, ctx(true));
    await r.run('search_products', {
      query: 'alaska',
      category: '',
      color: '',
      maxPrice: 0,
      minPrice: 0,
      cheapest: false,
      exclude: [],
      showAgain: false,
    });
    const call = d.products.aiLookup.mock.calls[0];
    expect(call[0]).toBe('org-1');
    expect(call[2]).toBe('alaska');
    expect(call[8]).toMatchObject({ source: 'test' });
    expect(call[8].price).toBeUndefined();
    expect(d.products.recordMissingDemand).not.toHaveBeenCalled();
  });

  it('shadowProducts keeps every other catalogue read', async () => {
    const d = deps();
    const p = shadowProducts(d.products);
    await p.getProductSharingSettings('org-1');
    expect(d.products.getProductSharingSettings).toHaveBeenCalledWith('org-1');
  });

  it('refuses catalogue cards on a chat without the catalogue (live)', async () => {
    const d = deps();
    const r = new BrainV3ToolRunner(d, ctx(false));
    const out = await r.run('send_catalog_products', {
      productIds: ['p1'],
      text: '',
    });
    expect(out.isError).toBe(true);
    expect(d.commerce.send).not.toHaveBeenCalled();
  });

  it('live update_lead_info drops keys the lead does not need before touching the database', async () => {
    const d = deps();
    const r = new BrainV3ToolRunner(d, ctx(false));
    const out = await r.run('update_lead_info', {
      fields: [{ key: 'shoe_size', value: '9' }],
    });
    expect(out.isError).toBe(true);
    expect(out.content).toContain('shoe_size');
    expect(d.stageProgression.evaluate).not.toHaveBeenCalled();
  });
});
