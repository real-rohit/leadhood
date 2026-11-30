/**
 * Companion tool handlers (spec §3.4): lead_dossier, next_move, price_check, quote_draft, call_prep,
 * send_template_pick, schedule_followup, lead_timeline, stock_lookup. Rule-made; the only model
 * calls live in WS-D (coach / summary). Each returns `{ result, blocks }` for the hub's tool loop and
 * the companion endpoints. MCP tools run through McpExecutorService as the member (lazy via
 * ModuleRef, so this service can live in AssistantCoreModule without a module cycle).
 */
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { loadOrgTimezone, zonedDateKey } from '../../shared/utils/org-timezone.util.js';
import { McpExecutorService } from '../mcp/mcp-executor.service.js';
import { tr, type MessageKey } from '../task-engine/i18n/translate.js';
import { AssistantContextService } from './assistant-context.service.js';
import { composerChips, humanOwned, prepSources, rankNextMove } from './assistant-next.util.js';
import { chip, clip } from './assistant-pack.util.js';
import { AssistantPackService } from './assistant-pack.service.js';
import { observedLine, priceCheck, sameProduct, type PriceItemAsk } from './assistant-price.util.js';
import { mcpActorFor, UUID_RE, type ScopeViewer } from './assistant-scope.util.js';
import { parseWhen } from './assistant-when.util.js';
import { cachedPrepKey } from './assistant-prep.util.js';
import type {
  AssistantBlock,
  AssistantLanguage,
  AssistantSurface,
  LeadCard,
  LeadPack,
  PricingVerdict,
  QuoteDraft,
  StockItem,
  TemplateOption,
  TimelineItem,
} from './assistant.types.js';

export type ToolOutcome = { result: unknown; blocks: AssistantBlock[] };
export type CompanionOptions = { lang?: AssistantLanguage; surface?: AssistantSurface; now?: Date };

/** Same shape as the hub's confirm hold (`assistant:confirm:<id>`), plus the quote chain state. */
export type CompanionHold = {
  orgId: string;
  userId: string;
  tool: string;
  args: Record<string, unknown>;
  summary: string;
  kind?: 'confirm' | 'draft' | 'quote';
  leadId?: string | null;
  /** quote: the draft PI created at preview time; Confirm only generates + sends. */
  proformaId?: string | null;
  /** quote: the step that failed last time; 'send' → Retry skips generate. */
  failedStep?: 'generate' | 'send';
  continueAfter?: boolean;
};

const CONFIRM_TTL = 3600;
const FOCUS_TTL = 6 * 3600;
const DAY = 24 * 3600_000;
const WINDOW_MS = DAY;

type Row = Record<string, unknown>;
const rows = (r: unknown): Row[] => (r as Row[]) || [];
const iso = (v: unknown): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (args: Record<string, unknown>, k: string): string | undefined => {
  const v = args[k];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};

/**
 * Providers that can send approved templates. Same rule as the shared follow-up policy
 * (followup-lifecycle.service.ts: "Evolution has no 24h window limit"; only DoubleTick / WABA is
 * windowed and has templates; no instance found → Evolution).
 */
export const TEMPLATE_PROVIDERS = new Set(['doubletick', 'meta_cloud']);

/** Pure: can this provider send templates, and is the 24 h window closed (last customer message ≥ 24 h, or none)? */
export function templateWindow(provider: string | null, lastCustomerAt: string | null, now = Date.now()): { capable: boolean; windowClosed: boolean } {
  const capable = !!provider && TEMPLATE_PROVIDERS.has(provider.toLowerCase());
  const windowClosed = !lastCustomerAt || now - new Date(lastCustomerAt).getTime() >= WINDOW_MS;
  return { capable, windowClosed };
}

