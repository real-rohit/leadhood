import { BadRequestException, Inject, Injectable, Logger, NotFoundException, forwardRef } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { vendorMedia, vendorProfiles, type VendorVerdict } from '../../core/database/schema/vendors.js';
import { leads, leadStages } from '../../core/database/schema/leads.js';
import { conversations, messages } from '../../core/database/schema/conversations.js';
import { nurtureSegments } from '../../core/database/schema/nurture.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { VendorsService, isSpendCapError } from './vendors.service.js';
import { VENDOR_KEEP_VERDICTS, VENDOR_REMOVE_VERDICTS, type VendorVerdictResult } from './vendor-suite.types.js';
import { nextStatusForVerdict, normalizeVerdictOutput, vendorPreFilterRules } from './vendor-suite.util.js';

/** ai_usage_logs operation (service route: checks). */
export const VENDOR_VERDICT_OPERATION = 'vendor_verdict';

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: {
      type: 'string',
      enum: ['goods_vendor', 'service_vendor', 'buyer', 'auto_reply', 'spam', 'peer_business', 'unclear'],
    },
    confidence: { type: 'number' },
    reason: { type: 'string' },
  },
  required: ['verdict', 'confidence', 'reason'],
};

const SYSTEM_PROMPT = [
  'You check whether a contact saved as a VENDOR of our business really is one.',
  'A vendor SELLS to us: goods (products, raw material, stock) or services (transport, design, marketing, installation).',
  'Pick exactly one verdict:',
  '- goods_vendor: they offer products / stock / rates to us.',
  '- service_vendor: they offer a service to us.',
  '- buyer: they want to BUY from us (ask our rate, photos, catalogue, availability for their own need or a client).',
  '- auto_reply: only automatic replies, greetings or away messages.',
  '- spam: promotions or messages unrelated to our trade.',
  '- peer_business: another business like ours (importer, dealer, clearing agent) or a bot echoing our own messages.',
  '- unclear: not enough to decide.',
  'confidence is 0 to 1. reason is ONE short line in English quoting the evidence (a few words from a message, a call or a photo).',
  'Never include phone numbers in the reason. Judge only from the evidence given.',
].join('\n');

