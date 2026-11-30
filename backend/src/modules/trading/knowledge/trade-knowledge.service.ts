import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  materialKnowledge,
  rateIndexPoints,
  tradeDealItems,
  tradeDeals,
  tradeRelayThreads,
  tradeVendorQuotes,
  type MaterialKnowledgeRow,
} from '../../../core/database/schema/index.js';
import { buildRatePoints, combineRatePoints, lookupAnswer, normalizeMaterial, type KnowledgeAnswer } from './knowledge.util.js';

export interface KnowledgeInput {
  material?: string;
  aliases?: string[];
  category?: string | null;
  usage?: string | null;
  thicknessOptions?: string[];
  finishes?: string[];
  pros?: string | null;
  cons?: string | null;
  care?: string | null;
  faq?: { q: string; a: string; approved?: boolean; source?: string }[];
  approved?: boolean;
}

const strs = (v: unknown, max = 40, len = 80): string[] | undefined =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, len)))].slice(0, max) : undefined;
const text = (v: unknown, max = 4000): string | null | undefined => (v === null ? null : typeof v === 'string' ? v.trim().slice(0, max) || null : undefined);

/**
 * Stone Gyaan (what the bot may say about a material without asking the vendor) and the Rate Index
 * (daily rate range per material × city from vendor quotes). Nothing is seeded: each org writes its
 * own entries, and only approved entries / FAQ answer customers.
 */
@Injectable()
export class TradeKnowledgeService {
  private readonly logger = new Logger(TradeKnowledgeService.name);

  constructor(private readonly db: DatabaseService) {}

  async list(orgId: string, q: { q?: string; approved?: boolean; limit?: number } = {}) {
    const where = [eq(materialKnowledge.organizationId, orgId)];
    if (q.approved !== undefined) where.push(eq(materialKnowledge.approved, q.approved));
    if (q.q?.trim()) where.push(sql`(${materialKnowledge.material} ilike ${'%' + q.q.trim() + '%'} or ${materialKnowledge.aliases}::text ilike ${'%' + q.q.trim() + '%'})`);
    return this.db.db
      .select()
      .from(materialKnowledge)
      .where(and(...where))
      .orderBy(materialKnowledge.material)
      .limit(Math.min(Math.max(Number(q.limit) || 100, 1), 500));
  }

  async get(orgId: string, id: string): Promise<MaterialKnowledgeRow> {
    const [row] = await this.db.db.select().from(materialKnowledge).where(and(eq(materialKnowledge.id, id), eq(materialKnowledge.organizationId, orgId))).limit(1);
    if (!row) throw new NotFoundException('Material not found.');
    return row;
  }

  private clean(input: KnowledgeInput) {
    const faq = Array.isArray(input.faq)
      ? input.faq
          .filter((f) => f && typeof f.q === 'string' && typeof f.a === 'string' && f.q.trim() && f.a.trim())
          .slice(0, 100)
          .map((f) => ({ q: f.q.trim().slice(0, 500), a: f.a.trim().slice(0, 2000), approved: f.approved === true, ...(f.source ? { source: String(f.source).slice(0, 120) } : {}) }))
      : undefined;
    return {
      ...(strs(input.aliases) ? { aliases: strs(input.aliases) } : {}),
      ...(text(input.category, 80) !== undefined ? { category: text(input.category, 80) } : {}),
      ...(text(input.usage) !== undefined ? { usage: text(input.usage) } : {}),
      ...(strs(input.thicknessOptions, 20, 40) ? { thicknessOptions: strs(input.thicknessOptions, 20, 40) } : {}),
      ...(strs(input.finishes, 20, 60) ? { finishes: strs(input.finishes, 20, 60) } : {}),
      ...(text(input.pros) !== undefined ? { pros: text(input.pros) } : {}),
      ...(text(input.cons) !== undefined ? { cons: text(input.cons) } : {}),
      ...(text(input.care) !== undefined ? { care: text(input.care) } : {}),
      ...(faq ? { faq } : {}),
      ...(typeof input.approved === 'boolean' ? { approved: input.approved } : {}),
    };
  }

  /** Create or update by material name (unique per org). */
  async upsert(orgId: string, input: KnowledgeInput): Promise<MaterialKnowledgeRow> {
    const material = String(input.material ?? '').trim().slice(0, 160);
    if (!material) throw new BadRequestException('Give the material name.');
    const fields = this.clean(input);
    const [row] = await this.db.db
      .insert(materialKnowledge)
      .values({ organizationId: orgId, material, ...fields })
      .onConflictDoUpdate({ target: [materialKnowledge.organizationId, materialKnowledge.material], set: { ...fields, updatedAt: new Date() } })
      .returning();
    return row;
  }