@Injectable()
export class AssistantCompanionService {
  private readonly logger = new Logger(AssistantCompanionService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly moduleRef: ModuleRef,
    private readonly context: AssistantContextService,
    private readonly pack: AssistantPackService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private get executor(): McpExecutorService {
    return this.moduleRef.get(McpExecutorService, { strict: false });
  }

  private async mcp(viewer: ScopeViewer, name: string, args: Record<string, unknown>): Promise<{ ok: boolean; data: Record<string, unknown>; error?: string }> {
    const res = await this.executor.call(mcpActorFor(viewer), name, args);
    const data = obj(res.structuredContent);
    if (res.isError) return { ok: false, data, error: typeof data.error === 'string' ? data.error : 'Tool failed' };
    return { ok: true, data };
  }

  private async lang(viewer: ScopeViewer, opts: CompanionOptions): Promise<AssistantLanguage> {
    return opts.lang ?? (await this.context.languageOf(viewer.organizationId, viewer.userId));
  }

  /** Focus per surface (CONTRACT §4): `assistant:focus:<org>:<user>:<surface>`. */
  async setFocus(viewer: ScopeViewer, card: LeadCard, surface: AssistantSurface = 'agent'): Promise<void> {
    const focus = { leadId: card.id, conversationId: card.conversationId ?? null, name: card.displayName };
    await this.redis.set(`assistant:focus:${viewer.organizationId}:${viewer.userId}:${surface}`, JSON.stringify(focus), FOCUS_TTL).catch(() => undefined);
  }

  /** The org keeps stock in Leadhood (module flag or any stock item). */
  async opsStockOn(orgId: string): Promise<boolean> {
    const [r] = rows(
      await this.db
        .execute(
          sql`SELECT (COALESCE((o.settings->'enabledModules'->>'opsStock')::boolean, false) OR COALESCE((o.settings->'enabledModules'->>'stock')::boolean, false)
                   OR EXISTS (SELECT 1 FROM ops_stock_items s WHERE s.organization_id = o.id)) AS on_flag
              FROM organizations o WHERE o.id = ${orgId} LIMIT 1`,
        )
        .catch(() => []),
    );
    return r?.on_flag === true;
  }

  private async hold(viewer: ScopeViewer, hold: Omit<CompanionHold, 'orgId' | 'userId'>): Promise<string> {
    const id = randomUUID();
    const full: CompanionHold = { orgId: viewer.organizationId, userId: viewer.userId, continueAfter: false, ...hold };
    await this.redis.set(`assistant:confirm:${id}`, JSON.stringify(full), CONFIRM_TTL).catch(() => undefined);
    return id;
  }

  /** Dispatch for the hub's tool loop and the thin endpoints. Unknown name → null. */
  async run(viewer: ScopeViewer, name: string, args: Record<string, unknown>, opts: CompanionOptions = {}): Promise<ToolOutcome | null> {
    switch (name) {
      case 'lead_dossier':
        return this.leadDossier(viewer, args, opts);
      case 'next_move':
        return this.nextMove(viewer, args, opts);
      case 'price_check':
        return this.priceCheck(viewer, args, opts);
      case 'quote_draft':
        return this.quoteDraft(viewer, args, opts);
      case 'call_prep':
        return this.callPrep(viewer, args, opts);
      case 'send_template_pick':
        return this.templatePick(viewer, args, opts);
      case 'schedule_followup':
        return this.scheduleFollowup(viewer, args, opts);
      case 'lead_timeline':
        return this.leadTimeline(viewer, args, opts);
      case 'stock_lookup':
        return this.stockLookup(viewer, args, opts);
      default:
        return null;
    }
  }

  private leadId(args: Record<string, unknown>): string {
    const id = str(args, 'leadId');
    if (!id || !UUID_RE.test(id)) throw new NotFoundException({ message: 'Lead not found' });
    return id;
  }

  // ---- 1. lead_dossier ------------------------------------------------------------------

  async leadDossier(viewer: ScopeViewer, args: Record<string, unknown>, opts: CompanionOptions = {}): Promise<ToolOutcome> {
    const leadId = this.leadId(args);
    const depth = (str(args, 'depth') as 'card' | 'brief' | 'full' | undefined) ?? 'brief';
    const pack = await this.pack.load(viewer.organizationId, leadId, viewer, { depth });
    await this.setFocus(viewer, pack.card, opts.surface ?? 'agent');
    return { result: { lead: pack.card, pack }, blocks: [{ type: 'dossier', lead: pack.card, pack }] };
  }

  // ---- 2. next_move ---------------------------------------------------------------------

  async nextMove(viewer: ScopeViewer, args: Record<string, unknown>, opts: CompanionOptions = {}): Promise<ToolOutcome> {
    const leadId = this.leadId(args);
    const lang = await this.lang(viewer, opts);
    const [pack, tz] = await Promise.all([this.pack.load(viewer.organizationId, leadId, viewer, { depth: 'brief' }), loadOrgTimezone(this.db, viewer.organizationId)]);
    const block = rankNextMove(pack, lang, { now: opts.now, tz });
    const tpl = await this.templateCapability(viewer.organizationId, pack.card).catch(() => ({ capable: false, windowClosed: false }));
    block.chips = composerChips(pack.signals, lang, { templateCapable: tpl.capable, windowClosed: tpl.windowClosed, aiActive: pack.card.aiStatus === 'active' });
    block.similar = await this.similarLeads(viewer, pack).catch(() => []);
    return { result: { primary: block.primary, alternatives: block.alternatives, botAnswersAt: block.botAnswersAt, similar: block.similar }, blocks: [block] };
  }

  /**
   * ≤ 2 similar won / lost leads, structured only and restricted to `visibleLeadIds(viewer)`:
   * same product interest words or city, closed in the last 180 days.
   */
  async similarLeads(viewer: ScopeViewer, pack: LeadPack): Promise<NonNullable<Extract<AssistantBlock, { type: 'next' }>['similar']>> {
    const words = [...pack.wants.products, pack.wants.productInterest ?? ''].join(' ').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4).slice(0, 3);
    const city = pack.card.city ?? null;
    if (!words.length && !city) return [];
    const like = words.length ? sql.join(words.map((w) => sql`(COALESCE(l.customer_data->>'productInterest','') || ' ' || COALESCE(l.customer_data->>'product','')) ILIKE ${`%${w}%`}`), sql` OR `) : sql`false`;
    const r = rows(
      await this.db
        .execute(
          sql`
          SELECT l.id, l.name, l.phone, s.kind, l.created_at, l.updated_at,
                 (SELECT array_agg(st.name ORDER BY a.created_at) FROM lead_activities a JOIN lead_stages st ON st.id = NULLIF(a.metadata->>'toStageId','')::uuid
                    WHERE a.lead_id = l.id AND a.type = 'stage_change') AS stage_path,
                 (SELECT a.type FROM lead_activities a WHERE a.lead_id = l.id AND a.type IN ('call','meeting','note_added') ORDER BY a.created_at DESC LIMIT 1) AS last_activity,
                 (SELECT max(p.sent_at) FROM proforma_invoices p WHERE p.lead_id = l.id) AS last_quote_at
          FROM leads l JOIN lead_stages s ON s.id = l.stage_id
          WHERE l.organization_id = ${viewer.organizationId} AND l.deleted_at IS NULL AND l.id <> ${pack.card.id}::uuid
            AND s.kind IN ('won','lost') AND l.updated_at > now() - interval '180 days'
            AND ((${like}) ${city ? sql`OR COALESCE(l.customer_data->>'city', l.customer_data->>'location') ILIKE ${city}` : sql``})
          ORDER BY (s.kind = 'won') DESC, l.updated_at DESC LIMIT 8`,
        )
        .catch(() => []),
    );
    if (!r.length) return [];
    const ok = await this.pack.visibleLeadIds(viewer, r.map((x) => String(x.id)));
    const cards = await this.context.leadCards(viewer.organizationId, r.filter((x) => ok.has(String(x.id))).map((x) => String(x.id)));
    const byId = new Map(cards.map((c) => [c.id, c]));
    return r
      .filter((x) => byId.has(String(x.id)))
      .slice(0, 2)
      .map((x) => {
        const created = new Date(String(x.created_at)).getTime();
        const updated = new Date(String(x.updated_at)).getTime();
        const kind = String(x.kind) === 'won' ? ('won' as const) : ('lost' as const);
        const lastOutboundKind = x.last_quote_at ? ('quote' as const) : x.last_activity === 'call' ? ('call' as const) : x.last_activity === 'meeting' ? ('visit' as const) : x.last_activity ? ('message' as const) : null;
        return {
          leadId: String(x.id),
          displayName: byId.get(String(x.id))!.displayName,
          outcome: kind,
          stagePath: Array.isArray(x.stage_path) ? (x.stage_path as string[]).slice(-4) : [],
          daysToWin: kind === 'won' && Number.isFinite(created) && Number.isFinite(updated) ? Math.max(1, Math.round((updated - created) / DAY)) : null,
          lastOutboundKind,
        };
      });
  }