const clip = (s: unknown, max: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * AI vendor check (plan §A). Owner: be-core. Contract: docs/vendors/contracts.md §4.1.
 * Never removes a vendor: remove verdicts only set status suggested_remove; a person decides.
 */
@Injectable()
export class VendorVerdictService {
  private readonly logger = new Logger(VendorVerdictService.name);

  constructor(
    private readonly dbService: DatabaseService,
    @Inject(forwardRef(() => VendorsService))
    private readonly vendors: VendorsService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private async loadProfile(organizationId: string, vendorId: string) {
    const [row] = await this.db
      .select({
        id: vendorProfiles.id,
        leadId: vendorProfiles.leadId,
        status: vendorProfiles.status,
        verdict: vendorProfiles.verdict,
        verdictConfidence: vendorProfiles.verdictConfidence,
        verdictReason: vendorProfiles.verdictReason,
        verdictSource: vendorProfiles.verdictSource,
        vendorKind: vendorProfiles.vendorKind,
        company: vendorProfiles.company,
        conversationId: leads.conversationId,
        leadName: leads.name,
        tags: leads.tags,
        segmentSlug: nurtureSegments.slug,
        segmentLabel: nurtureSegments.label,
        stage: leadStages.name,
      })
      .from(vendorProfiles)
      .innerJoin(leads, eq(leads.id, vendorProfiles.leadId))
      .leftJoin(nurtureSegments, eq(nurtureSegments.id, leads.segmentId))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, vendorId)))
      .limit(1);
    return row ?? null;
  }

  private async chatLabels(conversationId: string | null): Promise<string[]> {
    if (!conversationId) return [];
    const [c] = await this.db
      .select({ labels: conversations.labels })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    return Array.isArray(c?.labels) ? c.labels.map(String) : [];
  }

  /** Photos / videos / files the contact sent in the chat. */
  private async chatMediaCount(conversationId: string | null): Promise<number> {
    if (!conversationId) return 0;
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
          sql`${messages.metadata}->>'mediaType' in ('image', 'video', 'document')`,
        ),
      );
    return Number(row?.n ?? 0);
  }

  /** Customer texts (newest 200) and our own outgoing texts (newest 200) in the chat. */
  private async chatTexts(conversationId: string | null): Promise<{ customer: string[]; own: string[] }> {
    if (!conversationId) return { customer: [], own: [] };
    const base = and(
      eq(messages.conversationId, conversationId),
      eq(messages.isInternal, false),
      isNull(messages.deletedAt),
      sql`coalesce(${messages.content}, '') <> ''`,
    );
    const [customer, own] = await Promise.all([
      this.db
        .select({ content: messages.content })
        .from(messages)
        .where(and(base, eq(messages.senderType, 'customer')))
        .orderBy(desc(messages.createdAt))
        .limit(200),
      this.db
        .select({ content: messages.content })
        .from(messages)
        .where(and(base, ne(messages.senderType, 'customer')))
        .orderBy(desc(messages.createdAt))
        .limit(200),
    ]);
    const keep = (t: string) => !!t && !t.startsWith('[');
    return {
      customer: customer.map((m) => String(m.content)).filter(keep),
      own: own.map((m) => String(m.content)).filter(keep),
    };
  }

  /** Cheap rules, no AI (repeated text, auto-reply labels / type, own-bot echo). null = no rule fired. */
  async preFilter(organizationId: string, vendorId: string): Promise<VendorVerdictResult | null> {
    const p = await this.loadProfile(organizationId, vendorId);
    if (!p) throw new NotFoundException('Vendor not found');
    const [labels, texts, mediaCount] = await Promise.all([
      this.chatLabels(p.conversationId),
      this.chatTexts(p.conversationId),
      this.chatMediaCount(p.conversationId),
    ]);
    const hit = vendorPreFilterRules({
      customerMediaCount: mediaCount,
      labels: [...labels, ...(Array.isArray(p.tags) ? p.tags.map(String) : [])],
      segmentSlug: p.segmentSlug ?? null,
      customerTexts: texts.customer,
      ownTexts: texts.own,
    });
    return hit ? { ...hit, source: 'rule' } : null;
  }

  /** Writes the verdict and the status that follows from it (never 'removed'). */
  private async save(organizationId: string, vendorId: string, currentStatus: Parameters<typeof nextStatusForVerdict>[0], r: VendorVerdictResult) {
    const status = nextStatusForVerdict(currentStatus, r.verdict);
    await this.db
      .update(vendorProfiles)
      .set({
        verdict: r.verdict,
        verdictConfidence: r.confidence,
        verdictReason: r.reason,
        verdictSource: r.source,
        verdictAt: new Date(),
        status,
        updatedAt: new Date(),
      })
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, vendorId)));
    return status;
  }

  /**
   * Rules then AI; saves verdict*, sets status (never 'removed'); a person's verdict is kept unless
   * force. Spend-cap errors are thrown (callers stop); AI processing off → only the rules run.
   */
  async checkVendor(
    organizationId: string,
    vendorId: string,
    opts: { force?: boolean } = {},
  ): Promise<VendorVerdictResult & { status?: string }> {
    const p = await this.loadProfile(organizationId, vendorId);
    if (!p) throw new NotFoundException('Vendor not found');
    if (p.verdictSource === 'human' && !opts.force && p.verdict) {
      return {
        verdict: p.verdict,
        confidence: p.verdictConfidence ?? 1,
        reason: p.verdictReason ?? 'Decided by a person.',
        source: 'human',
        status: p.status,
      };
    }

    const rule = await this.preFilter(organizationId, vendorId);
    if (rule) {
      const status = await this.save(organizationId, vendorId, p.status, rule);
      return { ...rule, status };
    }

    const settings = await this.vendors.getSuiteSettings(organizationId);
    if (!settings.aiProcessing) {
      throw new BadRequestException('Vendor AI processing is off in the vendor settings.');
    }

    const input = await this.buildInput(organizationId, p);
    if (!input.hasEvidence) {
      const r: VendorVerdictResult = {
        verdict: 'unclear',
        confidence: 0.3,
        reason: 'No messages, calls or photos to check yet.',
        source: 'rule',
      };
      const status = await this.save(organizationId, vendorId, p.status, r);
      return { ...r, status };
    }

    let raw: unknown;
    try {
      raw = await this.aiCore.generateStructured<{ verdict: string; confidence: number; reason: string }>(
        organizationId,
        VENDOR_VERDICT_OPERATION,
        input.prompt,
        VERDICT_SCHEMA,
        SYSTEM_PROMPT,
        'high',
      );
    } catch (err) {
      if (isSpendCapError(err)) throw err;
      this.logger.warn(`[vendor-verdict] AI check failed for ${vendorId}: ${(err as Error)?.message || err}`);
      throw err;
    }
    const out = normalizeVerdictOutput(raw);
    const r: VendorVerdictResult = { ...out, source: 'ai' };
    const status = await this.save(organizationId, vendorId, p.status, r);
    return { ...r, status };
  }

  /** The evidence the AI reads: first 8 + last 12 customer texts, ≤ 3 call excerpts, ≤ 10 photo captions. */
  private async buildInput(
    organizationId: string,
    p: NonNullable<Awaited<ReturnType<VendorVerdictService['loadProfile']>>>,
  ): Promise<{ prompt: string; hasEvidence: boolean }> {
    const conv = p.conversationId;
    const [first, last, calls, photos, labels] = await Promise.all([
      conv
        ? this.db
            .select({ at: messages.createdAt, content: messages.content, metadata: messages.metadata })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, conv),
                eq(messages.senderType, 'customer'),
                eq(messages.isInternal, false),
                isNull(messages.deletedAt),
              ),
            )
            .orderBy(messages.createdAt)
            .limit(8)
        : Promise.resolve([]),
      conv
        ? this.db
            .select({ at: messages.createdAt, content: messages.content, metadata: messages.metadata })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, conv),
                eq(messages.senderType, 'customer'),
                eq(messages.isInternal, false),
                isNull(messages.deletedAt),
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(12)
        : Promise.resolve([]),
      conv
        ? this.db
            .select({ at: messages.createdAt, transcript: sql<string | null>`left(${messages.metadata}->>'transcript', 800)` })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, conv),
                eq(messages.isInternal, true),
                isNull(messages.deletedAt),
                sql`coalesce(${messages.metadata}->>'isCallRecording', 'false') = 'true'`,
                sql`coalesce(${messages.metadata}->>'transcript', '') <> ''`,
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(3)
        : Promise.resolve([]),
      this.db
        .select({
          name: sql<string | null>`coalesce(${vendorMedia.productName}, ${vendorMedia.aiProductName})`,
          caption: sql<string | null>`coalesce(${vendorMedia.caption}, ${vendorMedia.aiCaption})`,
        })
        .from(vendorMedia)
        .where(
          and(
            eq(vendorMedia.organizationId, organizationId),
            eq(vendorMedia.vendorId, p.id),
            isNull(vendorMedia.deletedAt),
            sql`coalesce(${vendorMedia.caption}, ${vendorMedia.aiCaption}, ${vendorMedia.productName}, ${vendorMedia.aiProductName}) is not null`,
          ),
        )
        .orderBy(desc(vendorMedia.createdAt))
        .limit(10)
        .catch(() => [] as Array<{ name: string | null; caption: string | null }>),
      this.chatLabels(conv),
    ]);

    const seen = new Set<string>();
    const lines: string[] = [];
    const msgLine = (m: { at: Date; content: string; metadata: unknown }) => {
      const meta = (m.metadata ?? {}) as Record<string, unknown>;
      const kind = typeof meta.mediaType === 'string' && meta.mediaType !== 'text' ? `[${meta.mediaType}] ` : '';
      const text = String(m.content ?? '').startsWith('[') && !kind ? '' : clip(m.content, 300);
      return `${new Date(m.at).toISOString().slice(0, 10)}: ${kind}${text}`.trim();
    };
    const ordered = [...first, ...[...last].reverse()];
    for (const m of ordered) {
      const key = `${new Date(m.at).getTime()}|${m.content}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const line = msgLine(m);
      if (line.split(': ')[1]) lines.push(`- ${line}`);
    }
    const callLines = calls.filter((c) => c.transcript).map((c) => `- ${new Date(c.at).toISOString().slice(0, 10)}: ${clip(c.transcript, 800)}`);
    const photoLines = photos
      .map((ph) => [ph.name, ph.caption].filter(Boolean).join(' — '))
      .filter(Boolean)
      .map((t) => `- ${clip(t, 200)}`);
    const allLabels = [...labels, ...(Array.isArray(p.tags) ? p.tags.map(String) : [])];

    const prompt = [
      `Contact: ${clip(p.company || p.leadName || 'unknown', 120)}`,
      `Saved kind: ${p.vendorKind}`,
      `Customer type: ${p.segmentLabel ?? 'none'}`,
      `Stage: ${p.stage ?? 'none'}`,
      `Labels / tags: ${allLabels.length ? allLabels.map((l) => clip(l, 40)).join(', ') : 'none'}`,
      '',
      'Their messages (first and latest):',
      lines.length ? lines.join('\n') : '- none',
      '',
      'Call transcripts (excerpts):',
      callLines.length ? callLines.join('\n') : '- none',
      '',
      'Photos they sent (AI captions):',
      photoLines.length ? photoLines.join('\n') : '- none',
    ].join('\n');
    return { prompt, hasEvidence: lines.length > 0 || callLines.length > 0 || photoLines.length > 0 };
  }

  /**
   * A person's decision (single or bulk).
   * - not_vendor: status removed, verdict_source human; the vendor label / tag is stripped from the
   *   lead and chat; the customer type is set (leadCustomerTypeId), or cleared (clearLeadCustomerType,
   *   or by default when the current type is a vendor type). The row stays.
   * - keep: status active, verdict_source human, verified by this person.
   * skipped = ids not found or already in that state.
   */
  async decide(
    organizationId: string,
    vendorIds: string[],
    decision: 'not_vendor' | 'keep',
    userId: string | null,
    opts: { leadCustomerTypeId?: string; clearLeadCustomerType?: boolean; note?: string } = {},
  ): Promise<{ updated: number; skipped: string[] }> {
    const ids = [...new Set(vendorIds)].slice(0, 200);
    const skipped: string[] = [];
    if (!ids.length) return { updated: 0, skipped };
    const explicitType = await this.vendors.resolveLeadCustomerType(organizationId, {
      leadCustomerTypeId: opts.leadCustomerTypeId,
      clearLeadCustomerType: opts.clearLeadCustomerType,
    });
    const rows = await this.db
      .select({
        id: vendorProfiles.id,
        leadId: vendorProfiles.leadId,
        status: vendorProfiles.status,
        verdict: vendorProfiles.verdict,
        verdictSource: vendorProfiles.verdictSource,
        vendorKind: vendorProfiles.vendorKind,
        verifiedAt: vendorProfiles.verifiedAt,
      })
      .from(vendorProfiles)
      .where(and(eq(vendorProfiles.organizationId, organizationId), inArray(vendorProfiles.id, ids)));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const note = opts.note ? clip(opts.note, 300) : null;
    const now = new Date();
    let updated = 0;

    for (const id of ids) {
      const r = byId.get(id);
      if (!r) {
        skipped.push(id);
        continue;
      }
      if (decision === 'not_vendor') {
        if (r.status === 'removed' && r.verdictSource === 'human') {
          skipped.push(id);
          continue;
        }
        const verdict: VendorVerdict =
          r.verdict && VENDOR_REMOVE_VERDICTS.includes(r.verdict) ? r.verdict : r.verdict === 'buyer' ? 'buyer' : 'unclear';
        await this.db
          .update(vendorProfiles)
          .set({
            status: 'removed',
            verdict,
            verdictSource: 'human',
            verdictAt: now,
            verdictReason: note ?? 'Marked not a vendor by a person.',
            verdictConfidence: 1,
            updatedAt: now,
          })
          .where(eq(vendorProfiles.id, id));
        // Products published from this vendor stop being offered.
        await this.vendors.deactivateCatalogProducts(organizationId, { vendorIds: [id] });
        // Type: the person's choice; by default a vendor type is cleared, any other type stays.
        let leadType = explicitType;
        if (leadType === undefined && opts.clearLeadCustomerType !== false) {
          leadType = (await this.vendors.leadHasVendorType(organizationId, r.leadId)) ? null : undefined;
        }
        try {
          await this.vendors.applyNotVendorToLead(organizationId, r.leadId, leadType, userId, { stripLabels: true });
        } catch (err) {
          this.logger.warn(`[vendor-verdict] lead side of not-a-vendor failed for ${r.leadId}: ${(err as Error)?.message || err}`);
        }
        updated++;
      } else {
        if (r.status === 'active' && r.verdictSource === 'human' && r.verifiedAt) {
          skipped.push(id);
          continue;
        }
        const verdict: VendorVerdict =
          r.verdict && VENDOR_KEEP_VERDICTS.includes(r.verdict)
            ? r.verdict
            : r.vendorKind === 'service'
              ? 'service_vendor'
              : 'goods_vendor';
        await this.db
          .update(vendorProfiles)
          .set({
            status: 'active',
            mergedIntoId: null,
            verdict,
            verdictSource: 'human',
            verdictAt: now,
            verdictReason: note ?? 'Confirmed as a vendor by a person.',
            verdictConfidence: 1,
            verifiedAt: now,
            verifiedBy: userId,
            updatedAt: now,
          })
          .where(eq(vendorProfiles.id, id));
        updated++;
      }
    }
    if (updated) this.vendors.forgetPhoneCache(organizationId);
    return { updated, skipped };
  }
}
