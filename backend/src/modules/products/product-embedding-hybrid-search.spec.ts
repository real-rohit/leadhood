import { Test, TestingModule } from '@nestjs/testing';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  ProductEmbeddingService,
  KEYWORD_RRF_WEIGHT,
  MIN_KEYWORD_LENGTH,
  MIN_FUZZY_WORD_LENGTH,
  FUZZY_NAME_SIMILARITY,
} from './product-embedding.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { getQueueToken } from '@nestjs/bullmq';
import { PRODUCT_EMBED_QUEUE } from './product-embed.constants.js';

describe('ProductEmbeddingService.hybridSearchByText', () => {
  let service: ProductEmbeddingService;
  let db: any;
  let aiCore: any;

  beforeEach(async () => {
    db = { db: { execute: jest.fn().mockResolvedValue([]) } };
    aiCore = {
      generateMultimodalEmbedding: jest.fn().mockResolvedValue([0.1, 0.2, 0.3]),
      generateEmbedding: jest.fn().mockResolvedValue([0.1, 0.2, 0.3]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductEmbeddingService,
        { provide: DatabaseService, useValue: db },
        { provide: AiCoreService, useValue: aiCore },
        { provide: StorageService, useValue: {} },
        {
          provide: getQueueToken(PRODUCT_EMBED_QUEUE),
          useValue: { add: jest.fn(), getJob: jest.fn() },
        },
      ],
    }).compile();

    service = module.get<ProductEmbeddingService>(ProductEmbeddingService);
    // D0: the org's format cutover is its own small query; these tests count the search query only.
    jest.spyOn(service, 'textFormatCutover').mockResolvedValue(false);
  });

  it('returns [] immediately for a blank query, without calling the DB', async () => {
    const result = await service.hybridSearchByText('org-1', '   ');
    expect(result).toEqual([]);
    expect(db.db.execute).not.toHaveBeenCalled();
  });

  it('maps fused rows to {productId, rrfScore} in the order the query returns them', async () => {
    db.db.execute.mockResolvedValue([
      { id: 'prod-1', score: 0.033 },
      { id: 'prod-2', score: 0.016 },
    ]);

    const result = await service.hybridSearchByText(
      'org-1',
      'white marble slab',
    );

    expect(result).toEqual([
      { productId: 'prod-1', rrfScore: 0.033 },
      { productId: 'prod-2', rrfScore: 0.016 },
    ]);
    expect(db.db.execute).toHaveBeenCalledTimes(1);
  });

  it("filters out a row with no id (neither retriever matched it, shouldn't happen but be defensive)", async () => {
    db.db.execute.mockResolvedValue([
      { id: null, score: 0 },
      { id: 'prod-1', score: 0.02 },
    ]);

    const result = await service.hybridSearchByText('org-1', 'granite');

    expect(result).toEqual([{ productId: 'prod-1', rrfScore: 0.02 }]);
  });

  it('falls back to text-only embedding when multimodal embedding fails, and still queries', async () => {
    aiCore.generateMultimodalEmbedding.mockRejectedValue(
      new Error('multimodal down'),
    );
    db.db.execute.mockResolvedValue([{ id: 'prod-1', score: 0.02 }]);

    const result = await service.hybridSearchByText('org-1', 'black granite');

    expect(aiCore.generateEmbedding).toHaveBeenCalled();
    expect(result).toEqual([{ productId: 'prod-1', rrfScore: 0.02 }]);
  });

  it('still runs keyword-only (empty vector CTE) when both embedding calls fail', async () => {
    aiCore.generateMultimodalEmbedding.mockRejectedValue(new Error('down'));
    aiCore.generateEmbedding.mockRejectedValue(new Error('also down'));
    db.db.execute.mockResolvedValue([{ id: 'prod-1', score: 0.016 }]);

    const result = await service.hybridSearchByText('org-1', 'marble');

    expect(db.db.execute).toHaveBeenCalledTimes(1);
    expect(result).toEqual([{ productId: 'prod-1', rrfScore: 0.016 }]);
  });

  it('keyword side ORs per-word tsqueries, adds pg_trgm fuzzy name match, and is weighted (§10ae/§10ag)', async () => {
    await service.hybridSearchByText(
      'org-1',
      'Patagonia stocks with respective rates',
    );

    const { sql: text, params } = new PgDialect().sqlToQuery(
      db.db.execute.mock.calls[0][0],
    );
    // Each word sanitised by plainto_tsquery, then OR-ed — never one AND query over the whole text.
    expect(text).toContain("tsvector_to_array(to_tsvector('simple', $");
    expect(text).toContain("plainto_tsquery('english', w)::text");
    expect(text).toContain("string_agg(t, ' | ')");
    expect(text).not.toMatch(/@@ plainto_tsquery/);
    // Fuzzy name match so "Petagonia" / "marbel" still hit.
    expect(text).toContain('word_similarity(w, p.name)');
    expect(params).toContain('Patagonia stocks with respective rates');
    expect(params).toEqual(
      expect.arrayContaining([
        KEYWORD_RRF_WEIGHT,
        MIN_KEYWORD_LENGTH,
        MIN_FUZZY_WORD_LENGTH,
        FUZZY_NAME_SIMILARITY,
      ]),
    );
    expect(KEYWORD_RRF_WEIGHT).toBeGreaterThan(1);
    expect(MIN_KEYWORD_LENGTH).toBeGreaterThanOrEqual(3); // drops Hinglish "b"/"h"/"ka"
  });

  it('keyword side also searches the English word for a Hinglish colour; the embedding keeps the original', async () => {
    await service.hybridSearchByText('org-1', 'kala granite');
    const { params } = new PgDialect().sqlToQuery(
      db.db.execute.mock.calls[0][0],
    );
    expect(params).toContain('kala granite black');
    expect(aiCore.generateMultimodalEmbedding).toHaveBeenCalledWith('org-1', {
      text: 'kala granite',
      inputType: 'query',
    });
  });

  it('fuzzy name threshold is above the "tails" → "Taitnium" similarity (0.5)', () => {
    expect(FUZZY_NAME_SIMILARITY).toBeGreaterThan(0.5);
    expect(FUZZY_NAME_SIMILARITY).toBeLessThanOrEqual(0.556); // jhuprana → Juprana still matches
  });
});
