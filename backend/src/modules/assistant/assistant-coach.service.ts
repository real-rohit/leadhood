/**
 * Coach ("what do I say now", spec §3.4 #7) and the structured objection card (#8).
 *
 * - Coach: ONE model call (op staff_assistant_coach) per lead version + intent + customer line,
 *   cached 6 h; drills 3 a day; suppressed when the last customer message has no text (photo,
 *   untranscribed voice note). Precompute runs only from `assistant.coach.precompute` (WS-C emits
 *   it when the chat is open on the member's screen and a signal fired; ≤10/day there).
 * - Objection: playbook (word-overlap ranking) + battlecard rule-picked, then 2 lines from one
 *   model call (op staff_assistant_objection, cached 6 h). Model down → the card still shows the
 *   playbook steps.
 * Over budget / model error → `{ block: null, note }` (rule 8), never an HTTP error.
 */
import { createHash } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { OnEvent } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { loadOrgTimezone, zonedDateKey } from '../../shared/utils/org-timezone.util.js';
import type { AIMessage } from '../ai/providers/ai-provider.interface.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { tr } from '../task-engine/i18n/translate.js';
import { AssistantBudgetService } from './assistant-budget.service.js';
import { assertBudgetAllowed, generateForService, runWithAiContext } from './assistant-ai.adapter.js';
import {
  buildCoachPrompt,
  buildObjectionPrompt,
  parseCoachOutput,
  parseObjectionOutput,
  playbookSteps,
  type CoachLanguage,
} from './assistant-coach.prompt.js';
import { AssistantContextService, rankPlaybooks } from './assistant-context.service.js';
import { detectDraftLanguage } from './assistant-drafts.service.js';
import { AssistantLeadSource, lastCustomerText } from './assistant-lead-source.js';
import { chatStateLine } from './assistant-prompt.js';
import { UUID_RE, type ScopeViewer } from './assistant-scope.util.js';
import type { AssistantBlock, AssistantLanguage, LeadPack, SourceChip } from './assistant.types.js';

export const COACH_OP = 'staff_assistant_coach';
export const OBJECTION_OP = 'staff_assistant_objection';
export const COACH_TTL = 6 * 3600;
export const DRILLS_PER_DAY = 3;
/** Same name WS-C's listener uses (assistant-events.listener.ts ASSISTANT_COACH_PRECOMPUTE_EVENT). */
export const COACH_PRECOMPUTE_EVENT = 'assistant.coach.precompute';

export type CoachBlock = Extract<AssistantBlock, { type: 'coach' }>;
export type ObjectionBlock = Extract<AssistantBlock, { type: 'objection' }>;

export type CoachRequest = { leadId: string; customerText?: string; intent?: string; drill?: boolean; messageId?: string };
export type CoachResult = { block: CoachBlock | null; cached: boolean; note?: string | null };
export type ObjectionRequest = { said: string; leadId?: string };
export type ObjectionResult = { block: ObjectionBlock; cached: boolean; note?: string | null };

export type CoachPrecomputeEvent = { organizationId: string; userId?: string; assignedUserId?: string; leadId: string; conversationId?: string; messageId?: string };

type PlaybookRow = { id: string; objection_type: string; response_framework: string | null; goal: string | null; instructions: string | null };
type BattlecardRow = { id: string; competitor_name: string; differentiators: unknown };

/** Intent from the signals when the member did not pick one. */
export function coachIntent(intent: string | undefined, signals: string[]): string {
  const i = (intent || '').trim().toLowerCase();
  if (i) return i.slice(0, 40);
  if (signals.includes('objection') || signals.includes('competitor')) return 'objection';
  if (signals.includes('price_ask')) return 'price';
  if (signals.includes('buying_signal')) return 'close';
  if (signals.includes('silent_3d')) return 'revive';
  return 'reply';
}

/** The customer's language for the lines to say: the pack's, else from their messages. */
export function customerLanguageOf(pack: Pick<LeadPack, 'language' | 'lastMessages'>): CoachLanguage {
  if (pack.language === 'hindi' || pack.language === 'hinglish' || pack.language === 'english') return pack.language;
  const texts = pack.lastMessages.filter((m) => m.from === 'customer').map((m) => m.text);
  return texts.length ? detectDraftLanguage(texts) : 'other';
}

export const coachCacheKey = (orgId: string, leadId: string, version: string, intent: string, text: string) =>
  `assistant:coach:${orgId}:${leadId}:${createHash('sha1').update(JSON.stringify([version, intent, text])).digest('hex').slice(0, 20)}`;

