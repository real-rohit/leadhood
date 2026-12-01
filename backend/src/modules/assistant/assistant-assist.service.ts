/**
 * Companion endpoints (spec §3.7): the lead panel (SQL only, cached), POST /assistant/assist (rule
 * cards first, ONE model line streamed after for reply / objection / coach), pending call summaries
 * (the member confirms stage / follow-up). Every send through the agent still goes through the hub.
 */
import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { tr } from '../task-engine/i18n/translate.js';
import { AssistantBudgetService } from './assistant-budget.service.js';
import { assertBudgetAllowed, generateForService, runWithAiContext } from './assistant-ai.adapter.js';
import {
  assistCacheKey,
  botHandlesChat,
  buildAssistPrompt,
  draftBlockFrom,
  followUpWhenChips,
  isAssistIntent,
  LLM_INTENTS,
  toolsForIntent,
  type AssistIntent,
} from './assistant-assist.util.js';
import { AssistantCompanionService } from './assistant-companion.service.js';
import { AssistantContextService } from './assistant-context.service.js';
import { draftHasNumber } from './assistant-contract.util.js';
import { composerChips, rankNextMove } from './assistant-next.util.js';
import { chip, panelCacheKey } from './assistant-pack.util.js';
import { AssistantPackService } from './assistant-pack.service.js';
import { mcpActorFor, type ScopeViewer, UUID_RE } from './assistant-scope.util.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { ModuleRef } from '@nestjs/core';
import { McpExecutorService } from '../mcp/mcp-executor.service.js';
import type { AssistantBlock, AssistantLanguage, AssistantMessage, LeadCard, LeadPack, ProductCard } from './assistant.types.js';

const PANEL_TTL = 30 * 60;
const ASSIST_CARDS_TTL = 10 * 60;
const ASSIST_LLM_TTL = 3600;
const SUMMARY_TTL = 7 * 24 * 3600;
export const ASSIST_OP = 'staff_assistant_assist';

export type AssistRequest = {
  leadId: string;
  conversationId?: string;
  taskId?: string;
  intent: string;
  messageText?: string;
  currentDraft?: string;
  instruction?: string;
  variant?: string;
  providerInstanceId?: string;
  clientTurnId?: string;
};

export type AssistResponse = {
  cards: AssistantBlock[];
  cost: { llm: boolean; op?: string };
  cacheKey: string;
  expiresAt: string;
  note?: string | null;
  /** reply | objection | coach: the model line is still coming on the stream endpoint. */
  llm?: { pending: true; streamUrl: string } | null;
};

export type PanelResponse = { lead: LeadCard; blocks: AssistantBlock[]; chips: string[]; cached: boolean };

type SummaryBlock = Extract<AssistantBlock, { type: 'summary' }>;

type Row = Record<string, unknown>;
const rows = (r: unknown): Row[] => (r as Row[]) || [];

@Injectable()
export class AssistantAssistService {
  private readonly logger = new Logger(AssistantAssistService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly moduleRef: ModuleRef,
    private readonly context: AssistantContextService,
    private readonly pack: AssistantPackService,
    private readonly companion: AssistantCompanionService,
    @Optional() private readonly budget?: AssistantBudgetService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Lazy: AiModule is not imported by AssistantCoreModule (no module cycle); resolved at call time. */
  private get aiCore(): AiCoreService {
    return this.moduleRef.get(AiCoreService, { strict: false });
  }

  private lang(v: ScopeViewer): Promise<AssistantLanguage> {
    return this.context.languageOf(v.organizationId, v.userId);
  }

  // ---- GET /assistant/lead/:id/panel -----------------------------------------------------------

  /** `{ lead, blocks: [handoff?, next, dossier(brief), timeline(8)], chips, cached }` — SQL only. */
  async panel(viewer: ScopeViewer, leadId: string): Promise<PanelResponse> {
    await this.pack.assertVisible(viewer, leadId);
    const v = await this.pack.version(viewer.organizationId, leadId);
    const key = panelCacheKey(viewer.organizationId, leadId, v);
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) {
      try {
        return { ...(JSON.parse(cached) as PanelResponse), cached: true };
      } catch {
        /* rebuild */
      }
    }
    const lang = await this.lang(viewer);
    const [pack, tz] = await Promise.all([this.pack.load(viewer.organizationId, leadId, viewer, { depth: 'brief' }), loadOrgTimezone(this.db, viewer.organizationId)]);
    const blocks: AssistantBlock[] = [];
    if (pack.handoff) blocks.push(this.handoffBlock(pack, lang));
    const next = rankNextMove(pack, lang, { tz });
    const tpl = await this.companion.templateCapability(viewer.organizationId, pack.card).catch(() => ({ capable: false, windowClosed: false }));
    const chips = composerChips(pack.signals, lang, { templateCapable: tpl.capable, windowClosed: tpl.windowClosed, aiActive: pack.card.aiStatus === 'active' });
    next.chips = chips;
    next.cached = false;
    blocks.push(next);
    blocks.push({ type: 'dossier', lead: pack.card, pack });
    const timeline = await this.companion.leadTimeline(viewer, { leadId, days: 30, limit: 8 }, { lang }).catch(() => null);
    if (timeline) blocks.push(...timeline.blocks);
    const out: PanelResponse = { lead: pack.card, blocks, chips, cached: false };
    await this.redis.set(key, JSON.stringify(out), PANEL_TTL).catch(() => undefined);
    return out;
  }

