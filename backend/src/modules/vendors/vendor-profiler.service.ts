import { Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  vendorCatalogues,
  vendorMedia,
  vendorOfferings,
  vendorProfiles,
  type VendorKind,
  type VendorOfferingEvidence,
  type VendorOfferingSource,
} from '../../core/database/schema/vendors.js';
import { leads } from '../../core/database/schema/leads.js';
import { conversations, messages } from '../../core/database/schema/conversations.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { ASSISTANT_CALL_TRANSCRIBED_EVENT, type AssistantCallTranscribedEvent } from '../assistant/assistant-events.js';
import { VendorsService, isSpendCapError, type AiOfferingInput } from './vendors.service.js';
import { VendorVerdictService } from './vendor-verdict.service.js';
import {
  VENDOR_MAX_ATTEMPTS,
  VENDOR_PROFILE_DEBOUNCE_MS,
  VENDOR_PROFILE_JOB,
  VENDOR_PROFILE_QUEUE,
  VENDOR_PROFILE_REQUESTED_EVENT,
  VENDOR_REMOVE_VERDICTS,
  type VendorProfileJobData,
  type VendorProfileReason,
  type VendorProfileRequestedEvent,
} from './vendor-suite.types.js';
import { groundedInCorpus } from './vendor-suite.util.js';

/** ai_usage_logs operation (service route: extraction). */
export const VENDOR_PROFILE_OPERATION = 'vendor_profile';

/** Inputs per run (cost guard). */
const MAX_MESSAGES = 60;
const MAX_TRANSCRIPTS = 5;
const MAX_PHOTO_LABELS = 30;
const MAX_OFFERINGS = 40;
/** Offerings below this AI confidence are not saved. */
const MIN_OFFERING_CONFIDENCE = 0.4;

const PROFILE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    categories: { type: 'array', items: { type: 'string' } },
    vendorKind: { type: 'string', enum: ['goods', 'service', 'other'] },
    company: { type: 'string' },
    city: { type: 'string' },
    offerings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          category: { type: 'string' },
          grade: { type: 'string' },
          sizes: { type: 'string' },
          thickness: { type: 'string' },
          quantity: { type: 'string' },
          rate: { type: 'string' },
          rateUnit: { type: 'string' },
          currency: { type: 'string' },
          notes: { type: 'string' },
          evidenceRef: { type: 'string' },
          confidence: { type: 'number' },
        },
        required: ['name', 'evidenceRef', 'confidence'],
      },
    },
  },
  required: ['summary', 'categories', 'offerings'],
};

const SYSTEM_PROMPT = [
  'You read what a SUPPLIER (vendor) of our business sent us: chat messages, call transcripts, photo captions and catalogue rows.',
  'List every product or service THEY offer to sell us, one item per product, using the names they use.',
  'For each item give only what the sources say: category (e.g. Granite, Marble, Tiles, Transport), grade, sizes, thickness,',
  'quantity available, rate (number), rateUnit (sqft, sqm, ton, piece, box…), currency (INR, USD…), short notes.',
  'evidenceRef is the id in square brackets of the message or call that says it (like m12 or c2); confidence 0 to 1.',
  'Never invent products, rates or numbers. Skip things THEY want to buy from us, greetings and our own messages.',
  'summary: one line in English, e.g. "Sells Alaska Gold and Kashmir White slabs; Kishangarh; rates from INR 95/sqft."',
  'categories: their 1–4 main categories. Write everything in English. Never include phone numbers.',
].join('\n');

interface ProfileAiOutput {
  summary?: string;
  categories?: string[];
  vendorKind?: VendorKind;
  company?: string;
  city?: string;
  offerings?: Array<{
    name?: string;
    category?: string;
    grade?: string;
    sizes?: string;
    thickness?: string;
    quantity?: string;
    rate?: string | number;
    rateUnit?: string;
    currency?: string;
    notes?: string;
    evidenceRef?: string;
    confidence?: number;
  }>;
}