  // ---- 3. price_check --------------------------------------------------------------------

  private items(args: Record<string, unknown>, pack: LeadPack): PriceItemAsk[] {
    const raw = Array.isArray(args.items) ? (args.items as unknown[]) : [];
    const items = raw
      .map((x) => obj(x))
      .map((x) => ({ productId: str(x, 'productId') ?? null, name: str(x, 'name') ?? null, qty: num(x.qty), unit: str(x, 'unit') ?? null }))
      .filter((x) => x.productId || x.name);
    if (items.length) return items;
    return pack.pricing.listed.map((p) => ({ productId: p.productId, name: p.name, qty: null, unit: p.unit ?? null }));
  }

  async priceCheck(viewer: ScopeViewer, args: Record<string, unknown>, opts: CompanionOptions = {}): Promise<ToolOutcome> {
    const leadId = this.leadId(args);
    const lang = await this.lang(viewer, opts);
    const pack = await this.pack.load(viewer.organizationId, leadId, viewer, { depth: 'full' });
    const items = this.items(args, pack);
    if (!items.length) {
      const block: AssistantBlock = { type: 'pricing', lead: pack.card, rows: [], authority: pack.pricing.authority, configured: false, verdict: 'no_data', note: tr(lang, 'assistant.price.noProducts') };
      return { result: { verdict: 'no_data', note: block.note, action: 'pick_products' }, blocks: [block] };
    }
    // Observed tier per item (pack holds it for the lead's products; other names are looked up now).
    const observed = await Promise.all(
      items.map(async (it) => {
        const known = pack.pricing.observed.find((o) => sameProduct(o, it));
        if (known) return known;
        const extra = await this.pack.observedRates(viewer.organizationId, leadId, pack.card.conversationId ?? null, [{ productId: it.productId ?? '', name: it.name ?? '', unit: it.unit }], opts.now).catch(() => []);
        return extra[0] ?? null;
      }),
    );
    const rulesRows = rows(
      await this.db.execute(sql`SELECT product_id, rule_type, minimum_price, discount_percentage, condition FROM pricing_rules WHERE organization_id = ${viewer.organizationId} AND is_active = true LIMIT 50`).catch(() => []),
    ).map((r) => ({ productId: (r.product_id as string) ?? null, ruleType: String(r.rule_type), minimumPrice: r.minimum_price as string, discountPercentage: r.discount_percentage as string, condition: obj(r.condition) }));
    const res = priceCheck(
      { items, listed: pack.pricing.listed, rules: rulesRows, authority: pack.pricing.authority, observed, askedPrice: num(args.askedPrice), discountPercent: num(args.discountPercent) },
      lang,
    );
    const lines = res.rows.filter((r) => r.observed).map((r) => observedLine({ ...r.observed!, name: r.name, unit: r.unit ?? null, productId: r.productId }, lang, r.currency === 'INR' ? '₹' : `${r.currency} `));
    const block: AssistantBlock = { type: 'pricing', lead: pack.card, rows: res.rows, authority: res.authority, configured: res.configured, verdict: res.verdict, authorityNote: res.authorityNote, note: res.note };
    const askBoss =
      res.verdict === 'ok'
        ? null
        : {
            question: `Rate check for ${pack.card.displayName}: ${items.map((i) => `${i.name || i.productId}${i.qty ? ` × ${i.qty}${i.unit ? ` ${i.unit}` : ''}` : ''}`).join(', ')}; asked ${args.askedPrice ?? '—'}; ${lines.join('; ') || 'no rate on record'}${res.rows[0]?.floorPrice ? `; floor ${res.rows[0].floorPrice}` : ''}${res.authority?.maxDiscountPercent ? `; allowed discount ${res.authority.maxDiscountPercent}%` : ''}`,
            leadIds: [leadId],
          };
    return { result: { verdict: res.verdict, configured: res.configured, rows: res.rows, observed: lines, authorityNote: res.authorityNote, askBoss }, blocks: [block] };
  }

  // ---- 4. quote_draft --------------------------------------------------------------------