export const objectionCacheKey = (orgId: string, said: string, playbookId: string | null, lang: string) =>
  `assistant:objection:${orgId}:${createHash('sha1').update(JSON.stringify([said.toLowerCase().trim(), playbookId, lang])).digest('hex').slice(0, 20)}`;

/** Battlecard differentiators are a jsonb string list (older rows: one string). */
export function battlecardPoints(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 5);
  if (typeof v === 'string' && v.trim()) return [v.trim().slice(0, 240)];
  return [];
}

@Injectable()
export class AssistantCoachService {
  private readonly logger = new Logger(AssistantCoachService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly moduleRef: ModuleRef,
    private readonly context: AssistantContextService,
    private readonly leads: AssistantLeadSource,
    @Optional() private readonly budget?: AssistantBudgetService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Lazy: AssistantCoreModule does not import AiModule (no module cycle). */
  private get aiCore(): AiCoreService {
    return this.moduleRef.get(AiCoreService, { strict: false });
  }

  private async lang(viewer: ScopeViewer): Promise<AssistantLanguage> {
    return this.context.languageOf(viewer.organizationId, viewer.userId).catch(() => 'english' as const);
  }

  private async playbooks(orgId: string, said: string): Promise<{ book: PlaybookRow | null; card: BattlecardRow | null }> {
    const [books, cards] = await Promise.all([
      this.db
        .execute(sql`
          SELECT id, objection_type, response_framework, goal, instructions FROM objection_playbooks
          WHERE organization_id = ${orgId} AND is_active = true LIMIT 100`)
        .catch(() => []) as unknown as Promise<PlaybookRow[]>,
      this.db
        .execute(sql`
          SELECT id, competitor_name, differentiators FROM competitor_battlecards
          WHERE organization_id = ${orgId} AND approved = true LIMIT 100`)
        .catch(() => []) as unknown as Promise<BattlecardRow[]>,
    ]);
    const [book] = rankPlaybooks(said, books.map((b) => ({ ...b, text: `${b.objection_type} ${b.instructions || ''} ${b.goal || ''}` })), 1);
    const lower = said.toLowerCase();
    const card = cards.find((c) => c.competitor_name && lower.includes(c.competitor_name.toLowerCase())) ?? null;
    return { book: book ?? null, card };
  }

  /** ≤3 drills per member per org day; false when the cap is used up. */
  private async takeDrill(viewer: ScopeViewer): Promise<boolean> {
    const day = zonedDateKey(new Date(), await loadOrgTimezone(this.db, viewer.organizationId).catch(() => 'Asia/Kolkata'));
    const key = `assistant:coachdrill:${viewer.organizationId}:${viewer.userId}:${day}`;
    try {
      const client = this.redis.getClient();
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, 36 * 3600);
      return n <= DRILLS_PER_DAY;
    } catch {
      return true;
    }
  }