const clip = (s: unknown, max: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const str = (v: unknown, max = 255): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

/**
 * Vendor profiler (plan §B): reads chat, photo captions, catalogue rows and call transcripts and
 * writes offerings (evidence + quoted_at), ai_summary and ai_categories. People's edits win.
 * Owner: be-core. Contract: docs/vendors/contracts.md §4.2. Queue: VENDOR_PROFILE_QUEUE.
 */
@Injectable()
export class VendorProfilerService {
  private readonly logger = new Logger(VendorProfilerService.name);

  constructor(
    private readonly dbService: DatabaseService,
    @Inject(forwardRef(() => VendorsService))
    private readonly vendors: VendorsService,
    @Inject(forwardRef(() => VendorVerdictService))
    private readonly verdicts: VendorVerdictService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Optional() @InjectQueue(VENDOR_PROFILE_QUEUE) private readonly queue?: Queue<VendorProfileJobData>,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /**
   * Debounced enqueue (jobId vendor-profile-<vendorId>, delay VENDOR_PROFILE_DEBOUNCE_MS; a manual
   * request runs at once). A waiting / delayed job is kept (its flags are widened). queued=false
   * when AI processing is off, the vendor is removed or there is no queue.
   */
  async requestProfile(
    organizationId: string,
    vendorId: string,
    reason: VendorProfileReason,
    opts: { withVerdict?: boolean; force?: boolean } = {},
  ): Promise<{ queued: boolean }> {
    if (!this.queue) return { queued: false };
    const settings = await this.vendors.getSuiteSettings(organizationId);
    if (!settings.aiProcessing) return { queued: false };
    const [p] = await this.db
      .select({ status: vendorProfiles.status })
      .from(vendorProfiles)
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, vendorId)))
      .limit(1);
    if (!p || p.status === 'removed') return { queued: false };

    const data: VendorProfileJobData = {
      organizationId,
      vendorId,
      reason,
      ...(opts.withVerdict ? { withVerdict: true } : {}),
      ...(opts.force ? { force: true } : {}),
    };
    const delay = reason === 'manual' ? 0 : VENDOR_PROFILE_DEBOUNCE_MS;
    let jobId = `vendor-profile-${vendorId}`;
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'waiting' || state === 'delayed' || state === 'prioritized' || state === 'waiting-children') {
        const prev = existing.data ?? data;
        const widened: VendorProfileJobData = {
          ...prev,
          ...(opts.withVerdict || prev.withVerdict ? { withVerdict: true } : {}),
          ...(opts.force || prev.force ? { force: true } : {}),
        };
        if (widened.withVerdict !== prev.withVerdict || widened.force !== prev.force) {
          await existing.updateData(widened).catch(() => undefined);
        }
        if (reason === 'manual' && state === 'delayed') await existing.promote().catch(() => undefined);
        return { queued: true };
      }
      if (state === 'active') {
        // The running job may have read its inputs already: queue one more run after it.
        jobId = `vendor-profile-${vendorId}-${Date.now()}`;
      } else {
        try {
          await existing.remove();
        } catch {
          jobId = `vendor-profile-${vendorId}-${Date.now()}`;
        }
      }
    }
    await this.queue.add(VENDOR_PROFILE_JOB, data, {
      jobId,
      delay,
      attempts: 1,
      removeOnComplete: 1000,
      removeOnFail: 1000,
    });
    return { queued: true };
  }

  @OnEvent(VENDOR_PROFILE_REQUESTED_EVENT, { async: true })
  async onProfileRequested(e: VendorProfileRequestedEvent): Promise<void> {
    if (!e?.organizationId || !e?.vendorId) return;
    try {
      await this.requestProfile(e.organizationId, e.vendorId, e.reason || 'message');
    } catch (err) {
      this.logger.warn(`[vendor-profiler] enqueue failed for ${e.vendorId}: ${(err as Error)?.message || err}`);
    }
  }

  /** A call transcript was saved: re-profile when the lead is a vendor. */
  @OnEvent(ASSISTANT_CALL_TRANSCRIBED_EVENT, { async: true })
  async onCallTranscribed(e: AssistantCallTranscribedEvent): Promise<void> {
    try {
      if (!e?.organizationId) return;
      let leadId = e.leadId;
      if (!leadId && e.conversationId) {
        const [c] = await this.db
          .select({ leadId: conversations.activeLeadId })
          .from(conversations)
          .where(and(eq(conversations.organizationId, e.organizationId), eq(conversations.id, e.conversationId)))
          .limit(1);
        leadId = c?.leadId ?? null;
      }
      if (!leadId) return;
      const vendor = await this.vendors.findVendorByLead(e.organizationId, leadId);
      if (!vendor) return;
      await this.requestProfile(e.organizationId, vendor.id, 'call_transcript');
    } catch (err) {
      this.logger.warn(`[vendor-profiler] call transcript hook failed: ${(err as Error)?.message || err}`);
    }
  }

  /** When anything newer than the last profile arrived (messages, calls, photos, catalogues). */
  private async latestInputAt(organizationId: string, vendorId: string, conversationId: string | null): Promise<Date | null> {
    const rows = (await this.db.execute(sql`
      select greatest(
        ${conversationId ? sql`(select max(created_at) from ${messages} where conversation_id = ${conversationId} and deleted_at is null
            and (sender_type = 'customer' or coalesce(metadata->>'isCallRecording', 'false') = 'true'))` : sql`null::timestamptz`},
        (select max(updated_at) from ${vendorMedia} where vendor_id = ${vendorId} and deleted_at is null),
        (select max(finished_at) from ${vendorCatalogues} where vendor_id = ${vendorId} and status = 'done'),
        (select max(updated_at) from ${vendorOfferings} where vendor_id = ${vendorId} and organization_id = ${organizationId} and source in ('pdf', 'website', 'group'))
      )::text as at
    `)) as unknown as Array<{ at: string | null }>;
    return rows[0]?.at ? new Date(rows[0].at) : null;
  }

  /**
   * The job body. Returns skipped = not_found | removed | ai_off | max_attempts | up_to_date |
   * not_vendor | no_input | spend_cap | error.
   */
  async profileVendor(
    organizationId: string,
    vendorId: string,
    opts: { withVerdict?: boolean; force?: boolean } = {},
  ): Promise<{ offerings: number; summary: string | null; skipped?: string }> {
    const [p] = await this.db
      .select({
        id: vendorProfiles.id,
        leadId: vendorProfiles.leadId,
        status: vendorProfiles.status,
        verdict: vendorProfiles.verdict,
        company: vendorProfiles.company,
        city: vendorProfiles.city,
        website: vendorProfiles.website,
        vendorKind: vendorProfiles.vendorKind,
        aiSummary: vendorProfiles.aiSummary,
        aiSummaryEditedAt: vendorProfiles.aiSummaryEditedAt,
        profiledAt: vendorProfiles.profiledAt,
        profileAttempts: vendorProfiles.profileAttempts,
        conversationId: leads.conversationId,
        leadName: leads.name,
      })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, vendorId)))
      .limit(1);
    if (!p) return { offerings: 0, summary: null, skipped: 'not_found' };
    if (p.status === 'removed') return { offerings: 0, summary: p.aiSummary, skipped: 'removed' };
    const settings = await this.vendors.getSuiteSettings(organizationId);
    if (!settings.aiProcessing) return { offerings: 0, summary: p.aiSummary, skipped: 'ai_off' };
    if (!opts.force && p.profileAttempts >= VENDOR_MAX_ATTEMPTS) {
      return { offerings: 0, summary: p.aiSummary, skipped: 'max_attempts' };
    }
    if (!opts.force && p.profiledAt) {
      const latest = await this.latestInputAt(organizationId, vendorId, p.conversationId);
      if (!latest || latest.getTime() <= p.profiledAt.getTime()) {
        return { offerings: 0, summary: p.aiSummary, skipped: 'up_to_date' };
      }
    }

    const markDone = (patch: Partial<typeof vendorProfiles.$inferInsert> = {}) =>
      this.db
        .update(vendorProfiles)
        .set({ profiledAt: new Date(), profileAttempts: 0, profileError: null, updatedAt: new Date(), ...patch })
        .where(eq(vendorProfiles.id, vendorId));
    const markFailed = (error: string, countAttempt: boolean) =>
      this.db
        .update(vendorProfiles)
        .set({
          profileError: error.slice(0, 500),
          ...(countAttempt ? { profileAttempts: sql`${vendorProfiles.profileAttempts} + 1` as unknown as number } : {}),
          updatedAt: new Date(),
        })
        .where(eq(vendorProfiles.id, vendorId));

    try {
      // Vendor check first when asked, or when it never ran. Not-a-vendor → no extraction.
      if (opts.withVerdict || !p.verdict) {
        const v = await this.verdicts.checkVendor(organizationId, vendorId, { force: false });
        if (VENDOR_REMOVE_VERDICTS.includes(v.verdict)) {
          await markDone();
          return { offerings: 0, summary: p.aiSummary, skipped: 'not_vendor' };
        }
      }

      const input = await this.gather(organizationId, p.id, p.conversationId);
      if (!input.hasInput) {
        await markDone();
        return { offerings: 0, summary: p.aiSummary, skipped: 'no_input' };
      }

      const prompt = [
        `Vendor: ${clip(p.company || p.leadName || 'unknown', 120)}${p.city ? ` (${clip(p.city, 60)})` : ''}`,
        p.website ? `Website: ${clip(p.website, 200)}` : null,
        '',
        input.text,
      ]
        .filter((l) => l !== null)
        .join('\n');
      const out = await this.aiCore.generateStructured<ProfileAiOutput>(
        organizationId,
        VENDOR_PROFILE_OPERATION,
        prompt,
        PROFILE_SCHEMA,
        SYSTEM_PROMPT,
        'high',
      );

      const items = this.toOfferings(out, input);
      let recorded = 0;
      for (let i = 0; i < items.length; i += 10) {
        const res = await this.vendors.recordOfferingsFromAi(organizationId, p.leadId, items.slice(i, i + 10), {
          source: 'ai',
        });
        recorded += res.recorded.length;
      }

      const summary = str(out?.summary, 1000);
      const categories = [...new Set((Array.isArray(out?.categories) ? out.categories : []).map((c) => str(c, 60)).filter((c): c is string => !!c))].slice(0, 6);
      const patch: Partial<typeof vendorProfiles.$inferInsert> = { aiCategories: categories };
      if (!p.aiSummaryEditedAt && summary) patch.aiSummary = summary;
      if (!p.company && str(out?.company)) patch.company = str(out?.company);
      if (!p.city && str(out?.city)) patch.city = str(out?.city);
      const kind = out?.vendorKind;
      if (p.vendorKind === 'goods' && (kind === 'service' || kind === 'other') && recorded === 0) patch.vendorKind = kind;
      await markDone(patch);
      return { offerings: recorded, summary: patch.aiSummary ?? p.aiSummary };
    } catch (err) {
      const msg = String((err as Error)?.message || err);
      if (isSpendCapError(err)) {
        // Not a failed try; the error is kept and the run stops (backfill prints where to resume).
        await markFailed(`AI spend cap reached: ${msg}`, false).catch(() => undefined);
        throw err;
      }
      this.logger.warn(`[vendor-profiler] profile failed for ${vendorId}: ${msg}`);
      await markFailed(msg, true).catch(() => undefined);
      return { offerings: 0, summary: p.aiSummary, skipped: 'error' };
    }
  }

  /** The sources, as a prompt with [m#] / [c#] ids, plus the maps back to message / call evidence. */
  private async gather(organizationId: string, vendorId: string, conversationId: string | null) {
    const [msgs, calls, photos, catalogueRows] = await Promise.all([
      conversationId
        ? this.db
            .select({ id: messages.id, at: messages.createdAt, content: messages.content, metadata: messages.metadata })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, conversationId),
                eq(messages.senderType, 'customer'),
                eq(messages.isInternal, false),
                isNull(messages.deletedAt),
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(MAX_MESSAGES)
        : Promise.resolve([]),
      conversationId
        ? this.db
            .select({
              id: messages.id,
              at: messages.createdAt,
              transcript: sql<string | null>`left(${messages.metadata}->>'transcript', 1500)`,
            })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, conversationId),
                eq(messages.isInternal, true),
                isNull(messages.deletedAt),
                sql`coalesce(${messages.metadata}->>'isCallRecording', 'false') = 'true'`,
                sql`coalesce(${messages.metadata}->>'transcript', '') <> ''`,
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(MAX_TRANSCRIPTS)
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
            eq(vendorMedia.vendorId, vendorId),
            isNull(vendorMedia.deletedAt),
            sql`coalesce(${vendorMedia.caption}, ${vendorMedia.aiCaption}, ${vendorMedia.productName}, ${vendorMedia.aiProductName}) is not null`,
          ),
        )
        .orderBy(desc(vendorMedia.createdAt))
        .limit(MAX_PHOTO_LABELS)
        .catch(() => [] as Array<{ name: string | null; caption: string | null }>),
      // Catalogue / group rows are saved as offerings by their readers; the profiler only reads them.
      this.db
        .select({ rawName: vendorOfferings.rawName, rate: vendorOfferings.rate, rateUnit: vendorOfferings.rateUnit, source: vendorOfferings.source })
        .from(vendorOfferings)
        .where(and(eq(vendorOfferings.vendorId, vendorId), sql`${vendorOfferings.status} <> 'rejected'`))
        .orderBy(desc(vendorOfferings.updatedAt))
        .limit(60),
    ]);

    const refs = new Map<string, { kind: 'message' | 'call'; id: string; at: Date; excerpt: string }>();
    const lines: string[] = [];
    let corpus = '';
    const chrono = [...msgs].reverse();
    chrono.forEach((m, i) => {
      const meta = (m.metadata ?? {}) as Record<string, unknown>;
      const media = typeof meta.mediaType === 'string' && meta.mediaType !== 'text' ? String(meta.mediaType) : null;
      const caption = typeof meta.caption === 'string' ? meta.caption : '';
      const raw = String(m.content ?? '');
      const text = clip(raw.startsWith('[') ? caption : raw || caption, 500);
      if (!text && !media) return;
      const ref = `m${i + 1}`;
      refs.set(ref, { kind: 'message', id: m.id, at: new Date(m.at), excerpt: clip(text, 200) });
      lines.push(`[${ref}] ${new Date(m.at).toISOString().slice(0, 10)}${media ? ` (${media})` : ''}: ${text}`);
      corpus += ` ${text}`;
    });
    const callLines: string[] = [];
    [...calls].reverse().forEach((c, i) => {
      if (!c.transcript) return;
      const ref = `c${i + 1}`;
      refs.set(ref, { kind: 'call', id: c.id, at: new Date(c.at), excerpt: clip(c.transcript, 200) });
      callLines.push(`[${ref}] ${new Date(c.at).toISOString().slice(0, 10)}: ${clip(c.transcript, 1500)}`);
      corpus += ` ${c.transcript}`;
    });
    const photoLines = photos
      .map((ph) => [ph.name, ph.caption].filter(Boolean).join(' — '))
      .filter(Boolean)
      .map((t) => {
        corpus += ` ${t}`;
        return `- ${clip(t, 200)}`;
      });
    const rowLines = catalogueRows.map((o) => {
      corpus += ` ${o.rawName}`;
      return `- ${clip(o.rawName, 120)}${o.rate ? ` — ${o.rate}${o.rateUnit ? `/${o.rateUnit}` : ''}` : ''}${o.source ? ` (${o.source})` : ''}`;
    });

    const text = [
      'Messages from the vendor (oldest first):',
      lines.length ? lines.join('\n') : '- none',
      '',
      'Call transcripts:',
      callLines.length ? callLines.join('\n') : '- none',
      '',
      'Their photos (AI captions):',
      photoLines.length ? photoLines.join('\n') : '- none',
      '',
      'Products already on file (catalogue / earlier):',
      rowLines.length ? rowLines.join('\n') : '- none',
    ].join('\n');
    return {
      text,
      refs,
      corpus,
      hasInput: lines.length > 0 || callLines.length > 0 || photoLines.length > 0 || rowLines.length > 0,
    };
  }

  /** AI items → recordOfferingsFromAi input, grounded in the sources, with evidence + quoted_at. */
  private toOfferings(
    out: ProfileAiOutput | null | undefined,
    input: { refs: Map<string, { kind: 'message' | 'call'; id: string; at: Date; excerpt: string }>; corpus: string },
  ): AiOfferingInput[] {
    const items: AiOfferingInput[] = [];
    for (const o of (Array.isArray(out?.offerings) ? out.offerings : []).slice(0, MAX_OFFERINGS)) {
      const name = str(o?.name, 200);
      if (!name) continue;
      const confidence = Number(o?.confidence);
      if (Number.isFinite(confidence) && confidence < MIN_OFFERING_CONFIDENCE) continue;
      if (!groundedInCorpus(name, input.corpus)) continue;
      const ref = input.refs.get(String(o?.evidenceRef ?? '').replace(/[[\]\s]/g, ''));
      const evidence: VendorOfferingEvidence | null = ref ? { kind: ref.kind, ref: ref.id, excerpt: ref.excerpt } : null;
      const source: VendorOfferingSource = ref?.kind === 'call' ? 'call' : ref ? 'chat' : 'ai';
      items.push({
        name,
        grade: str(o?.grade, 64),
        sizes: str(o?.sizes, 1000),
        thickness: str(o?.thickness, 128),
        quantity: str(o?.quantity, 1000),
        rate: o?.rate != null && String(o.rate).trim() ? String(o.rate) : null,
        rateUnit: str(o?.rateUnit, 32),
        currency: str(o?.currency, 8),
        notes: str(o?.notes, 2000),
        categoryLabel: str(o?.category, 120),
        evidence,
        quotedAt: ref?.at ?? null,
        confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : null,
        source,
      });
    }
    return items;
  }
}
