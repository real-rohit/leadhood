import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import crypto from 'node:crypto';
import { AiCoreService } from '../ai/services/ai-core.service.js';

const TTL_MS = 10 * 60 * 1000;
const MAX = 2000;

/**
 * Embeddings for memory (always Gemini, through AiCoreService.generateEmbedding so the spend cap
 * and usage log apply). A repeat text within 10 minutes is served from a small per-process cache.
 * AiCoreService comes through ModuleRef (no import edge from MemoryModule into AiModule's graph).
 * Never throws: no key / cap hit → null, and recall falls back to text search.
 */
@Injectable()
export class MemoryEmbedderService {
  private readonly logger = new Logger(MemoryEmbedderService.name);
  private readonly cache = new Map<string, { at: number; v: number[] }>();

  constructor(private readonly moduleRef: ModuleRef) {}

  private get ai(): AiCoreService | null {
    try {
      return this.moduleRef.get(AiCoreService, { strict: false });
    } catch {
      return null;
    }
  }

  async embed(organizationId: string, text: string): Promise<number[] | null> {
    const t = String(text || '').trim().slice(0, 4000);
    if (!t) return null;
    const key = `${organizationId}:${crypto.createHash('sha1').update(t).digest('hex')}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.v;
    const ai = this.ai;
    if (!ai) return null;
    try {
      const v = await ai.generateEmbedding(organizationId, t);
      if (!Array.isArray(v) || !v.length) return null;
      this.cache.set(key, { at: Date.now(), v });
      if (this.cache.size > MAX) this.cache.delete(this.cache.keys().next().value as string);
      return v;
    } catch (e) {
      this.logger.debug(`memory embedding skipped: ${e instanceof Error ? e.message : e}`);
      return null;
    }
  }
}