  async coach(viewer: ScopeViewer, req: CoachRequest, opts: { background?: boolean } = {}): Promise<CoachResult> {
    const org = viewer.organizationId;
    const lang = await this.lang(viewer);
    const pack = await this.leads.pack(viewer, req.leadId, 'brief');
    const picked = req.messageId ? pack.lastMessages.find((m) => m.id === req.messageId && m.from === 'customer') : null;
    const target = req.customerText?.trim()
      ? { id: picked?.id ?? '', text: req.customerText.trim() }
      : picked && picked.kind !== 'photo' && picked.kind !== 'doc' && !picked.text.startsWith('[voice note, not')
        ? { id: picked.id, text: picked.text.replace(/^\[voice note\]\s*/, '') }
        : lastCustomerText(pack);
    if (!target && !req.drill) return { block: null, cached: false, note: tr(lang, 'assistant.coach.noText') };
    const said = target?.text ?? '';
    const intent = req.drill ? 'drill' : coachIntent(req.intent, pack.signals);
    const version = await this.leads.version(org, req.leadId).catch(() => String(Date.now()));
    const key = coachCacheKey(org, req.leadId, version, intent, said);
    if (!req.drill) {
      const hit = await this.redis.get(key).catch(() => null);
      if (hit) {
        try {
          return { block: JSON.parse(hit) as CoachBlock, cached: true };
        } catch {
          /* recompute */
        }
      }
    } else if (!(await this.takeDrill(viewer))) {
      return { block: null, cached: false, note: tr(lang, 'assistant.coach.drillLimit', { n: DRILLS_PER_DAY }) };
    }
    try {
      await assertBudgetAllowed(this.budget, org, viewer.userId, COACH_OP);
    } catch {
      return { block: null, cached: false, note: tr(lang, 'assistant.llm.overBudget') };
    }

    const { book, card } = await this.playbooks(org, said);
    const customerLanguage = customerLanguageOf(pack);
    const tz = await loadOrgTimezone(this.db, org).catch(() => 'Asia/Kolkata');
    const brief = [
      pack.handoff?.brief ? `Handed over: ${pack.handoff.reason}. Customer said: ${pack.handoff.brief.customerSaid}. Agent should: ${pack.handoff.brief.agentShould}` : '',
      pack.memory.summary ? `Summary: ${pack.memory.summary.slice(0, 500)}` : '',
      ...pack.commitments.slice(0, 2).map((c) => `${c.by === 'us' ? 'We promised' : 'Customer said'}: ${c.text}`),
      pack.quotes[0] ? `Quote ${pack.quotes[0].number || ''} ${pack.quotes[0].status}` : '',
      pack.calls[0]?.summary ? `Last call: ${pack.calls[0].summary}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const member = await this.context.member(org, viewer.userId);
    const { system, user } = buildCoachPrompt({
      memberName: member?.name ?? null,
      memberLanguage: lang,
      customerLanguage,
      leadName: pack.card.displayName,
      stage: pack.card.stage ?? null,
      wants: [pack.wants.products.join(', '), pack.wants.productInterest].filter(Boolean).join(' — ') || null,
      intent,
      customerText: said,
      chat: pack.lastMessages.map((m) => ({ from: m.from, text: m.text })),
      brief: brief || null,
      signals: pack.signals,
      playbooks: book ? [{ name: book.objection_type, steps: book.response_framework, goal: book.goal, how: book.instructions }] : [],
      battlecard: card ? { name: card.competitor_name, points: battlecardPoints(card.differentiators) } : null,
      chatState: chatStateLine(pack.card.aiStatus, pack.card.aiAutoResumeAt, tz),
      drill: !!req.drill,
    });
    let out;
    try {
      const messages: AIMessage[] = [{ role: 'user', content: user, raw: true }];
      const res = await runWithAiContext({ userId: viewer.userId, leadId: req.leadId, intent, surface: opts.background ? 'precompute' : 'inbox' }, () =>
        generateForService(this.aiCore, org, COACH_OP, messages, system, { forceJson: true, userId: viewer.userId, timeoutMs: 12_000 }),
      );
      out = parseCoachOutput(res.text);
    } catch (err) {
      this.logger.warn(`coach failed for lead ${req.leadId}: ${String((err as Error)?.message || err)}`);
      return { block: null, cached: false, note: tr(lang, 'assistant.llm.busy') };
    }
    if (!out.say.length) return { block: null, cached: false, note: tr(lang, 'assistant.llm.busy') };
    const sources: SourceChip[] = [];
    if (target?.id) sources.push({ type: 'message', id: target.id, excerpt: said.slice(0, 160), state: 'excerpt' });
    if (book) sources.push({ type: 'rule', id: book.id, excerpt: book.objection_type, state: 'excerpt' });
    const block: CoachBlock = {
      type: 'coach',
      lead: pack.card,
      intent,
      say: out.say.map((s) => ({ text: s.text, lang: req.drill ? customerLanguage : detectDraftLanguage([s.text]), why: s.why })),
      ...(out.avoid.length ? { avoid: out.avoid } : {}),
      sources,
      sendable: true,
    };
    if (!req.drill) await this.redis.set(key, JSON.stringify(block), COACH_TTL).catch(() => undefined);
    return { block, cached: false };
  }

  /** Structured objection card (objection_help upgrade). leadId optional (scope-checked when given). */
  async objection(viewer: ScopeViewer, req: ObjectionRequest): Promise<ObjectionResult> {
    const org = viewer.organizationId;
    const lang = await this.lang(viewer);
    const said = (req.said || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    const pack = req.leadId && UUID_RE.test(req.leadId) ? await this.leads.pack(viewer, req.leadId, 'card').catch(() => null) : null;
    const { book, card } = await this.playbooks(org, said);
    const playbook = book ? { id: book.id, name: book.objection_type, steps: playbookSteps(book.response_framework) } : null;
    const battlecard = card ? { id: card.id, name: card.competitor_name, points: battlecardPoints(card.differentiators) } : null;
    const customerLanguage: CoachLanguage = pack ? customerLanguageOf(pack) : said ? detectDraftLanguage([said]) : 'other';
    const base: ObjectionBlock = { type: 'objection', lead: pack?.card ?? null, said, playbook, say: [], battlecard };
    if (!said) return { block: base, cached: false, note: tr(lang, 'assistant.coach.noText') };
    const key = objectionCacheKey(org, said, playbook?.id ?? null, customerLanguage);
    const hit = await this.redis.get(key).catch(() => null);
    if (hit) {
      try {
        return { block: { ...base, say: JSON.parse(hit) as string[] }, cached: true };
      } catch {
        /* recompute */
      }
    }
    const noPlaybookNote = playbook ? null : tr(lang, 'assistant.objection.noPlaybook');
    try {
      await assertBudgetAllowed(this.budget, org, viewer.userId, OBJECTION_OP);
    } catch {
      return { block: base, cached: false, note: tr(lang, 'assistant.llm.overBudget') };
    }
    try {
      const { system, user } = buildObjectionPrompt({
        said,
        customerLanguage,
        playbook: book ? { name: book.objection_type, steps: playbookSteps(book.response_framework), goal: book.goal, how: book.instructions } : null,
        battlecard: battlecard ? { name: battlecard.name, points: battlecard.points } : null,
        leadName: pack?.card.displayName ?? null,
        wants: pack ? pack.wants.products.join(', ') || pack.wants.productInterest || null : null,
      });
      const messages: AIMessage[] = [{ role: 'user', content: user, raw: true }];
      const res = await runWithAiContext({ userId: viewer.userId, leadId: req.leadId, intent: 'objection', surface: 'agent' }, () =>
        generateForService(this.aiCore, org, OBJECTION_OP, messages, system, { forceJson: true, userId: viewer.userId, timeoutMs: 12_000 }),
      );
      const say = parseObjectionOutput(res.text);
      if (say.length) await this.redis.set(key, JSON.stringify(say), COACH_TTL).catch(() => undefined);
      return { block: { ...base, say }, cached: false, note: say.length ? noPlaybookNote : tr(lang, 'assistant.llm.busy') };
    } catch (err) {
      this.logger.warn(`objection lines failed: ${String((err as Error)?.message || err)}`);
      return { block: base, cached: false, note: tr(lang, 'assistant.llm.busy') };
    }
  }

  /** For the hub's tool loop: `coach` and `objection_help` → `{ result, blocks }`. */
  async runTool(viewer: ScopeViewer, name: 'coach' | 'objection_help', args: Record<string, unknown>): Promise<{ result: unknown; blocks: AssistantBlock[] }> {
    const s = (k: string) => (typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined);
    if (name === 'coach') {
      const r = await this.coach(viewer, { leadId: s('leadId') || '', customerText: s('customerText'), intent: s('intent'), drill: args.drill === true });
      return r.block
        ? { result: { say: r.block.say.map((x) => x.text), avoid: r.block.avoid ?? [], shown: true }, blocks: [r.block] }
        : { result: { note: r.note || 'No coach card' }, blocks: [] };
    }
    const r = await this.objection(viewer, { said: s('objection') || '', leadId: s('leadId') });
    return {
      result: {
        playbook: r.block.playbook ? { name: r.block.playbook.name, steps: r.block.playbook.steps } : null,
        battlecard: r.block.battlecard ? { competitor: r.block.battlecard.name, points: r.block.battlecard.points } : null,
        say: r.block.say,
        ...(r.note ? { note: r.note } : {}),
        shown: true,
      },
      blocks: [r.block],
    };
  }

  /**
   * Precompute (rule 2): WS-C decides (signal + chat open + cap) and emits this event; the result
   * lands in the coach cache so the ghost pill / "Kya bolu" tap is instant.
   * The listener emits it in-process next to the member's socket event.
   */
  @OnEvent(COACH_PRECOMPUTE_EVENT, { async: true })
  async onPrecompute(e: CoachPrecomputeEvent): Promise<void> {
    const userId = e.userId || e.assignedUserId;
    if (!e?.organizationId || !userId || !e.leadId) return;
    try {
      const member = await this.context.member(e.organizationId, userId);
      if (!member?.aiAgent || member.blocked) return;
      await this.coach({ organizationId: e.organizationId, userId, role: member.role }, { leadId: e.leadId, messageId: e.messageId }, { background: true });
    } catch (err) {
      this.logger.warn(`coach precompute failed for lead ${e.leadId}: ${String((err as Error)?.message || err)}`);
    }
  }
}