  /** Handoff card from the pack: brief when the brief job ran, else reason + last customer message. */
  handoffBlock(pack: LeadPack, lang: AssistantLanguage): AssistantBlock {
    const h = pack.handoff!;
    const lastCustomer = [...pack.lastMessages].reverse().find((m) => m.from === 'customer');
    const customerSaid = h.brief?.customerSaid || lastCustomer?.text || '';
    return {
      type: 'handoff',
      lead: pack.card,
      reason: h.reason,
      category: h.category ?? null,
      customerSaid,
      agentShould: h.brief?.agentShould || tr(lang, 'assistant.handoff.ruleOnly', { text: customerSaid.slice(0, 120) }),
      suggestedReply: h.brief?.suggestedReply ?? null,
      taskId: h.taskId ?? null,
      briefState: h.brief ? 'brief' : 'rule',
      sources: [chip('task', h.taskId, h.at, h.reason), ...(lastCustomer ? [chip('message', lastCustomer.id, lastCustomer.at, lastCustomer.text)] : [])],
    };
  }

  // ---- POST /assistant/assist -----------------------------------------------------------------

  /** Rule cards at once; reply | objection | coach also get `llm.pending` for the stream endpoint. */
  async assist(viewer: ScopeViewer, req: AssistRequest): Promise<AssistResponse> {
    if (!isAssistIntent(req.intent)) throw new NotFoundException({ message: `Unknown intent: ${req.intent}` });
    const intent: AssistIntent = req.intent;
    await this.pack.assertVisible(viewer, req.leadId);
    if (req.clientTurnId) {
      const stored = await this.storedTurn(viewer, req.clientTurnId);
      if (stored.found && stored.result) return stored.result;
    }
    const lang = await this.lang(viewer);
    const version = await this.pack.version(viewer.organizationId, req.leadId);
    const cacheKey = assistCacheKey({ leadId: req.leadId, intent, version, messageText: req.messageText, currentDraft: req.currentDraft, instruction: req.instruction, variant: req.variant, language: lang });
    const expiresAt = new Date(Date.now() + ASSIST_CARDS_TTL * 1000).toISOString();
    const cardsKey = `assistant:assist:cards:${cacheKey}`;
    const wantsLlm = LLM_INTENTS.has(intent);
    const llm = wantsLlm ? ({ pending: true, streamUrl: '/assistant/assist/stream' } as const) : null;
    let out: AssistResponse | null = null;
    const cached = await this.redis.get(cardsKey).catch(() => null);
    if (cached) {
      try {
        const hit = JSON.parse(cached) as { cards: AssistantBlock[]; note: string | null };
        out = { cards: hit.cards, cost: { llm: false }, cacheKey, expiresAt, note: hit.note ?? null, llm };
      } catch {
        out = null;
      }
    }
    if (!out) {
      const { cards, note } = await this.ruleCards(viewer, req, intent, lang);
      await this.redis.set(cardsKey, JSON.stringify({ cards, note }), ASSIST_CARDS_TTL).catch(() => undefined);
      out = { cards, cost: { llm: false }, cacheKey, expiresAt, note, llm };
    }
    if (req.clientTurnId) await this.redis.set(this.turnKey(viewer, req.clientTurnId), JSON.stringify(out), ASSIST_CARDS_TTL).catch(() => undefined);
    return out;
  }