  /**
   * prefill_proforma + price_check, then the draft PI is created (status draft, nothing numbered or
   * sent) so `preview_proforma` can render the real page; the hold keeps `proformaId` and Confirm
   * runs only generate → send. "Edit in Proforma" opens that draft. Below a configured floor → refused;
   * needs_approval → Ask the boss instead of Confirm.
   */
  async quoteDraft(viewer: ScopeViewer, args: Record<string, unknown>, opts: CompanionOptions = {}): Promise<ToolOutcome> {
    const leadId = this.leadId(args);
    const lang = await this.lang(viewer, opts);
    const pack = await this.pack.load(viewer.organizationId, leadId, viewer, { depth: 'full' });
    const quoteMode = await this.quoteMode(viewer.organizationId);
    if (quoteMode === 'off') return { result: { error: tr(lang, 'assistant.quote.off') }, blocks: [{ type: 'done', ok: false, text: tr(lang, 'assistant.quote.off') }] };
    const pre = await this.mcp(viewer, 'prefill_proforma', { leadId });
    if (!pre.ok) return { result: { error: pre.error }, blocks: [{ type: 'done', ok: false, text: String(pre.error).slice(0, 160) }] };
    const data = obj(pre.data.data);
    const prefilled = Array.isArray(data.items) ? (data.items as Row[]) : [];
    const asked = Array.isArray(args.items) ? (args.items as unknown[]).map((x) => obj(x)) : [];
    const discountPct = num(args.discountPercent);
    // Line items: the member's items (rate required) else the prefilled ones.
    const lines: Row[] = asked.length
      ? asked.map((a) => {
          const match = prefilled.find((p) => sameProduct({ productId: p.productId as string, name: p.description as string }, { productId: str(a, 'productId'), name: str(a, 'name') }));
          return {
            ...(match ?? {}),
            id: (match?.id as string) ?? randomUUID(),
            productId: str(a, 'productId') ?? match?.productId ?? null,
            description: str(a, 'name') ?? match?.description ?? '',
            qty: num(a.qty) ?? num(match?.qty) ?? 1,
            unit: str(a, 'unit') ?? match?.unit ?? 'sqft',
            rate: num(a.rate) ?? num(match?.rate) ?? 0,
            ...(discountPct !== null ? { discountPct } : {}),
            hsn: match?.hsn ?? '',
            extra: match?.extra ?? {},
          };
        })
      : prefilled.map((p) => ({ ...p, ...(discountPct !== null ? { discountPct } : {}) }));
    if (!lines.length || lines.some((l) => !num(l.rate))) {
      return { result: { error: tr(lang, 'assistant.quote.noItems') }, blocks: [{ type: 'done', ok: false, text: tr(lang, 'assistant.quote.noItems') }] };
    }
    // Price check every line against the floor / authority / observed tier.
    let verdict: PricingVerdict = 'ok';
    for (const l of lines) {
      const out = await this.priceCheck(viewer, { leadId, items: [{ productId: l.productId, name: l.description, qty: l.qty, unit: l.unit }], askedPrice: num(l.rate), discountPercent: discountPct }, { lang });
      const v = (out.result as { verdict: PricingVerdict }).verdict;
      if (v === 'below_floor') verdict = 'below_floor';
      else if (v === 'needs_approval' && verdict !== 'below_floor') verdict = 'needs_approval';
    }
    if (verdict === 'below_floor') return { result: { error: tr(lang, 'assistant.quote.belowFloor'), verdict }, blocks: [{ type: 'done', ok: false, text: tr(lang, 'assistant.quote.belowFloor') }] };

    const validityDays = num(args.validityDays);
    const draftData: Record<string, unknown> = {
      ...data,
      items: lines,
      ...(str(args, 'notes') ? { notes: str(args, 'notes') } : {}),
      ...(validityDays ? { terms: { ...obj(data.terms), validityDays } } : {}),
    };
    const created = await this.mcp(viewer, 'create_proforma', { leadId, templateId: pre.data.templateId, data: draftData });
    if (!created.ok) return { result: { error: created.error }, blocks: [{ type: 'done', ok: false, text: String(created.error).slice(0, 160) }] };
    const row = obj(created.data.proforma ?? created.data);
    const proformaId = String(row.id ?? '');
    const totals = obj(row.totals);
    const preview = proformaId ? await this.mcp(viewer, 'preview_proforma', { proformaId }).catch(() => null) : null;
    const draft: QuoteDraft = {
      items: lines.map((l) => ({ productId: (l.productId as string) ?? null, name: String(l.description || ''), qty: num(l.qty) ?? 1, unit: (l.unit as string) ?? null, rate: num(l.rate) ?? 0, amount: (num(l.qty) ?? 1) * (num(l.rate) ?? 0) })),
      subtotal: num(totals.itemsSubtotal) ?? lines.reduce((s, l) => s + (num(l.qty) ?? 1) * (num(l.rate) ?? 0), 0),
      gst: num(totals.taxTotal),
      total: num(totals.grandTotal) ?? num(row.grandTotal) ?? 0,
      currency: String(row.currency ?? 'INR'),
      validUntil: iso(row.validUntil),
      firmName: (obj(obj(row.snapshot).seller).name as string) ?? null,
      buyerName: (obj(data.buyer).name as string) ?? pack.card.displayName,
      buyerGstin: (obj(data.buyer).gstin as string) ?? null,
      hsn: lines.map((l) => l.hsn).filter(Boolean).join(', ') || null,
    };
    const summary = tr(lang, 'assistant.quote.summary', { lead: pack.card.displayName, items: String(lines.length), currency: draft.currency, total: String(Math.round(draft.total)) });
    const actionId = await this.hold(viewer, { tool: 'quote_draft', kind: 'quote', leadId, proformaId: proformaId || null, args: { leadId, proformaId, conversationId: pack.card.conversationId ?? null }, summary });
    await this.pack.invalidate(leadId);
    const block: AssistantBlock = {
      type: 'quote',
      lead: pack.card,
      draft,
      preview: preview?.ok ? { html: (preview.data.html as string) ?? null, imageUrl: null, pdfUrl: null } : null,
      verdict: verdict === 'needs_approval' ? 'needs_approval' : 'ok',
      actionId,
      proformaId: proformaId || null,
      resolved: null,
    };
    return { result: { held: true, actionId, proformaId, verdict: block.verdict, total: draft.total, note: verdict === 'needs_approval' ? tr(lang, 'assistant.quote.needsApproval') : 'Waiting for the member to check the preview and tap Confirm.' }, blocks: [block] };
  }

