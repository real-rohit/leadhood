import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { ProductEmbeddingService } from './product-embedding.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { PRODUCT_EMBED_QUEUE, isProductEmbeddingDisabled } from './product-embed.constants.js';

describe('DISABLE_PRODUCT_EMBEDDING (§10ah)', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('is honoured only outside production', () => {
    process.env.DISABLE_PRODUCT_EMBEDDING = 'true';
    process.env.NODE_ENV = 'development';
    expect(isProductEmbeddingDisabled()).toBe(true);
    process.env.NODE_ENV = 'production';
    expect(isProductEmbeddingDisabled()).toBe(false);
    process.env.NODE_ENV = 'development';
    process.env.DISABLE_PRODUCT_EMBEDDING = 'false';
    expect(isProductEmbeddingDisabled()).toBe(false);
  });

  it('enqueueEmbed marks the product pending but queues nothing when disabled', async () => {
    process.env.NODE_ENV = 'development';
    process.env.DISABLE_PRODUCT_EMBEDDING = 'true';
    const where = jest.fn().mockResolvedValue(undefined);
    const db = { db: { update: jest.fn(() => ({ set: jest.fn(() => ({ where })) })) } };
    const queue = { add: jest.fn(), getJob: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductEmbeddingService,
        { provide: DatabaseService, useValue: db },
        { provide: AiCoreService, useValue: {} },
        { provide: StorageService, useValue: {} },
        { provide: getQueueToken(PRODUCT_EMBED_QUEUE), useValue: queue },
      ],
    }).compile();

    await module.get(ProductEmbeddingService).enqueueEmbed('org-1', 'prod-1');

    expect(db.db.update).toHaveBeenCalled(); // still marked pending
    expect(queue.getJob).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });
});