  async patch(orgId: string, id: string, input: KnowledgeInput): Promise<MaterialKnowledgeRow> {
    await this.get(orgId, id);
    const fields = this.clean(input);
    const material = typeof input.material === 'string' && input.material.trim() ? input.material.trim().slice(0, 160) : undefined;
    const [row] = await this.db.db
      .update(materialKnowledge)
      .set({ ...fields, ...(material ? { material } : {}), updatedAt: new Date() })
      .where(and(eq(materialKnowledge.id, id), eq(materialKnowledge.organizationId, orgId)))
      .returning();
    return row;
  }

  /** Approve (or un-approve) one FAQ answer by index. */
  async setFaqApproved(orgId: string, id: string, index: number, approved: boolean) {
    const row = await this.get(orgId, id);
    const faq = [...(row.faq ?? [])];
    if (!Number.isInteger(index) || index < 0 || index >= faq.length) throw new BadRequestException('That FAQ entry does not exist.');
    faq[index] = { ...faq[index], approved };
    return this.patch(orgId, id, { faq });
  }

  /** Answer without the vendor, or null when not sure (A's relay asks the vendor then). */
  async lookup(orgId: string, material: string, question: string): Promise<{ answer: string; confidence: number } | null> {
    const m = normalizeMaterial(material);
    if (!m || !question?.trim()) return null;
    const rows = await this.db.db.select().from(materialKnowledge).where(and(eq(materialKnowledge.organizationId, orgId), eq(materialKnowledge.approved, true))).limit(500);
    const hit: KnowledgeAnswer | null = lookupAnswer(rows, material, question);
    return hit ? { answer: hit.answer, confidence: hit.confidence } : null;
  }

  /**
   * Answered relay threads → unapproved FAQ on the material (owner approves before the bot uses it).
   * Daily; a thread is learned once (faq.source = relay:<threadId>).
   */
  async learnFromRelay(since: Date): Promise<number> {
    const rows = await this.db.db
      .select({ id: tradeRelayThreads.id, orgId: tradeRelayThreads.organizationId, question: tradeRelayThreads.question, answer: tradeRelayThreads.answer, dealId: tradeRelayThreads.dealId })
      .from(tradeRelayThreads)
      .where(and(eq(tradeRelayThreads.status, 'answered'), inArray(tradeRelayThreads.answeredBy, ['vendor', 'human']), isNotNull(tradeRelayThreads.answer), gte(tradeRelayThreads.answeredAt, since)))
      .limit(500);
    let added = 0;
    for (const t of rows) {
      try {
        const [item] = await this.db.db.select({ material: tradeDealItems.materialGuess }).from(tradeDealItems).where(eq(tradeDealItems.dealId, t.dealId)).orderBy(tradeDealItems.createdAt).limit(1);
        const material = item?.material?.trim();
        if (!material || !t.answer?.trim()) continue;
        // Answers about this lot (rate, stock) are not general knowledge.
        if (/\b(rate|price|stock|lot|photo|delivery|dispatch)\b/i.test(t.question)) continue;
        const source = `relay:${t.id}`;
        const [existing] = await this.db.db.select().from(materialKnowledge).where(and(eq(materialKnowledge.organizationId, t.orgId), sql`lower(${materialKnowledge.material}) = lower(${material})`)).limit(1);
        if (existing?.faq?.some((f) => f.source === source)) continue;
        const faq = [...(existing?.faq ?? []), { q: t.question.slice(0, 500), a: t.answer.trim().slice(0, 2000), approved: false, source }].slice(-100);
        if (existing) await this.db.db.update(materialKnowledge).set({ faq, updatedAt: new Date() }).where(eq(materialKnowledge.id, existing.id));
        else await this.db.db.insert(materialKnowledge).values({ organizationId: t.orgId, material: material.slice(0, 160), faq, approved: false }).onConflictDoNothing();
        added++;
      } catch (e) {
        this.logger.warn(`learn from relay ${t.id} failed: ${(e as Error).message}`);
      }
    }
    return added;
  }

  // ---------------------------------------------------------------- Rate Index