  /**
   * Confirm of a quote hold: generate → send, as the member. A later failure keeps the PI id
   * (`resolved:'partial'` + `failedStep`) and parks a fresh hold whose Confirm ("Retry send") reruns
   * only the missing steps: a hold that already generated skips straight to send.
   */
  async runQuoteHold(viewer: ScopeViewer, hold: CompanionHold, lang: AssistantLanguage): Promise<{ ok: boolean; block: AssistantBlock; text: string; error?: string }> {
    const proformaId = hold.proformaId || str(hold.args, 'proformaId');
    const leadId = hold.leadId || str(hold.args, 'leadId') || '';
    const [card] = leadId ? await this.pack.cards(viewer.organizationId, [leadId], viewer).catch(() => []) : [];
    const lead: LeadCard = card ?? { id: leadId, name: '', displayName: tr(lang, 'assistant.lead.newLead') };
    if (!proformaId) return { ok: false, text: tr(lang, 'assistant.quote.noItems'), block: { type: 'done', ok: false, text: tr(lang, 'assistant.quote.noItems') } };
    const fail = async (failedStep: 'generate' | 'send', error: string, number: string | null) => {
      const retryId = await this.hold(viewer, { ...hold, kind: 'quote', proformaId, failedStep, summary: hold.summary });
      const text = tr(lang, 'assistant.quote.partial', { number: number || '' });
      const block: AssistantBlock = {
        type: 'quote',
        lead,
        draft: { items: [], subtotal: 0, total: 0, currency: 'INR' },
        preview: null,
        verdict: 'ok',
        actionId: retryId,
        resolved: 'partial',
        proformaId,
        failedStep,
        pdfUrl: null,
      };
      return { ok: false, block, text, error };
    };
    let number: string | null = null;
    let total: number | null = null;
    let currency = 'INR';
    if (hold.failedStep !== 'send') {
      const gen = await this.mcp(viewer, 'generate_proforma', { proformaId });
      if (!gen.ok) return fail('generate', gen.error || 'generate failed', null);
      const row = obj(gen.data.proforma ?? gen.data);
      number = (row.number as string) ?? null;
      total = num(row.grandTotal);
      currency = String(row.currency ?? 'INR');
    }
    const sent = await this.mcp(viewer, 'send_proforma', { proformaId, ...(str(hold.args, 'conversationId') ? { conversationId: str(hold.args, 'conversationId') } : {}) });
    if (!sent.ok) return fail('send', sent.error || 'send failed', number);
    const sentRow = obj(sent.data.proforma ?? sent.data);
    number = number ?? ((sentRow.number as string) ?? null);
    const pdf = await this.mcp(viewer, 'get_proforma_pdf_link', { proformaId }).catch(() => null);
    if (leadId) await this.pack.invalidate(leadId);
    const text = tr(lang, 'assistant.quote.sent', { number: number || '' });
    return {
      ok: true,
      text,
      block: {
        type: 'quote',
        lead,
        draft: { items: [], subtotal: 0, total: total ?? num(sentRow.grandTotal) ?? 0, currency },
        preview: null,
        verdict: 'ok',
        actionId: null,
        resolved: 'confirmed',
        proformaId,
        pdfUrl: (pdf?.ok && ((pdf.data.url as string) ?? (pdf.data.pdfUrl as string))) || null,
      },
    };
  }

  private async quoteMode(orgId: string): Promise<'off' | 'draft' | 'draft_and_send'> {
    const [r] = rows(await this.db.execute(sql`SELECT settings->'assistantWatch'->>'quoteMode' AS mode FROM organizations WHERE id = ${orgId} LIMIT 1`).catch(() => []));
    const m = String(r?.mode || 'draft_and_send');
    return m === 'off' || m === 'draft' ? m : 'draft_and_send';
  }

  // ---- 5. call_prep (rule part) -----------------------------------------------------------

  async callPrep(viewer: ScopeViewer, args: Record<string, unknown>, opts: CompanionOptions = {}): Promise<ToolOutcome> {
    const leadId = this.leadId(args);
    const lang = await this.lang(viewer, opts);
    const pack = await this.pack.load(viewer.organizationId, leadId, viewer, { depth: 'brief' });
    const live = this.prepBlock(pack, lang, opts.now ?? new Date());
    // Nightly prep (WS-E) cached talking points for today: the live rule card plus those points.
    const cached = await this.cachedPrep(viewer.organizationId, leadId);
    const block = cached?.talkingPoints?.length ? { ...live, talkingPoints: cached.talkingPoints } : live;
    return { result: { goal: block.goal, facts: block.facts, questions: block.questions, nonTrivial: block.nonTrivial, promise: block.promise, quote: block.quote }, blocks: [block] };
  }

  /** Today's nightly prep block (assistant-prep.service), or null. */
  private async cachedPrep(orgId: string, leadId: string): Promise<Extract<AssistantBlock, { type: 'prep' }> | null> {
    try {
      const tz = await loadOrgTimezone(this.db, orgId);
      const raw = await this.redis.get(cachedPrepKey(orgId, leadId, zonedDateKey(new Date(), tz)));
      return raw ? (JSON.parse(raw) as Extract<AssistantBlock, { type: 'prep' }>) : null;
    } catch {
      return null;
    }
  }

  /** The rule-made prep card; `nonTrivial` = promise open OR quote waiting OR handoff < 24 h OR open directive. */
  prepBlock(pack: LeadPack, lang: AssistantLanguage, now = new Date(), directiveOpen = false): Extract<AssistantBlock, { type: 'prep' }> {
    const T = (k: string, p: Record<string, string> = {}) => tr(lang, `assistant.prep.${k}` as MessageKey, p);
    const promise = pack.commitments.find((c) => c.by === 'us') ?? null;
    const quote = pack.quotes.find((q) => q.sentAt && ['sent', 'viewed'].includes(q.status)) ?? null;
    const handoffFresh = !!pack.handoff && now.getTime() - new Date(pack.handoff.at).getTime() < DAY;
    const lastCustomer = [...pack.lastMessages].reverse().find((m) => m.from === 'customer');
    const ago = (at: string) => {
      const d = Math.floor((now.getTime() - new Date(at).getTime()) / DAY);
      return d === 0 ? tr(lang, 'assistant.move.today') : `${d} d`;
    };
    const goal = promise
      ? T('goal.promise', { text: clip(promise.text, 80) })
      : quote
        ? T('goal.quote', { number: quote.number || '' })
        : pack.signals.includes('visit_ask')
          ? T('goal.visit')
          : pack.signals.includes('silent_3d')
            ? T('goal.revive')
            : lastCustomer && pack.signals.some((s) => s === 'price_ask' || s === 'stock_ask' || s === 'objection')
              ? T('goal.reply')
              : T('goal.new');
    const facts: string[] = [];
    if (pack.handoff) facts.push(T('fact.handoff', { text: clip(pack.handoff.brief?.agentShould || pack.handoff.reason, 120) }));
    if (pack.wants.products.length || pack.wants.productInterest) facts.push(T('fact.wants', { text: [...pack.wants.products, pack.wants.qtyText, pack.wants.productInterest].filter(Boolean).join(', ') }));
    if (lastCustomer) facts.push(T('fact.said', { text: clip(lastCustomer.text, 120) }));
    if (pack.calls[0]?.summary) facts.push(T('fact.lastCall', { ago: ago(pack.calls[0].at), text: clip(pack.calls[0].summary, 120) }));
    for (const f of pack.memory.facts.slice(0, 3)) facts.push(f);
    const objections: string[] = [];
    const mem = pack.memory.summary.toLowerCase();
    if (pack.signals.includes('objection') || /mehenga|costly|expensive|budget|महंगा/.test(mem)) objections.push(tr(lang, 'assistant.chip.objection'));
    if (pack.signals.includes('competitor')) objections.push(T('q.compare'));
    const questions: string[] = [];
    if (!pack.wants.qtyText) questions.push(T('q.quantity'));
    if (!pack.wants.budgetText && !pack.pricing.observed.length) questions.push(T('q.budget'));
    if (quote) questions.push(T('q.quote'));
    if (pack.signals.includes('competitor') || pack.signals.includes('objection')) questions.push(T('q.compare'));
    if (!pack.openTasks.some((t) => t.kind === 'visit')) questions.push(T('q.visit'));
    questions.push(T('q.decision'));
    const o = pack.pricing.observed[0];
    return {
      type: 'prep',
      lead: pack.card,
      goal,
      facts: facts.slice(0, 6),
      promise: promise ? { text: promise.text, dueAt: promise.dueAt ?? null } : null,
      quote: quote ? { id: quote.id, number: quote.number ?? null, total: quote.total ?? null, currency: quote.currency ?? null, sentAt: quote.sentAt ?? null } : null,
      objections,
      questions: questions.slice(0, 3),
      priceBand: o ? T('priceBand', { text: `${o.name} ${Math.round(o.min)}–${Math.round(o.max)}${o.unit ? `/${o.unit}` : ''}` }) : null,
      bestWindow: pack.bestWindow ?? null,
      nonTrivial: !!promise || (!!quote && pack.signals.includes('quote_waiting')) || handoffFresh || directiveOpen,
      sources: prepSources(pack),
    };
  }

