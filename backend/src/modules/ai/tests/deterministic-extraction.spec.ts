/* eslint-disable @typescript-eslint/unbound-method */
import { Test, TestingModule } from '@nestjs/testing';
import { DeterministicExtractionService } from '../services/deterministic-extraction.service';
import { AiCoreService } from '../services/ai-core.service';
import { AiMemory } from '../../../core/database/schema/leads';

describe('DeterministicExtractionService', () => {
  let service: DeterministicExtractionService;
  let aiCoreService: AiCoreService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeterministicExtractionService,
        {
          provide: AiCoreService,
          useValue: {
            generateStructured: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<DeterministicExtractionService>(
      DeterministicExtractionService,
    );
    aiCoreService = module.get<AiCoreService>(AiCoreService);
  });

  it('should return current memory if no new messages are provided', async () => {
    const currentMemory: Partial<AiMemory> = { budget: null };
    const result = await service.extractData('org-123', currentMemory, []);
    expect(result).toEqual(currentMemory);
    expect(aiCoreService.generateStructured).not.toHaveBeenCalled();
  });

  it('should extract and merge new memory data accurately', async () => {
    const currentMemory: Partial<AiMemory> = { budget: null, location: null };
    const unsummarizedMessages = [
      {
        role: 'customer',
        content: 'My budget is 80k and I am looking in Jaipur.',
      },
    ];

    const mockAiResponse = {
      budget: 80, // Will be transformed by Zod to 80000
      budget_confidence: 0.9,
      location: 'Jaipur',
      location_confidence: 0.95,
      timeline: null,
      timeline_confidence: 0,
      property_type: null,
      property_type_confidence: 0,
      contact_name: null,
      contact_name_confidence: 0,
    };

    jest
      .spyOn(aiCoreService, 'generateStructured')
      .mockResolvedValue(mockAiResponse);

    const result = await service.extractData(
      'org-123',
      currentMemory,
      unsummarizedMessages,
    );

    expect(result.budget).toBe('80000');
    expect(result.budget_confidence).toBe(0.9);
    expect(result.location).toBe('Jaipur');
    expect(result.last_updated).toBeDefined();
    expect(aiCoreService.generateStructured).toHaveBeenCalled();
  });

  it('should retry once on parsing failure and fallback gracefully', async () => {
    const currentMemory: Partial<AiMemory> = { budget: null };
    const unsummarizedMessages = [
      { role: 'customer', content: 'Random text.' },
    ];

    // Mock first call to throw, second to throw
    jest
      .spyOn(aiCoreService, 'generateStructured')
      .mockRejectedValueOnce(new Error('Parse error'))
      .mockRejectedValueOnce(new Error('Retry error'));

    const result = await service.extractData(
      'org-123',
      currentMemory,
      unsummarizedMessages,
    );

    // Should fallback to default empty state without crashing
    expect(result.budget).toBe(null);
    expect(result.budget_confidence).toBe(0);
    expect(aiCoreService.generateStructured).toHaveBeenCalledTimes(2);
  });
  it('should preserve existing values if extraction returns null (memory corruption fix)', async () => {
    const currentMemory: Partial<AiMemory> = {
      budget: '80000',
      budget_confidence: 0.9,
      location: 'Jaipur',
    };
    const unsummarizedMessages = [
      { role: 'customer', content: 'I need installation next month' },
    ];

    const mockAiResponse = {
      budget: null,
      budget_confidence: 0,
      location: null,
      location_confidence: 0,
      timeline: 'next month',
      timeline_confidence: 0.9,
      property_type: null,
      property_type_confidence: 0,
      contact_name: null,
      contact_name_confidence: 0,
    };

    jest
      .spyOn(aiCoreService, 'generateStructured')
      .mockResolvedValue(mockAiResponse);

    const result = await service.extractData(
      'org-123',
      currentMemory,
      unsummarizedMessages,
    );

    // Existing values should NOT be nullified
    expect(result.budget).toBe('80000');
    expect(result.budget_confidence).toBe(0.9);
    expect(result.location).toBe('Jaipur');
    // New values should be added
    expect(result.timeline).toBe('next month');
  });

  it('should update existing value with new value if provided by extraction', async () => {
    const currentMemory: Partial<AiMemory> = {
      budget: '80000',
      location: 'Jaipur',
    };
    const unsummarizedMessages = [
      { role: 'customer', content: 'Actually my budget is 100k' },
    ];

    const mockAiResponse = {
      budget: 100, // Transforms to 100000
      budget_confidence: 0.95,
      location: null,
      location_confidence: 0,
      timeline: null,
      timeline_confidence: 0,
      property_type: null,
      property_type_confidence: 0,
      contact_name: null,
      contact_name_confidence: 0,
    };

    jest
      .spyOn(aiCoreService, 'generateStructured')
      .mockResolvedValue(mockAiResponse);

    const result = await service.extractData(
      'org-123',
      currentMemory,
      unsummarizedMessages,
    );

    // Budget should be updated
    expect(result.budget).toBe('100000');
    expect(result.budget_confidence).toBe(0.95);
    // Location should be preserved
    expect(result.location).toBe('Jaipur');
  });

  it('asks for facts only — the intent comes from message analysis', async () => {
    const mockAiResponse = {
      budget: null,
      budget_confidence: 0,
      location: null,
      location_confidence: 0,
      timeline: null,
      timeline_confidence: 0,
      property_type: null,
      property_type_confidence: 0,
      contact_name: null,
      contact_name_confidence: 0,
    };
    jest.spyOn(aiCoreService, 'generateStructured').mockResolvedValue(mockAiResponse);

    const result = await service.extractData('org-123', {}, [
      { role: 'customer', content: 'Competitor is cheaper and I need to ask my wife' },
    ]);

    const call = (aiCoreService.generateStructured as jest.Mock).mock.calls[0];
    expect(call[3].properties.intent).toBeUndefined();
    expect(call[3].required).not.toContain('intent');
    expect(call[4]).not.toContain('CUSTOM INTENT INSTRUCTIONS');
    expect(result.intent).toBeUndefined();
  });
});