  /** Shared with the hub's chat turns: `assistant:turn:<org>:<user>:<clientTurnId>` (10 min). */
  turnKey(viewer: ScopeViewer, clientTurnId: string) {
    return `assistant:turn:${viewer.organizationId}:${viewer.userId}:${clientTurnId.slice(0, 80)}`;
  }

  /** GET /assistant/turns/:clientTurnId → the stored assist result (10 min) or `{ found: false }`. */
  async storedTurn(viewer: ScopeViewer, clientTurnId: string): Promise<{ found: boolean; result: AssistResponse | null }> {
    const raw = await this.redis.get(this.turnKey(viewer, clientTurnId)).catch(() => null);
    if (!raw) return { found: false, result: null };
    try {
      return { found: true, result: JSON.parse(raw) as AssistResponse };
    } catch {
      return { found: false, result: null };
    }
  }

  /** The rule cards for an intent (no model). */
  private async ruleCards(viewer: ScopeViewer, req: AssistRequest, intent: AssistIntent, lang: AssistantLanguage): Promise<{ cards: AssistantBlock[]; note: string | null }> {
    const cards: AssistantBlock[] = [];
    let note: string | null = null;
    const pack = await this.pack.load(viewer.organizationId, req.leadId, viewer, { depth: intent === 'price' ? 'full' : 'brief' });
    if (pack.handoff && (intent === 'reply' || intent === 'coach' || intent === 'overview')) cards.push(this.handoffBlock(pack, lang));
    if ((intent === 'reply' || intent === 'coach') && botHandlesChat(pack)) note = tr(lang, 'assistant.assist.botHandles');
    for (const tool of toolsForIntent(intent)) {
      try {
        if (tool === 'objection_help') {
          const said = req.messageText || [...pack.lastMessages].reverse().find((m) => m.from === 'customer')?.text || '';
          const help = await this.context.objectionHelp(viewer.organizationId, said);
          const pb = help.playbooks[0];
          cards.push({
            type: 'objection',
            lead: pack.card,
            said: said.slice(0, 300),
            playbook: pb ? { id: pb.type, name: pb.type, steps: String(pb.steps || '').split(/\n|;|\d\.\s/).map((s) => s.trim()).filter(Boolean).slice(0, 5) } : null,
            say: pb?.how ? [pb.how.slice(0, 300)] : [],
            battlecard: help.battlecard ? { id: help.battlecard.competitor, name: help.battlecard.competitor, points: [help.battlecard.differentiators.slice(0, 300)] } : null,
          });
          continue;
        }
        if (tool === 'products') {
          cards.push(await this.productsBlock(viewer, pack, req.messageText || req.instruction || null));
          continue;
        }
        if (tool === 'schedule_followup' && !req.instruction && !req.messageText) {
          cards.push({ type: 'chips', items: followUpWhenChips(lang) });
          continue;
        }
        const args: Record<string, unknown> =
          tool === 'schedule_followup'
            ? { leadId: req.leadId, when: req.instruction || req.messageText, subject: req.currentDraft || undefined }
            : tool === 'stock_lookup'
              ? { leadId: req.leadId, query: req.messageText || req.instruction || [...pack.wants.products, pack.wants.productInterest].filter(Boolean).join(' ') }
              : tool === 'lead_timeline'
                ? { leadId: req.leadId, days: 30 }
                : { leadId: req.leadId };
        const out = await this.companion.run(viewer, tool, args, { lang, surface: 'inbox' });
        if (out) cards.push(...out.blocks);
      } catch (err) {
        this.logger.debug(`assist rule tool ${tool} failed: ${String((err as Error)?.message || err)}`);
      }
    }
    return { cards, note };
  }