  // ---- 10. send_template_pick ---------------------------------------------------------------

  /** Can this lead's number send templates, and is the 24 h window closed? (state from the shared helper rules) */
  async templateCapability(orgId: string, card: Pick<LeadCard, 'conversationId' | 'providerInstanceId' | 'lastMessageAt'>): Promise<{ capable: boolean; windowClosed: boolean; instanceId: string | null; provider: string | null }> {
    const [inst] = rows(
      await this.db
        .execute(
          sql`
          SELECT w.id, w.provider FROM whatsapp_instances w
          WHERE w.organization_id = ${orgId}
          ORDER BY (w.provider_instance_id = ${card.providerInstanceId ?? ''}) DESC, w.is_default DESC, w.created_at ASC LIMIT 1`,
        )
        .catch(() => []),
    );
    const provider = (inst?.provider as string) ?? null;
    let lastCustomerAt: string | null = null;
    if (card.conversationId) {
      const [last] = rows(
        await this.db.execute(sql`SELECT max(created_at) AS at FROM messages WHERE conversation_id = ${card.conversationId}::uuid AND sender_type = 'customer' AND deleted_at IS NULL`).catch(() => []),
      );
      lastCustomerAt = iso(last?.at);
    }
    const { capable, windowClosed } = templateWindow(provider, lastCustomerAt);
    return { capable, windowClosed, instanceId: (inst?.id as string) ?? null, provider };
  }

  async templatePick(viewer: ScopeViewer, args: Record<string, unknown>, opts: CompanionOptions = {}): Promise<ToolOutcome> {
    const leadId = this.leadId(args);
    const lang = await this.lang(viewer, opts);
    const pack = await this.pack.load(viewer.organizationId, leadId, viewer, { depth: 'card' });
    const cap = await this.templateCapability(viewer.organizationId, pack.card);
    if (!cap.capable) return { result: { suppressed: true, note: tr(lang, 'assistant.template.notOnThisNumber') }, blocks: [] };
    if (!cap.windowClosed) return { result: { suppressed: true, note: tr(lang, 'assistant.template.windowOpen') }, blocks: [] };
    const purpose = str(args, 'purpose');
    const PURPOSE_MAP: Record<string, string[]> = {
      follow_up: ['enquiry_followup', 'general_checkin'],
      reengage: ['general_checkin', 'catalogue_followup'],
      quote: ['quote_reminder'],
      visit: ['visit_reminder'],
      greeting: ['general_checkin'],
    };
    const listed = await this.mcp(viewer, 'list_whatsapp_templates', { status: 'APPROVED', ...(cap.instanceId ? { instanceId: cap.instanceId } : {}) });
    const all = (Array.isArray(listed.data.templates) ? (listed.data.templates as Row[]) : []).filter((t) => String(t.status || '').toUpperCase() === 'APPROVED');
    const wanted = purpose ? PURPOSE_MAP[purpose] ?? [purpose] : pack.signals.includes('quote_waiting') ? ['quote_reminder'] : pack.signals.includes('visit_ask') ? ['visit_reminder'] : ['enquiry_followup', 'general_checkin'];
    const ranked = [...all].sort((a, b) => Number(wanted.includes(String(b.purpose))) - Number(wanted.includes(String(a.purpose))) || Number(a.category === 'MARKETING') - Number(b.category === 'MARKETING'));
    const vars = this.templateVars(pack.card);
    const options: TemplateOption[] = ranked.slice(0, 3).map((t) => ({
      id: String(t.id),
      name: String(t.name),
      language: (t.language as string) ?? null,
      preview: clip(this.fillTemplate(String(t.bodyText || ''), vars, obj(t.variableMap)), 400),
      costNote: tr(lang, 'assistant.template.costNote'),
    }));
    if (!options.length) {
      return { result: { options: [], note: tr(lang, 'assistant.template.none') }, blocks: [{ type: 'template', lead: pack.card, options: [], windowClosed: true, costNote: tr(lang, 'assistant.template.none') }] };
    }
    const pick = options[0];
    const actionId = pack.card.conversationId
      ? await this.hold(viewer, {
          tool: 'send_whatsapp_template',
          kind: 'confirm',
          leadId,
          args: { templateId: pick.id, conversationId: pack.card.conversationId },
          summary: tr(lang, 'assistant.template.sendConfirm', { name: pick.name, lead: pack.card.displayName }),
        })
      : null;
    const block: AssistantBlock = { type: 'template', lead: pack.card, options, windowClosed: true, preselectedId: pick.id, costNote: tr(lang, 'assistant.template.costNote') };
    const confirm: AssistantBlock[] = actionId ? [{ type: 'confirm', actionId, summary: tr(lang, 'assistant.template.sendConfirm', { name: pick.name, lead: pack.card.displayName }), tool: 'send_whatsapp_template' }] : [];
    return { result: { options, preselectedId: pick.id, held: !!actionId, actionId }, blocks: [block, ...confirm] };
  }

