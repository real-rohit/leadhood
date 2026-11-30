import { Test, TestingModule } from '@nestjs/testing';
import {
  FollowupMessageGeneratorService,
  DEFAULT_FOLLOWUP_NUDGE,
} from '../followup-message-generator.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { ProductsService } from '../../products/products.service.js';
import { resolveFollowupPolicy } from '../utils/resolve-followup-policy.util.js';

describe('FollowupMessageGeneratorService', () => {
  let service: FollowupMessageGeneratorService;
  let aiCore: { generateStructured: jest.Mock };
  let productsService: {
    aiLookup: jest.Mock;
    findAll: jest.Mock;
  };

  const queryBuilder = {
    from: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    then: jest.fn(),
  };

  beforeEach(async () => {
    aiCore = {
      generateStructured: jest.fn(),
    };
    productsService = {
      aiLookup: jest.fn(),
      findAll: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FollowupMessageGeneratorService,
        {
          provide: DatabaseService,
          useValue: {
            db: {
              select: jest.fn().mockReturnValue(queryBuilder),
            },
          },
        },
        { provide: AiCoreService, useValue: aiCore },
        { provide: ProductsService, useValue: productsService },
      ],
    }).compile();

    service = module.get(FollowupMessageGeneratorService);
    // These tests cover the 'similar' product mode (rotation / campaigns); 'discussed' has its own tests.
    jest.spyOn(service, 'loadPolicy').mockResolvedValue(
      resolveFollowupPolicy({
        aiSettings: {
          followupPolicy: {
            productMode: 'similar',
            campaignSkipActiveDays: 0,
          },
        },
      }),
    );
  });

  it('uses enriched memory context for planned_message generation', async () => {
    queryBuilder.then
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            name: 'Vikas Jain',
            aiMemory: {
              summary: 'Customer wants Italian marble in Delhi',
              followup_count: 1,
            },
            stageName: 'Qualified',
          },
        ]),
      )
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            extractedData: { product: 'Italian Marble' },
            preferredLanguage: 'en',
          },
        ]),
      )
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            senderType: 'customer',
            content: 'Need Italian marble for renovation',
            isInternal: false,
          },
        ]),
      );

    aiCore.generateStructured.mockResolvedValue({
      planned_message:
        'Hi Vikas! Just checking if Priyanka could connect regarding the Italian marble for your Delhi project 😊',
    });

    const message = await service.generatePlannedMessage(
      'org-1',
      'lead-1',
      'conv-1',
    );

    expect(message).toContain('Priyanka');
    expect(aiCore.generateStructured).toHaveBeenCalledTimes(1);
    const prompt = aiCore.generateStructured.mock.calls[0][2] as string;
    expect(prompt).not.toContain('ACTIVE GOALS');
    expect(prompt).toContain('LEAD MEMORY');
    expect(prompt).toContain('Product interest');
  });

  it('lists our unanswered follow-ups so the next one does not repeat the same question', async () => {
    queryBuilder.then
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            name: 'Vaibhav',
            aiMemory: { followup_count: 2 },
            stageName: 'New',
          },
        ]),
      )
      .mockImplementationOnce((resolve) =>
        resolve([{ preferredLanguage: 'en' }]),
      )
      .mockImplementationOnce((resolve) =>
        // newest first, as the DB query returns them
        resolve([
          {
            senderType: 'ai',
            content: 'Hi again, what kind of business do you run?',
            isInternal: false,
          },
          { senderType: 'user', content: 'internal note', isInternal: true },
          {
            senderType: 'ai',
            content: 'Just checking in, what would you like to know?',
            isInternal: false,
          },
          {
            senderType: 'customer',
            content: 'Hi Leadhood, I have a question',
            isInternal: false,
          },
          {
            senderType: 'ai',
            content: 'Welcome! Ask your question.',
            isInternal: false,
          },
        ]),
      );
    aiCore.generateStructured.mockResolvedValue({ planned_message: 'Hi' });

    await service.generatePlannedMessage('org-1', 'lead-1', 'conv-1');

    const prompt = aiCore.generateStructured.mock.calls[0][2] as string;
    const system = aiCore.generateStructured.mock.calls[0][4] as string;
    const block = prompt.split('OUR UNANSWERED MESSAGES')[1];
    expect(block).toContain('- Just checking in, what would you like to know?');
    expect(block).toContain('- Hi again, what kind of business do you run?');
    expect(block).not.toContain('Welcome!');
    expect(block).not.toContain('internal note');
    expect(system).toContain('NEVER repeat a question');
    expect(system).not.toContain('Softly tease');
  });

  it('puts the resolved lead fields (facts included) into the prompt, not raw extracted_data', async () => {
    queryBuilder.then
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            name: 'Vikas',
            aiMemory: {},
            customerData: { state: 'Rajasthan' },
            stageName: 'New',
          },
        ]),
      )
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            facts: { city: 'Jaipur', material: 'Lasa White' },
            extractedData: { customerCity: 'Delhi', requirementSqft: 1200 },
            preferredLanguage: 'en',
          },
        ]),
      )
      .mockImplementationOnce((resolve) => resolve([]));
    aiCore.generateStructured.mockResolvedValue({
      planned_message: 'Hi Vikas',
    });

    await service.generatePlannedMessage('org-1', 'lead-1', 'conv-1');

    const prompt = aiCore.generateStructured.mock.calls[0][2] as string;
    expect(prompt).toContain('KNOWN ABOUT THE LEAD');
    expect(prompt).toContain('- City: Jaipur');
    expect(prompt).not.toContain('Delhi');
    expect(prompt).toContain('- Quantity (sqft): 1200');
    expect(prompt).toContain('- State: Rajasthan');
    expect(prompt).toContain('Product interest (for suggestions): Lasa White');
    expect(prompt).not.toContain('EXTRACTED DATA');
  });

  it('looks up products by the material saved in lead_states.facts', async () => {
    queryBuilder.then
      .mockImplementationOnce((resolve) => resolve([{ aiMemory: {} }]))
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            facts: { material: 'Statuario' },
            extractedData: {},
            runtimeContext: {},
          },
        ]),
      );
    productsService.aiLookup.mockResolvedValue({
      items: [],
      matchMode: 'empty',
    });
    productsService.findAll.mockResolvedValue({ items: [] });

    await service.buildFollowupProductSuggestion('org-1', 'lead-1', 'conv-1');

    expect(productsService.aiLookup.mock.calls[0][2]).toBe('Statuario');
  });

  it('falls back to default nudge when no chat or memory context exists', async () => {
    queryBuilder.then
      .mockImplementationOnce((resolve) =>
        resolve([{ name: 'Lead', aiMemory: {}, stageName: 'New' }]),
      )
      .mockImplementationOnce((resolve) => resolve([]))
      .mockImplementationOnce((resolve) => resolve([]));

    const message = await service.generatePlannedMessage(
      'org-1',
      'lead-1',
      'conv-1',
    );

    expect(message).toBe(DEFAULT_FOLLOWUP_NUDGE);
    expect(aiCore.generateStructured).not.toHaveBeenCalled();
  });

  it('suggests similar products from interest via aiLookup', async () => {
    queryBuilder.then
      .mockImplementationOnce((resolve) =>
        resolve([{ aiMemory: { followup_count: 0 } }]),
      )
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            extractedData: {
              materialName: 'Italian Marble Breccia',
              productTypeInterest: 'Marble',
            },
            runtimeContext: {},
          },
        ]),
      );

    productsService.aiLookup.mockResolvedValue({
      items: [
        {
          id: 'p1',
          name: 'Italian Marble Breccia',
          images: ['https://cdn.example.com/breccia.jpg'],
        },
        {
          id: 'p2',
          name: 'Statuario',
          images: ['https://cdn.example.com/stat.jpg'],
        },
      ],
      matchMode: 'similar',
    });

    const suggestion = await service.buildFollowupProductSuggestion(
      'org-1',
      'lead-1',
      'conv-1',
    );

    expect(suggestion.matchMode).toBe('similar');
    expect(suggestion.products).toHaveLength(1);
    expect(suggestion.products[0].name).toBe('Italian Marble Breccia');
    expect(suggestion.images).toHaveLength(1);
    expect(productsService.findAll).not.toHaveBeenCalled();
  });

  it('skips previously shared product and picks the next one', async () => {
    queryBuilder.then
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            aiMemory: {
              followup_count: 1,
              followup_shared_product_ids: ['p1'],
            },
          },
        ]),
      )
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            extractedData: { materialName: 'Italian Marble' },
            runtimeContext: {},
          },
        ]),
      );

    productsService.aiLookup.mockResolvedValue({
      items: [
        {
          id: 'p1',
          name: 'Italian Marble Breccia',
          images: ['https://cdn.example.com/breccia.jpg'],
        },
        {
          id: 'p2',
          name: 'Lasa White',
          images: ['https://cdn.example.com/lasa.jpg'],
        },
      ],
      matchMode: 'similar',
    });

    const suggestion = await service.buildFollowupProductSuggestion(
      'org-1',
      'lead-1',
      'conv-1',
    );

    expect(suggestion.products).toHaveLength(1);
    expect(suggestion.products[0].id).toBe('p2');
    expect(suggestion.products[0].name).toBe('Lasa White');
    expect(suggestion.resetSharedProductIds).toBeFalsy();
  });

  it('falls back to catalog products when no similar match', async () => {
    queryBuilder.then
      .mockImplementationOnce((resolve) =>
        resolve([{ aiMemory: { followup_count: 1 } }]),
      )
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            extractedData: { materialName: 'UnknownStoneXYZ' },
            runtimeContext: {},
          },
        ]),
      );

    productsService.aiLookup.mockResolvedValue({
      items: [],
      matchMode: 'empty',
    });
    productsService.findAll.mockResolvedValue({
      items: [
        {
          id: 'a',
          name: 'Alaska Pink',
          images: ['https://cdn.example.com/a.jpg'],
        },
        {
          id: 'b',
          name: 'Lasa White',
          images: ['https://cdn.example.com/b.jpg'],
        },
      ],
    });

    const suggestion = await service.buildFollowupProductSuggestion(
      'org-1',
      'lead-1',
      'conv-1',
    );

    expect(suggestion.matchMode).toBe('fallback');
    expect(suggestion.products).toHaveLength(1);
    expect(suggestion.images).toHaveLength(1);
    expect(productsService.findAll).toHaveBeenCalled();
  });

  it('widens to catalog when lookup only returns already-shared products', async () => {
    queryBuilder.then
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            aiMemory: {
              followup_count: 2,
              followup_shared_product_ids: ['p1'],
            },
          },
        ]),
      )
      .mockImplementationOnce((resolve) =>
        resolve([
          {
            extractedData: { materialName: 'Italian Marble' },
            runtimeContext: {},
          },
        ]),
      );

    productsService.aiLookup.mockResolvedValue({
      items: [
        {
          id: 'p1',
          name: 'Italian Marble Breccia',
          images: ['https://cdn.example.com/breccia.jpg'],
        },
      ],
      matchMode: 'exact',
    });
    productsService.findAll.mockResolvedValue({
      items: [
        {
          id: 'p1',
          name: 'Italian Marble Breccia',
          images: ['https://cdn.example.com/breccia.jpg'],
        },
        {
          id: 'p3',
          name: 'Alaska Pink',
          images: ['https://cdn.example.com/alaska.jpg'],
        },
      ],
    });

    const suggestion = await service.buildFollowupProductSuggestion(
      'org-1',
      'lead-1',
      'conv-1',
    );

    expect(suggestion.matchMode).toBe('fallback');
    expect(suggestion.products).toHaveLength(1);
    expect(suggestion.products[0].id).toBe('p3');
  });

  it('includes video-only catalog lots in marketing fallback', async () => {
    queryBuilder.then
      .mockImplementationOnce((resolve) =>
        resolve([{ aiMemory: { followup_count: 2 } }]),
      )
      .mockImplementationOnce((resolve) =>
        resolve([{ extractedData: {}, runtimeContext: {} }]),
      );

    productsService.aiLookup.mockResolvedValue({
      items: [],
      matchMode: 'empty',
    });
    productsService.findAll.mockResolvedValue({
      items: [
        {
          id: 'vid-1',
          name: 'Video Lot 682',
          images: [],
          videos: ['https://cdn.example.com/lot.mp4'],
        },
      ],
    });

    const suggestion = await service.buildFollowupProductSuggestion(
      'org-1',
      'lead-1',
      'conv-1',
    );

    expect(suggestion.matchMode).toBe('fallback');
    expect(suggestion.products.map((p) => p.id)).toContain('vid-1');
    expect(
      suggestion.images.some((img) => img.url?.endsWith('.mp4') ?? false),
    ).toBe(true);
  });

  it('uses campaign products and never calls aiLookup', async () => {
    queryBuilder.then.mockImplementationOnce((resolve) =>
      resolve([{ aiMemory: { followup_count: 0 } }]),
    );
    queryBuilder.then.mockImplementationOnce((resolve) =>
      resolve([{ extractedData: {}, runtimeContext: {} }]),
    );

    (service as any).campaignsService = {
      resolveCampaignForLead: jest.fn().mockResolvedValue({
        id: 'camp-1',
        name: 'Jaipur marble',
        productSource: 'products',
        productIds: ['sku-a', 'sku-b'],
      }),
      resolveCampaignProducts: jest.fn().mockResolvedValue([
        {
          id: 'sku-a',
          name: 'Makrana White',
          images: ['https://cdn.example.com/makrana.jpg'],
        },
        {
          id: 'sku-b',
          name: 'Italian Statuario',
          images: ['https://cdn.example.com/stat.jpg'],
        },
      ]),
    };

    const suggestion = await service.buildFollowupProductSuggestion(
      'org-1',
      'lead-1',
      'conv-1',
      { campaignId: 'camp-1' },
    );

    expect(suggestion.matchMode).toBe('exact');
    expect(suggestion.products).toHaveLength(1);
    expect(['sku-a', 'sku-b']).toContain(suggestion.products[0].id);
    expect(productsService.aiLookup).not.toHaveBeenCalled();
    expect(productsService.findAll).not.toHaveBeenCalled();
  });

  it('skips a campaign product already shared with that lead', async () => {
    queryBuilder.then.mockImplementationOnce((resolve) =>
      resolve([
        {
          aiMemory: {
            followup_count: 1,
            followup_shared_product_ids: ['sku-a', 'sku-b'],
          },
        },
      ]),
    );
    queryBuilder.then.mockImplementationOnce((resolve) =>
      resolve([{ extractedData: {}, runtimeContext: {} }]),
    );

    (service as any).campaignsService = {
      resolveCampaignForLead: jest.fn().mockResolvedValue({
        id: 'camp-1',
        name: 'Jaipur marble',
        productSource: 'products',
        productIds: ['sku-a', 'sku-b'],
      }),
      resolveCampaignProducts: jest.fn().mockResolvedValue([
        {
          id: 'sku-a',
          name: 'Makrana White',
          images: ['https://cdn.example.com/makrana.jpg'],
        },
        {
          id: 'sku-b',
          name: 'Italian Statuario',
          images: ['https://cdn.example.com/stat.jpg'],
        },
      ]),
    };

    const suggestion = await service.buildFollowupProductSuggestion(
      'org-1',
      'lead-1',
      'conv-1',
      { campaignId: 'camp-1' },
    );

    expect(suggestion.resetSharedProductIds).toBe(true);
    expect(suggestion.products).toHaveLength(1);
  });

  describe("'discussed' product mode (follow-up-fix 2026-10-05)", () => {
    const discussed = resolveFollowupPolicy({
      aiSettings: { followupPolicy: { productMode: 'discussed' } },
    });
    let execute: jest.Mock;
    beforeEach(() => {
      jest.spyOn(service, 'loadPolicy').mockResolvedValue(discussed);
      execute = jest.fn();
      (service as any).db.db.execute = execute;
      (productsService as any).recentlySentMediaUrls = jest.fn();
      queryBuilder.then
        .mockImplementationOnce((resolve: any) => resolve([{ aiMemory: {} }]))
        .mockImplementationOnce((resolve: any) =>
          resolve([{ extractedData: {}, runtimeContext: {} }]),
        );
    });

    it('mentions the stone the chat was about and does not re-send its photo', async () => {
      execute
        .mockResolvedValueOnce([]) // customer not active within campaign-skip window
        .mockResolvedValueOnce([
          {
            id: 'p-mark',
            name: 'Mark Grey (Italian Marble - Block 9)',
            images: ['https://media.ventaiq.in/products/o/p/mark.jpg'],
          },
        ]);
      (productsService as any).recentlySentMediaUrls.mockResolvedValue(
        new Set(['products/o/p/mark.jpg']),
      );
      const s = await service.buildFollowupProductSuggestion(
        'org-1',
        'lead-1',
        'conv-1',
      );
      expect(s.products).toEqual([
        { id: 'p-mark', name: 'Mark Grey (Italian Marble - Block 9)' },
      ]);
      expect(s.images).toEqual([]);
      expect(s.source).toBe('discussed');
      expect(productsService.aiLookup).not.toHaveBeenCalled();
      expect(productsService.findAll).not.toHaveBeenCalled();
    });

    it('sends no product at all when nothing was discussed (never a random stone)', async () => {
      execute.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      const s = await service.buildFollowupProductSuggestion(
        'org-1',
        'lead-1',
        'conv-1',
      );
      expect(s.products).toEqual([]);
      expect(productsService.findAll).not.toHaveBeenCalled();
    });

    it('words it as the stone they were discussing, not "also sharing one option"', () => {
      const text = service.enrichMessageWithSuggestion(
        'Hi Kumar! Just checking in.',
        {
          products: [{ id: 'p', name: 'Mark Grey' }],
          images: [],
          matchMode: 'discussed',
          interestQuery: '',
          source: 'discussed',
        },
      );
      expect(text).toBe(
        'Hi Kumar! Just checking in.\n\nHappy to share the latest rate or more photos of Mark Grey.',
      );
      expect(text).not.toContain('Also sharing one option');
    });
  });
});