  /** The lead's own products as cards (products intent). */
  private async productsBlock(viewer: ScopeViewer, pack: LeadPack, query: string | null): Promise<AssistantBlock> {
    const ids = pack.pricing.listed.map((p) => p.productId).filter((id) => UUID_RE.test(id));
    let products: ProductCard[] = [];
    if (ids.length) {
      const idList = sql.join(ids.map((id) => sql`${id}::uuid`), sql` , `);
      const r = rows(
        await this.db
          .execute(sql`SELECT p.id, p.name, p.base_price, p.currency, (p.images->0->>'url') AS image_url, c.name AS category FROM products p LEFT JOIN product_categories c ON c.id = p.category_id WHERE p.organization_id = ${viewer.organizationId} AND p.id IN (${idList})`)
          .catch(() => []),
      );
      products = r.map((p) => ({ id: String(p.id), name: String(p.name), imageUrl: (p.image_url as string) ?? null, price: p.base_price ? `${p.currency ?? ''} ${p.base_price}`.trim() : null, category: (p.category as string) ?? null }));
    }
    if (!products.length && query) {
      const res = await this.moduleRef.get(McpExecutorService, { strict: false }).call(mcpActorFor(viewer), 'search_products', { query, limit: 6 }).catch(() => null);
      const list = res && !res.isError ? (((res.structuredContent as Row)?.products ?? (res.structuredContent as Row)?.results ?? []) as Row[]) : [];
      products = list.slice(0, 6).map((p) => ({ id: String(p.id), name: String(p.name), imageUrl: ((p.images as Row[])?.[0]?.url as string) ?? (p.imageUrl as string) ?? null, price: p.basePrice ? String(p.basePrice) : null, category: (p.category as string) ?? null }));
    }
    return { type: 'products', lead: pack.card, query, products, preselectedIds: products.map((p) => p.id) };
  }

  /**
   * POST /assistant/assist/stream (SSE): `blocks` with the rule cards at once, then one `blocks`
   * frame with the model line as a `draft` block (whole message, no deltas on Gemini), then
   * `message`. Over cap / model error → `message` with the rule cards and a note, never an error.
   */
  async assistStream(viewer: ScopeViewer, req: AssistRequest, write: (event: string, data: unknown) => void, first?: AssistResponse): Promise<void> {
    first = first ?? (await this.assist(viewer, req));
    write('blocks', { blocks: first.cards });
    const lang = await this.lang(viewer);
    let text = '';
    let note: string | null = first.note ?? null;
    let llmUsed = false;
    if (first.llm) {
      const line = await this.modelLine(viewer, req, first.cacheKey, lang).catch((err) => {
        this.logger.warn(`assist model line failed: ${String((err as Error)?.message || err)}`);
        return null;
      });
      if (line?.block) {
        write('blocks', { blocks: [line.block] });
        text = line.text;
        llmUsed = line.llm;
      } else note = note ?? tr(lang, 'assistant.assist.aiBusy');
    }
    const message: AssistantMessage = {
      id: req.clientTurnId || `assist-${first.cacheKey}`,
      role: 'assistant',
      text,
      blocks: first.cards,
      createdAt: new Date().toISOString(),
      meta: { op: llmUsed ? ASSIST_OP : undefined, llm: llmUsed, note },
    };
    write('message', { messages: [message] });
  }