  /** Build the points of one day (UTC) from vendor quotes, for every org with quotes that day. */
  async buildRateIndex(day: string): Promise<number> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new BadRequestException('Day must be YYYY-MM-DD.');
    const from = new Date(`${day}T00:00:00.000Z`);
    const to = new Date(from.getTime() + 86400_000);
    const rows = await this.db.db
      .select({
        orgId: tradeVendorQuotes.organizationId,
        rate: tradeVendorQuotes.rate,
        unit: tradeVendorQuotes.unit,
        material: tradeDealItems.materialGuess,
        requirement: tradeDeals.requirement,
      })
      .from(tradeVendorQuotes)
      .innerJoin(tradeDealItems, eq(tradeDealItems.id, tradeVendorQuotes.dealItemId))
      .innerJoin(tradeDeals, eq(tradeDeals.id, tradeVendorQuotes.dealId))
      .where(and(gte(tradeVendorQuotes.createdAt, from), lt(tradeVendorQuotes.createdAt, to), isNotNull(tradeVendorQuotes.rate)));
    const byOrg = new Map<string, { material: string; city: string; rate: number }[]>();
    for (const r of rows) {
      const rate = Number(r.rate);
      const material = r.material || r.requirement?.material || '';
      if (!(rate > 0) || !material || (r.unit && r.unit !== 'sqft')) continue;
      const list = byOrg.get(r.orgId) ?? [];
      list.push({ material, city: r.requirement?.city ?? '', rate });
      byOrg.set(r.orgId, list);
    }
    let written = 0;
    for (const [orgId, samples] of byOrg) {
      for (const p of buildRatePoints(samples)) {
        await this.db.db
          .insert(rateIndexPoints)
          .values({
            organizationId: orgId,
            material: p.material.slice(0, 160),
            city: p.city.slice(0, 80),
            day,
            unit: 'sqft',
            minRate: String(p.minRate),
            medianRate: String(p.medianRate),
            maxRate: String(p.maxRate),
            sampleCount: p.sampleCount,
            sources: ['vendor_quotes'],
          })
          .onConflictDoUpdate({
            target: [rateIndexPoints.organizationId, rateIndexPoints.material, rateIndexPoints.city, rateIndexPoints.day],
            set: { minRate: String(p.minRate), medianRate: String(p.medianRate), maxRate: String(p.maxRate), sampleCount: p.sampleCount, sources: ['vendor_quotes'] },
          });
        written++;
      }
    }
    return written;
  }

  /** Rate range over the last `days` (city first, else all cities). null under 3 samples. */
  async rateRange(orgId: string, material: string, city?: string | null, days = 30) {
    const m = normalizeMaterial(material);
    if (!m) return null;
    const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
    const pointsFor = (c: string) =>
      this.db.db
        .select({ minRate: rateIndexPoints.minRate, medianRate: rateIndexPoints.medianRate, maxRate: rateIndexPoints.maxRate, sampleCount: rateIndexPoints.sampleCount })
        .from(rateIndexPoints)
        .where(and(eq(rateIndexPoints.organizationId, orgId), eq(rateIndexPoints.material, m), eq(rateIndexPoints.city, c), gte(rateIndexPoints.day, since)));
    const toNum = (rows: Awaited<ReturnType<typeof pointsFor>>) =>
      rows.map((r) => ({ minRate: Number(r.minRate), medianRate: Number(r.medianRate), maxRate: Number(r.maxRate), sampleCount: r.sampleCount }));
    const c = normalizeMaterial(city);
    if (c) {
      const local = combineRatePoints(toNum(await pointsFor(c)));
      if (local) return { ...local, city: c, material: m };
    }
    const all = combineRatePoints(toNum(await pointsFor('')));
    return all ? { ...all, city: '', material: m } : null;
  }

  /** GET rate-index: one material (range + daily points) or the newest points of the org. */
  async rateIndex(orgId: string, q: { material?: string; city?: string }) {
    if (q.material?.trim()) {
      const m = normalizeMaterial(q.material);
      const points = await this.db.db
        .select()
        .from(rateIndexPoints)
        .where(and(eq(rateIndexPoints.organizationId, orgId), eq(rateIndexPoints.material, m)))
        .orderBy(desc(rateIndexPoints.day))
        .limit(90);
      return { range: await this.rateRange(orgId, m, q.city ?? null), points };
    }
    const points = await this.db.db.select().from(rateIndexPoints).where(eq(rateIndexPoints.organizationId, orgId)).orderBy(desc(rateIndexPoints.day), rateIndexPoints.material).limit(200);
    return { range: null, points };
  }
}