  private templateVars(card: LeadCard): Record<string, string> {
    const name = card.displayName;
    return { customer_name: name, first_name: name.split(/\s+/)[0] || name, company: '', product: card.productInterest ?? '', agent_name: '', business_name: '' };
  }

  /** {{var}} / {{1}} → value from the variable map (customer_name, first_name, product, static:<text>). */
  fillTemplate(body: string, vars: Record<string, string>, map: Record<string, unknown>): string {
    return body.replace(/\{\{\s*([\p{L}\p{N}_]+)\s*\}\}/gu, (_, key: string) => {
      const source = String(map[key] ?? key);
      if (source.startsWith('static:')) return source.slice(7);
      return vars[source] ?? vars[key] ?? `[${key}]`;
    });
  }

  // ---- 11. schedule_followup ------------------------------------------------------------------

  async scheduleFollowup(viewer: ScopeViewer, args: Record<string, unknown>, opts: CompanionOptions = {}): Promise<ToolOutcome> {
    const leadId = this.leadId(args);
    const lang = await this.lang(viewer, opts);
    const [card] = await this.pack.cards(viewer.organizationId, [leadId], viewer);
    if (!card) throw new NotFoundException({ message: 'Lead not found' });
    const tz = await loadOrgTimezone(this.db, viewer.organizationId);
    const when = parseWhen(str(args, 'when') ?? str(args, 'dueAt'), tz, opts.now ?? new Date());
    if (!when) return { result: { error: tr(lang, 'assistant.followup.whenUnclear') }, blocks: [{ type: 'done', ok: false, text: tr(lang, 'assistant.followup.whenUnclear') }] };
    const subject = str(args, 'subject') ?? tr(lang, 'assistant.followup.default', { name: card.displayName });
    const res = await this.mcp(viewer, 'create_followup', { leadId, dueAt: when.iso, subject });
    if (!res.ok) return { result: { error: res.error }, blocks: [{ type: 'done', ok: false, text: String(res.error).slice(0, 160) }] };
    await this.pack.invalidate(leadId);
    const label = new Date(when.iso).toLocaleString('en-IN', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
    const text = tr(lang, 'assistant.followup.set', { when: label, subject });
    return { result: { ok: true, dueAt: when.iso, subject, followupId: obj(res.data.followup ?? res.data).id ?? null }, blocks: [{ type: 'done', ok: true, text }] };
  }

  // ---- 12. lead_timeline -----------------------------------------------------------------------

  async leadTimeline(viewer: ScopeViewer, args: Record<string, unknown>, opts: CompanionOptions = {}): Promise<ToolOutcome> {
    const leadId = this.leadId(args);
    const lang = await this.lang(viewer, opts);
    const days = Math.min(365, Math.max(1, num(args.days) ?? 30));
    const limit = Math.min(20, Math.max(1, num(args.limit) ?? 20));
    const [card] = await this.pack.cards(viewer.organizationId, [leadId], viewer);
    if (!card) throw new NotFoundException({ message: 'Lead not found' });
    const T = (k: string, p: Record<string, string> = {}) => tr(lang, `assistant.timeline.${k}` as MessageKey, p);
    const r = rows(
      await this.db
        .execute(
          sql`
          SELECT * FROM (
            SELECT m.id::text AS id, m.created_at AS at, 'message' AS kind, m.sender_type AS who, left(m.content, 200) AS detail, (m.metadata->>'mediaType') AS extra, NULL::text AS by_name
            FROM messages m JOIN leads l ON l.conversation_id = m.conversation_id
            WHERE l.id = ${leadId}::uuid AND l.organization_id = ${viewer.organizationId} AND m.deleted_at IS NULL AND COALESCE(m.is_internal,false) = false AND m.created_at > now() - (${days}::int * interval '1 day')
            UNION ALL
            SELECT a.id::text, a.created_at, CASE WHEN a.type = 'call' THEN 'call' WHEN a.type = 'stage_change' THEN 'stage' WHEN a.type = 'assignment' THEN 'assigned' WHEN a.type = 'meeting' THEN 'visit' ELSE 'other' END,
                   a.type, left(COALESCE(a.metadata->>'summary', a.description), 200), (SELECT s.name FROM lead_stages s WHERE s.id = NULLIF(a.metadata->>'toStageId','')::uuid), u.name
            FROM lead_activities a LEFT JOIN users u ON u.id = a.performed_by_id
            WHERE a.lead_id = ${leadId}::uuid AND a.organization_id = ${viewer.organizationId} AND a.type <> 'note_added' AND a.created_at > now() - (${days}::int * interval '1 day')
            UNION ALL
            SELECT n.id::text, n.created_at, 'note', 'note', left(n.content, 200), NULL, u.name
            FROM lead_notes n LEFT JOIN users u ON u.id = n.created_by_id WHERE n.lead_id = ${leadId}::uuid AND n.created_at > now() - (${days}::int * interval '1 day')
            UNION ALL
            SELECT t.id::text, COALESCE(t.completed_at, t.created_at), CASE WHEN t.status = 'done' THEN 'task_done' ELSE 'task' END, t.task_type, left(t.title, 200), NULL, u.name
            FROM tasks t LEFT JOIN users u ON u.id = t.assigned_to_id
            WHERE t.lead_id = ${leadId}::uuid AND t.organization_id = ${viewer.organizationId} AND t.deleted_at IS NULL AND COALESCE(t.task_type,'') NOT IN ('fms','help_slip') AND COALESCE(t.completed_at, t.created_at) > now() - (${days}::int * interval '1 day')
            UNION ALL
            SELECT p.id::text, COALESCE(p.sent_at, p.created_at), 'quote', p.status, p.number, p.grand_total::text, NULL
            FROM proforma_invoices p WHERE p.lead_id = ${leadId}::uuid AND p.organization_id = ${viewer.organizationId} AND p.deleted_at IS NULL AND COALESCE(p.sent_at, p.created_at) > now() - (${days}::int * interval '1 day')
          ) x ORDER BY at DESC LIMIT ${limit}`,
        )
        .catch(() => []),
    );
    const items: TimelineItem[] = r.map((x) => {
      const kind = String(x.kind);
      const at = iso(x.at) ?? new Date().toISOString();
      const detail = x.detail ? clip(x.detail, 160) : null;
      switch (kind) {
        case 'message': {
          const voice = /audio|ptt|voice/.test(String(x.extra || '')) || /^\[audio\]$/i.test(String(x.detail || ''));
          const who = x.who === 'customer' ? card.displayName : x.who === 'ai' ? 'Bot' : null;
          return { id: String(x.id), at, kind: 'message', title: voice ? T('voice') : T('message'), detail, byName: who, source: chip('message', String(x.id), at, detail) };
        }
        case 'call':
          return { id: String(x.id), at, kind: 'call', title: T('call'), detail, byName: (x.by_name as string) ?? null, source: chip('call', String(x.id), at, detail) };
        case 'stage':
          return { id: String(x.id), at, kind: 'stage', title: T('stage', { stage: String(x.extra || '') }), detail: null, byName: (x.by_name as string) ?? null };
        case 'assigned':
          return { id: String(x.id), at, kind: 'other', title: T('assigned'), detail, byName: (x.by_name as string) ?? null };
        case 'visit':
          return { id: String(x.id), at, kind: 'visit', title: T('other'), detail, byName: (x.by_name as string) ?? null };
        case 'note':
          return { id: String(x.id), at, kind: 'note', title: T('note'), detail, byName: (x.by_name as string) ?? null, source: chip('note', String(x.id), at, detail) };
        case 'task':
        case 'task_done':
          return { id: String(x.id), at, kind: 'task', title: kind === 'task_done' ? T('taskDone') : T('task'), detail, byName: (x.by_name as string) ?? null, source: chip('task', String(x.id), at, detail) };
        case 'quote':
          return { id: String(x.id), at, kind: 'quote', title: T('quote', { number: String(x.detail || '') }), detail: `${x.who} · ${x.extra ?? ''}`.trim(), byName: null, source: chip('quote', String(x.id), at, String(x.detail || '')) };
        default:
          return { id: String(x.id), at, kind: 'other', title: T('other'), detail, byName: (x.by_name as string) ?? null };
      }
    });
    const block: AssistantBlock = { type: 'timeline', lead: card, items };
    return { result: { items: items.map((i) => ({ at: i.at, kind: i.kind, title: i.title, detail: i.detail, byName: i.byName })), empty: items.length ? undefined : tr(lang, 'assistant.timeline.nothingYet') }, blocks: [block] };
  }

  // ---- 13. stock_lookup -------------------------------------------------------------------------

  async stockLookup(viewer: ScopeViewer, args: Record<string, unknown>, opts: CompanionOptions = {}): Promise<ToolOutcome> {
    const lang = await this.lang(viewer, opts);
    const query = str(args, 'query') ?? '';
    if (!(await this.opsStockOn(viewer.organizationId))) {
      return { result: { error: tr(lang, 'assistant.stock.notEnabled') }, blocks: [{ type: 'done', ok: false, text: tr(lang, 'assistant.stock.notEnabled') }] };
    }
    const q = query.toLowerCase();
    const [blocks, items] = await Promise.all([this.mcp(viewer, 'search_blocks', { q: query }).catch(() => null), this.mcp(viewer, 'list_ops_stock_items', {}).catch(() => null)]);
    const out: StockItem[] = [];
    const blockRows = blocks?.ok ? (Array.isArray(blocks.data.blocks) ? (blocks.data.blocks as Row[]) : Array.isArray(blocks.data.result) ? (blocks.data.result as Row[]) : Array.isArray(blocks.data.items) ? (blocks.data.items as Row[]) : []) : [];
    for (const b of blockRows.slice(0, 6)) {
      const md = obj(b.metadata);
      out.push({
        lot: String(b.subjectKey ?? b.blockNumber ?? b.lot ?? ''),
        block: (md.block as string) ?? (b.subjectKey as string) ?? null,
        thickness: (md.thickness as string) ?? (md.thicknessMm ? `${md.thicknessMm} mm` : null),
        sqft: num(md.sqft ?? md.areaSqft ?? md.area) ?? 0,
        location: (md.location as string) ?? (md.yard as string) ?? (b.stepName as string) ?? null,
      });
    }
    const itemRows = items?.ok ? (Array.isArray(items.data.items) ? (items.data.items as Row[]) : Array.isArray(items.data.result) ? (items.data.result as Row[]) : []) : [];
    for (const it of itemRows) {
      const name = String(it.name || '');
      const aliases = Array.isArray(it.aliases) ? (it.aliases as string[]) : [];
      if (!q || name.toLowerCase().includes(q) || aliases.some((a) => String(a).toLowerCase().includes(q))) {
        out.push({ lot: name, block: null, thickness: null, sqft: num(it.onHand) ?? 0, location: it.unit ? String(it.unit) : null });
      }
      if (out.length >= 10) break;
    }
    const lines = out.map((s) => tr(lang, 'assistant.stock.inStock', { lot: s.lot, thickness: s.thickness ?? '', sqft: String(s.sqft), location: s.location ?? '' }).replace(/\s+,/g, ',').replace(/\(\)/g, '').trim());
    const block: AssistantBlock = { type: 'stock', items: out, query };
    return { result: { items: out, lines, empty: out.length ? undefined : tr(lang, 'assistant.stock.notFound') }, blocks: [block] };
  }

  // ---- shared: human-owned check for the panel / assist ----------------------------------------

  humanOwned(card: LeadCard): boolean {
    return humanOwned(card);
  }
}
