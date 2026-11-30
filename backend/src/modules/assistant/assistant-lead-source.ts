/**
 * WS-D's one door to the lead context pack (rule 3: one loader, adapters allowed).
 *
 * The pack is WS-B's `AssistantPackService` and the price check is WS-B's
 * `AssistantCompanionService.run('price_check', …)`, reached through the Nest tokens bound in
 * assistant-core.module.ts:
 *   { provide: ASSISTANT_PACK_PORT, useExisting: AssistantPackService },
 *   { provide: ASSISTANT_COMPANION_PORT, useExisting: AssistantCompanionService },
 */
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { historyLineText } from '../ai/utils/history-line.util.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantDirectivesService } from './assistant-directives.service.js';
import { UUID_RE, visibleLeadIdsFor, type ScopeViewer } from './assistant-scope.util.js';
import type { AssistantBlock, AssistantLanguage, LeadPack, LeadPackMessage, PricingVerdict } from './assistant.types.js';

export const ASSISTANT_PACK_PORT = 'ASSISTANT_PACK_PORT';
export const ASSISTANT_COMPANION_PORT = 'ASSISTANT_COMPANION_PORT';

/** WS-B AssistantPackService (structural subset WS-D uses). */
export interface AssistantPackPort {
  load(orgId: string, leadId: string, viewer: ScopeViewer, opts?: { depth?: 'card' | 'brief' | 'full'; now?: Date }): Promise<LeadPack>;
  version(orgId: string, leadId: string): Promise<string>;
  invalidate(leadId: string): Promise<void>;
}

/** WS-B AssistantCompanionService (structural subset WS-D uses). */
export interface AssistantCompanionPort {
  run(
    viewer: ScopeViewer,
    name: string,
    args: Record<string, unknown>,
    opts?: { lang?: AssistantLanguage; surface?: string; now?: Date },
  ): Promise<{ result: unknown; blocks: AssistantBlock[] } | null>;
}

type PricingBlock = Extract<AssistantBlock, { type: 'pricing' }>;

/**
 * The one rate line a draft may carry ("Makrana White: ₹220 /sqft"), only when the price check
 * said `ok` (rule 6). List price first, else the top of the recently quoted range.
 */
export function rateLineFromPricing(block: PricingBlock | null | undefined): { verdict: PricingVerdict; line: string | null } {
  if (!block) return { verdict: 'no_data', line: null };
  if (block.verdict !== 'ok') return { verdict: block.verdict, line: null };
  const parts = block.rows
    .map((r) => {
      const rate = r.listPrice ?? r.observed?.max ?? null;
      if (rate === null || !Number.isFinite(rate) || rate <= 0) return null;
      const cur = r.currency === 'INR' || !r.currency ? '₹' : `${r.currency} `;
      return `${r.name}: ${cur}${Math.round(rate * 100) / 100}${r.unit ? ` /${r.unit}` : ''}`;
    })
    .filter((x): x is string => !!x);
  return { verdict: 'ok', line: parts.length ? parts.slice(0, 3).join('; ') : null };
}

/** One stored chat row as a pack message (voice notes carry their transcript, spec §3.2). */
export function packMessageFromRow(r: Record<string, unknown>): LeadPackMessage {
  const meta = (r.metadata && typeof r.metadata === 'object' ? r.metadata : {}) as Record<string, any>;
  const media = String(r.media_type || meta.mediaType || '').toLowerCase();
  const sender = String(r.sender_type || '');
  const from: LeadPackMessage['from'] = sender === 'customer' ? 'customer' : sender === 'ai' || sender === 'bot' ? 'bot' : 'us';
  const at = r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || '');
  if (media === 'audio' || media === 'voice' || media === 'ptt') {
    const t = typeof meta.transcript === 'string' ? meta.transcript.trim() : '';
    return { id: String(r.id || ''), from, at, kind: 'voice', text: t ? `[voice note] ${t}`.slice(0, 240) : '[voice note, not transcribed]' };
  }
  const text = historyLineText({ senderType: sender, content: r.content, metadata: meta });
  const kind: LeadPackMessage['kind'] = media === 'image' || media === 'photo' ? 'photo' : media === 'document' || media === 'doc' ? 'doc' : 'text';
  return { id: String(r.id || ''), from, at, kind, text: (text || (media ? `[${media}]` : '')).slice(0, 240) };
}