  /** ONE model call per cache key (1 h). Returns the draft block; null when the bot owns the chat. */
  async modelLine(viewer: ScopeViewer, req: AssistRequest, cacheKey: string, lang: AssistantLanguage): Promise<{ block: AssistantBlock | null; text: string; llm: boolean } | null> {
    const pack = await this.pack.load(viewer.organizationId, req.leadId, viewer, { depth: 'brief' });
    if (botHandlesChat(pack) && req.intent !== 'coach') {
      return { block: { type: 'done', ok: true, text: tr(lang, 'assistant.assist.botHandles') }, text: '', llm: false };
    }
    const llmKey = `assistant:assist:llm:${cacheKey}`;
    const cached = await this.redis.get(llmKey).catch(() => null);
    const why = tr(lang, 'assistant.draft.ready');
    if (cached) return { block: draftBlockFrom(pack, cached, why, cacheKey, draftHasNumber(cached)), text: cached, llm: false };
    await assertBudgetAllowed(this.budget, viewer.organizationId, viewer.userId, ASSIST_OP);
    const [member, business] = await Promise.all([this.context.member(viewer.organizationId, viewer.userId), this.businessName(viewer.organizationId)]);
    const { system, user } = buildAssistPrompt({ intent: req.intent as AssistIntent, pack, messageText: req.messageText, currentDraft: req.currentDraft, instruction: req.instruction, memberName: member?.name, businessName: business });
    const res = await runWithAiContext({ userId: viewer.userId, leadId: req.leadId, intent: req.intent, surface: 'inbox' }, () =>
      generateForService(this.aiCore, viewer.organizationId, ASSIST_OP, [{ role: 'user', content: user, raw: true }], system, { userId: viewer.userId, timeoutMs: 12_000 }),
    );
    const text = String(res.text || '')
      .replace(/^["“”']+|["“”']+$/g, '')
      .trim()
      .slice(0, 700);
    if (!text) return { block: null, text: '', llm: true };
    await this.redis.set(llmKey, text, ASSIST_LLM_TTL).catch(() => undefined);
    return { block: draftBlockFrom(pack, text, why, cacheKey, draftHasNumber(text)), text, llm: true };
  }

  private async businessName(orgId: string): Promise<string | null> {
    const [r] = rows(await this.db.execute(sql`SELECT company_name FROM business_profiles WHERE organization_id = ${orgId} LIMIT 1`).catch(() => []));
    return (r?.company_name as string) ?? null;
  }

  // ---- pending call summaries (WS-D's job writes them; the member confirms here) ----------------

  private summariesKey(orgId: string, userId: string) {
    return `assistant:summaries:${orgId}:${userId}`;
  }

  /** For the call_summary job: park a summary block whose `needsConfirm` waits for the member. */
  async addPendingSummary(orgId: string, userId: string, block: SummaryBlock): Promise<void> {
    const noteId = block.noteId || block.lead.id;
    const key = this.summariesKey(orgId, userId);
    await this.redis.hset(key, noteId, JSON.stringify(block)).catch(() => undefined);
    await this.redis
      .getClient()
      .expire(key, SUMMARY_TTL)
      .catch(() => undefined);
  }

  /** GET /assistant/pending-summaries → summary blocks with `needsConfirm` for the member. */
  async pendingSummaries(viewer: ScopeViewer): Promise<{ blocks: SummaryBlock[] }> {
    const all = await this.redis
      .getClient()
      .hgetall(this.summariesKey(viewer.organizationId, viewer.userId))
      .catch(() => ({}) as Record<string, string>);
    const blocks: SummaryBlock[] = [];
    for (const raw of Object.values(all)) {
      try {
        const b = JSON.parse(raw) as SummaryBlock;
        if (b.needsConfirm) blocks.push(b);
      } catch {
        /* skip */
      }
    }
    return { blocks: blocks.sort((a, b) => (b.sources[0]?.at || '').localeCompare(a.sources[0]?.at || '')) };
  }

  /** POST /assistant/summaries/:noteId/apply {stageName?, followUp?} → runs the one confirm, then clears it. */
  async applySummary(viewer: ScopeViewer, noteId: string, body: { stageName?: string | null; followUp?: { dueAt: string; subject: string } | null }): Promise<{ ok: boolean; message: string }> {
    const lang = await this.lang(viewer);
    const key = this.summariesKey(viewer.organizationId, viewer.userId);
    const raw = await this.redis.hget(key, noteId).catch(() => null);
    if (!raw) return { ok: false, message: tr(lang, 'assistant.summary.notPending') };
    const block = JSON.parse(raw) as SummaryBlock;
    const executor = this.moduleRef.get(McpExecutorService, { strict: false });
    const actor = mcpActorFor(viewer);
    const stageName = body.stageName ?? block.needsConfirm?.stageName ?? null;
    const followUp = body.followUp ?? block.needsConfirm?.followUp ?? null;
    if (stageName) {
      const [stage] = rows(await this.db.execute(sql`SELECT id FROM lead_stages WHERE organization_id = ${viewer.organizationId} AND lower(name) = lower(${stageName}) LIMIT 1`).catch(() => []));
      if (stage?.id) {
        const res = await executor.call(actor, 'update_lead', { leadId: block.lead.id, stageId: String(stage.id) });
        if (res.isError) return { ok: false, message: String((res.structuredContent as Row)?.error || 'failed') };
      }
    }
    if (followUp?.dueAt) {
      const res = await executor.call(actor, 'create_followup', { leadId: block.lead.id, dueAt: followUp.dueAt, subject: followUp.subject || block.nextStep || 'Follow-up' });
      if (res.isError) return { ok: false, message: String((res.structuredContent as Row)?.error || 'failed') };
    }
    await this.redis.hdel(key, noteId).catch(() => undefined);
    await this.pack.invalidate(block.lead.id);
    return { ok: true, message: tr(lang, 'assistant.summary.applied') };
  }
}