/** The last customer message that carries words (coach is suppressed without one, spec §3.4 #7). */
export function lastCustomerText(pack: Pick<LeadPack, 'lastMessages'>): { id: string; text: string } | null {
  const last = [...pack.lastMessages].reverse().find((m) => m.from === 'customer');
  if (!last) return null;
  if (last.kind === 'photo' || last.kind === 'doc') return null;
  if (last.kind === 'voice' && !last.text.startsWith('[voice note] ')) return null;
  const text = last.kind === 'voice' ? last.text.replace(/^\[voice note\]\s*/, '') : last.text;
  return text.trim() ? { id: last.id, text: text.trim() } : null;
}

@Injectable()
export class AssistantLeadSource {
  private readonly logger = new Logger(AssistantLeadSource.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
    private readonly context: AssistantContextService,
    private readonly directives: AssistantDirectivesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private port<T>(token: string): T | null {
    try {
      return this.moduleRef.get<T>(token, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** 404 unless the member may see the lead (their scope + leads an instruction gave them). */
  async assertVisible(viewer: ScopeViewer, leadId: string): Promise<void> {
    if (!UUID_RE.test(leadId || '')) throw new NotFoundException('Lead not found or not visible to you');
    const ok = await visibleLeadIdsFor(this.db, this.context, this.directives, viewer, [leadId]);
    if (!ok.has(leadId)) throw new NotFoundException('Lead not found or not visible to you');
  }

  /** The lead's pack (WS-B AssistantPackService through ASSISTANT_PACK_PORT). Scope-checked there. */
  async pack(viewer: ScopeViewer, leadId: string, depth: 'card' | 'brief' | 'full' = 'brief'): Promise<LeadPack> {
    const p = this.port<AssistantPackPort>(ASSISTANT_PACK_PORT);
    if (!p) throw new Error('ASSISTANT_PACK_PORT is not bound (AssistantCoreModule)');
    return p.load(viewer.organizationId, leadId, viewer, { depth });
  }

  /** Cache version for a lead (WS-B recipe when bound; else last message / update time). */
  async version(orgId: string, leadId: string): Promise<string> {
    const p = this.port<AssistantPackPort>(ASSISTANT_PACK_PORT);
    if (p) return p.version(orgId, leadId);
    const r = ((await this.db
      .execute(sql`
        SELECT GREATEST(COALESCE(c.last_message_at, 'epoch'), COALESCE(l.updated_at, 'epoch')) AS v
        FROM leads l LEFT JOIN conversations c ON c.id = l.conversation_id
        WHERE l.organization_id = ${orgId} AND l.id = ${leadId} LIMIT 1`)
      .catch(() => [])) as unknown as Array<{ v: unknown }>)[0];
    const v = r?.v instanceof Date ? r.v.toISOString() : String(r?.v ?? '0');
    return v;
  }

  async invalidate(leadId: string): Promise<void> {
    await this.port<AssistantPackPort>(ASSISTANT_PACK_PORT)
      ?.invalidate(leadId)
      .catch(() => undefined);
  }

  /** Rate line for "Include rate": only after price_check said ok (WS-B companion). */
  async rateLine(viewer: ScopeViewer, pack: LeadPack, lang: AssistantLanguage): Promise<{ verdict: PricingVerdict; line: string | null }> {
    const c = this.port<AssistantCompanionPort>(ASSISTANT_COMPANION_PORT);
    if (!c) return { verdict: 'no_data', line: null };
    const items = pack.pricing.listed.length
      ? pack.pricing.listed.slice(0, 3).map((p) => ({ productId: p.productId, name: p.name }))
      : pack.wants.products.slice(0, 3).map((name) => ({ name }));
    if (!items.length) return { verdict: 'no_data', line: null };
    try {
      const out = await c.run(viewer, 'price_check', { leadId: pack.card.id, items }, { lang });
      const block = out?.blocks.find((b): b is PricingBlock => b.type === 'pricing');
      return rateLineFromPricing(block);
    } catch (err) {
      this.logger.warn(`price_check for draft failed: ${String(err)}`);
      return { verdict: 'no_data', line: null };
    }
  }
}
