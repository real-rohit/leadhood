import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  and,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { indiamartBuyleadDecisions } from '../../core/database/schema/indiamart.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import {
  productCategories,
  products,
} from '../../core/database/schema/products.js';
import {
  leadNotes,
  leadStages,
  leads,
} from '../../core/database/schema/leads.js';
import { messages } from '../../core/database/schema/conversations.js';
import { users } from '../../core/database/schema/users.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  consumeBuyApproval,
  issueBuyApproval,
} from './buylead-approval.util.js';
import { AiSpendCapExceededError } from '../ai/utils/ai-spend-cap.util.js';
import {
  autopilotView,
  buyLeadLevel,
  cardForPrompt,
  DECIDED_WITH_KEY,
  isPaused,
  levelToSettings,
  pauseAfterFailure,
  withinBuyingHours,
  type TuneEntry,
  decisionFingerprint,
  hardFilterSkip,
  normalizeBuyLeadSettings,
  productOverlap,
  startOfIndiaDay,
  type BuyLeadCard,
  type BuyLeadSettings,
} from './buylead.util.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import {
  callTaskContent,
  fallbackOpener,
  leadFieldsFromCard,
} from './buylead-after.util.js';
import {
  coachSuggestions,
  overrideExamples,
  pacedDailyLimit,
  repeatBuyerSkip,
  repeatKey,
  startOfIndiaWeek,
  suggestionPatch,
  summarizeOutcomes,
  type CoachSuggestion,
  type Override,
  type OutcomeRow,
} from './buylead-learning.util.js';
import type {
  ApplyCoachDto,
  BuyLeadRoiQueryDto,
  UndoTuneDto,
  ApproveBuyLeadsDto,
  PauseBuyLeadDto,
  ProposeBuyLeadAutopilotDto,
  BuyLeadDecisionQueryDto,
  BuyLeadResultDto,
  EvaluateBuyLeadsDto,
  ReserveBuyLeadDto,
  UpdateBuyLeadSettingsDto,
} from './dto/buylead.dto.js';

/** ai_usage_logs operation (service route: decisions). */
export const BUYLEAD_DECISION_OPERATION = 'indiamart_buylead_decision';
/** ai_usage_logs operation for the autopilot setup proposal (same "Web capture" route). */
export const BUYLEAD_AUTOPILOT_OPERATION = 'indiamart_buylead_autopilot';
/** A pick waits this long for approval before it is too old to buy. */
const QUEUE_WINDOW_MS = 48 * 3_600_000;
/** organizations.settings key. */
const SETTINGS_KEY = 'buyLeadBuying';
/** Tag on a lead that came from a BuyLead the extension bought. */
export const BUYLEAD_TAG = 'BuyLead: AI bought';
/** A reservation the extension never reported back on stops counting after this. */
const BUYING_TTL_MS = 15 * 60_000;
/** A bought card is matched to a pulled type-B lead within this window. */
const MATCH_WINDOW_MS = 72 * 3_600_000;
const AI_BATCH = 15;
const SETTINGS_ROLES = new Set(['owner', 'admin', 'super_admin']);

const AI_SCHEMA = {
  type: 'object',
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          buy: { type: 'boolean' },
          reason: { type: 'string' },
        },
        required: ['key', 'buy', 'reason'],
      },
    },
  },
  required: ['decisions'],
};

const PROPOSE_SCHEMA = {
  type: 'object',
  properties: {
    rules: { type: 'string' },
    states: { type: 'array', items: { type: 'string' } },
    excludeStates: { type: 'array', items: { type: 'string' } },
    includeWords: { type: 'array', items: { type: 'string' } },
    excludeWords: { type: 'array', items: { type: 'string' } },
    minOrderValue: { type: 'number' },
    maxAgeHours: { type: 'number' },
    dailyLimit: { type: 'number' },
    gstOnly: { type: 'boolean' },
    hoursStart: { type: 'number' },
    hoursEnd: { type: 'number' },
    notes: { type: 'array', items: { type: 'string' } },
  },
  required: ['rules', 'includeWords', 'excludeWords', 'notes'],
};

const PROPOSE_SYSTEM = [
  'You set up IndiaMART BuyLead buying for a business. Each BuyLead bought costs one paid credit,',
  'so be careful: it is better to miss a lead than to buy many bad ones.',
  "Write 'rules' as 2 to 4 plain English sentences saying exactly which buyers to buy and which to skip.",
  "Fill the structured filters from the owner's words when they gave them; otherwise from the business:",
  'includeWords = product words that must appear (short, lowercase, singular),',
  'excludeWords = products the business does not sell, states / excludeStates only when the owner named them,',
  'minOrderValue in rupees (0 when unknown), maxAgeHours (fresh leads are best: 24 to 48),',
  'dailyLimit a careful number (10 to 25 unless told otherwise), hoursStart and hoursEnd as India time',
  'working hours (whole hours, 0 to 24). Never invent states or numbers the owner did not imply:',
  "leave them empty or 0. 'notes' are short English lines explaining the main choices.",
].join(' ');

const SYSTEM_PROMPT = [
  'You decide which IndiaMART BuyLeads our business should buy. Each BuyLead costs one paid credit,',
  "so buy only leads that match what we sell and the owner's instructions, and that look like a real buyer.",
  'Signs of a weak lead: the product is not something we sell, a tiny or personal quantity when the owner',
  'wants bulk, a buyer who usually buys unrelated things and gave no details.',
  '"catalogue view: YES" means IndiaMART recorded that the buyer viewed the catalogue of the product on the card.',
  'When the instructions ask to buy catalogue views (or a recorded catalogue view) of a product, a card with',
  '"catalogue view: YES" for that product counts as a confirmed catalogue view: buy it, even without a quantity.',
  'Only when the instructions say nothing about catalogue views is it a weak sign on its own.',
  'Signs of a strong lead: our product, a clear quantity or order value, details filled by the buyer,',
  'GST verified, a buyer with past requirements and replies.',
  "The owner's instructions always win over these hints. When in doubt, do not buy.",
  'Check every number rule in the instructions (quantity, area, order value) against the card, converting',
  'units when needed (1 sq m = 10.76 sq ft, 1 sq yard = 9 sq ft). If a rule needs a minimum and the card is',
  'below it or does not say, skip unless the instructions name an exception that this card clearly meets.',
  'Return one decision per key. reason is ONE short line in English naming the deciding fact.',
].join(' ');

export interface BuyLeadActor {
  userId: string;
  role: string;
}

export interface BuyLeadVerdictView {
  key: string;
  verdict: 'buy' | 'skip';
  reason: string | null;
  decidedBy: string;
  status: string;
  /** A person approved buying this pick; the extension buys it next time it is on the page. */
  approved: boolean;
}

@Injectable()
export class BuyLeadService {
  private readonly logger = new Logger(BuyLeadService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private redis(): RedisService {
    return this.moduleRef.get(RedisService, { strict: false });
  }

  /**
   * A person pressed Buy in the Capture extension's confirm window: a single-use token (2 min)
   * for this card. Only the extension's own sign-in reaches this (McpController, client type
   * "capture"); an AI connection cannot.
   */
  async issueApproval(
    organizationId: string,
    actor: BuyLeadActor,
    key: string,
  ) {
    const row = await this.findDecision(organizationId, key);
    if (row.status === 'bought')
      return { approvalToken: null, alreadyBought: true };
    const approvalToken = await issueBuyApproval(this.redis(), {
      organizationId,
      userId: actor.userId,
      cardKey: row.cardKey,
    });
    return { approvalToken, alreadyBought: false };
  }

  private aiCore(): AiCoreService {
    return this.moduleRef.get(AiCoreService, { strict: false });
  }

  // ── Settings ─────────────────────────────────────────────────────────────────────────────

  async getSettings(organizationId: string) {
    const s = await this.loadSettings(organizationId);
    const usedToday = await this.usedToday(organizationId);
    const limit = await this.limitFor(organizationId, s, usedToday);
    return {
      ...s,
      level: buyLeadLevel(s),
      autopilot: autopilotView(s),
      usedToday,
      /** Today's allowance: the daily limit, or less when a weekly credit budget paces it. */
      effectiveDailyLimit: limit,
      leftToday: Math.max(0, limit - usedToday),
    };
  }

  async updateSettings(
    organizationId: string,
    actor: BuyLeadActor,
    dto: UpdateBuyLeadSettingsDto,
  ) {
    if (!SETTINGS_ROLES.has(actor.role))
      throw new ForbiddenException(
        'Only the owner or an admin can change BuyLead buying.',
      );
    const { level, ...given } = definedOnly(dto) as Record<string, unknown> & {
      level?: 'watch' | 'approve' | 'auto';
    };
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = (org?.settings ?? {}) as Record<string, unknown>;
    const next = normalizeBuyLeadSettings({
      ...normalizeBuyLeadSettings(settings[SETTINGS_KEY]),
      ...given,
      ...(level ? levelToSettings(level) : {}),
    });
    await this.db
      .update(organizations)
      .set({
        settings: { ...settings, [SETTINGS_KEY]: next } as any,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return this.getSettings(organizationId);
  }

  private async loadSettings(organizationId: string): Promise<BuyLeadSettings> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return normalizeBuyLeadSettings(
      (org?.settings as Record<string, unknown> | null)?.[SETTINGS_KEY],
    );
  }

  /** Today's limit: the daily limit, or the weekly credit budget spread over the days left. */
  private async limitFor(
    organizationId: string,
    s: BuyLeadSettings,
    usedToday?: number,
  ): Promise<number> {
    if (!s.weeklyCreditBudget) return s.dailyLimit;
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(indiamartBuyleadDecisions)
      .where(
        and(
          eq(indiamartBuyleadDecisions.organizationId, organizationId),
          inArray(indiamartBuyleadDecisions.status, ['buying', 'bought']),
          gte(indiamartBuyleadDecisions.buyingAt, startOfIndiaWeek()),
        ),
      );
    const today = usedToday ?? (await this.usedToday(organizationId));
    return pacedDailyLimit(s, Number(row?.n ?? 0), today);
  }

  /** Bought + in-progress reservations since midnight India time (stale reservations released first). */
  private async usedToday(organizationId: string): Promise<number> {
    const stale = and(
      eq(indiamartBuyleadDecisions.organizationId, organizationId),
      eq(indiamartBuyleadDecisions.status, 'buying'),
      lt(
        indiamartBuyleadDecisions.buyingAt,
        new Date(Date.now() - BUYING_TTL_MS),
      ),
    );
    // The IndiaMART pull already brought the lead in: the purchase went through even though the
    // extension never reported back.
    await this.db
      .update(indiamartBuyleadDecisions)
      .set({
        status: 'bought',
        boughtAt: sql`coalesce(${indiamartBuyleadDecisions.matchedAt}, now())`,
        failReason: null,
        updatedAt: new Date(),
      })
      .where(and(stale, isNotNull(indiamartBuyleadDecisions.leadId)));
    await this.db
      .update(indiamartBuyleadDecisions)
      .set({
        status: 'failed',
        failReason: 'The extension did not report back',
        updatedAt: new Date(),
      })
      .where(and(stale, isNull(indiamartBuyleadDecisions.leadId)));
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(indiamartBuyleadDecisions)
      .where(
        and(
          eq(indiamartBuyleadDecisions.organizationId, organizationId),
          inArray(indiamartBuyleadDecisions.status, ['buying', 'bought']),
          gte(indiamartBuyleadDecisions.buyingAt, startOfIndiaDay()),
        ),
      );
    return Number(row?.n ?? 0);
  }

  // ── Verdicts ─────────────────────────────────────────────────────────────────────────────

  /**
   * A verdict for every card: a card seen before keeps its saved verdict unless the owner's rules or
   * filters changed since (and it is not bought yet); the rest go through the owner's filters, then
   * one AI call per batch. The answer also carries the settings the
   * extension needs (enabled, mode, what is left today).
   */
  async evaluate(organizationId: string, dto: EvaluateBuyLeadsDto) {
    const settings = await this.loadSettings(organizationId);
    const cards = dedupeCards(dto.cards);
    const keys = cards.map((c) => c.key);
    const saved = keys.length
      ? await this.db
          .select()
          .from(indiamartBuyleadDecisions)
          .where(
            and(
              eq(indiamartBuyleadDecisions.organizationId, organizationId),
              inArray(indiamartBuyleadDecisions.cardKey, keys),
            ),
          )
      : [];
    const fp = decisionFingerprint(settings);
    // A verdict made with older rules is checked again, unless it is already being bought / bought.
    // A person's own call (declined, or approved) is never re-decided by the rules.
    const current = saved.filter(
      (r) =>
        r.status !== 'decided' ||
        r.decidedBy === 'person' ||
        !!r.approvedAt ||
        (r.card as Record<string, unknown> | null)?.[DECIDED_WITH_KEY] === fp,
    );
    const byKey = new Map<string, BuyLeadVerdictView>(
      current.map((r) => [r.cardKey, view(r)]),
    );

    const fresh = cards.filter((c) => !byKey.has(c.key));
    const forAi: BuyLeadCard[] = [];
    const recentBought = fresh.length
      ? await this.recentBoughtKeys(organizationId)
      : new Set<string>();
    for (const c of fresh) {
      const skip =
        hardFilterSkip(c, settings) ?? repeatBuyerSkip(c, recentBought);
      if (skip)
        byKey.set(
          c.key,
          await this.save(organizationId, c, 'skip', skip, 'filter', fp),
        );
      else forAi.push(c);
    }

    let aiError: string | null = null;
    const examples = forAi.length
      ? await this.ownerExamples(organizationId)
      : '';
    for (let i = 0; i < forAi.length; i += AI_BATCH) {
      const batch = forAi.slice(i, i + AI_BATCH);
      try {
        const out = await this.askAi(organizationId, settings, batch, examples);
        for (const c of batch) {
          const d = out.get(c.key);
          // A card the AI left out is not bought (and not saved, so it is asked again next time).
          if (!d) continue;
          byKey.set(
            c.key,
            await this.save(
              organizationId,
              c,
              d.buy ? 'buy' : 'skip',
              d.reason,
              'ai',
              fp,
            ),
          );
        }
      } catch (err) {
        aiError =
          err instanceof AiSpendCapExceededError
            ? 'The AI spend limit is reached, so new BuyLeads cannot be checked now.'
            : 'The AI check failed; try again in a minute.';
        this.logger.warn(
          `[buyleads] AI check failed for org ${organizationId}: ${(err as Error)?.message || err}`,
        );
        break;
      }
    }

    const usedToday = await this.usedToday(organizationId);
    return {
      enabled: settings.enabled,
      mode: settings.mode,
      level: buyLeadLevel(settings),
      autopilot: autopilotView(settings),
      dailyLimit: await this.limitFor(organizationId, settings, usedToday),
      usedToday,
      leftToday: Math.max(
        0,
        (await this.limitFor(organizationId, settings, usedToday)) - usedToday,
      ),
      aiError,
      verdicts: cards.map(
        (c) =>
          byKey.get(c.key) ?? {
            key: c.key,
            verdict: 'skip' as const,
            reason: aiError ?? 'Not checked yet',
            decidedBy: 'none',
            status: 'pending',
            approved: false,
          },
      ),
    };
  }

  private async askAi(
    organizationId: string,
    settings: BuyLeadSettings,
    cards: BuyLeadCard[],
    examples = '',
  ) {
    const context = await this.businessContext(organizationId);
    const prompt = [
      'OUR BUSINESS',
      context,
      '',
      "OWNER'S INSTRUCTIONS FOR BUYING BUYLEADS",
      settings.rules.trim() ||
        '(none given: buy only clear buyers of products we sell)',
      '',
      ...(examples
        ? [
            "THE OWNER'S OWN CHOICES (learn their taste from these; the instructions above still win)",
            examples,
            '',
          ]
        : []),
      'BUYLEADS',
      ...cards.map(cardForPrompt),
    ].join('\n');
    const raw = await this.aiCore().generateStructured<{
      decisions: Array<{ key: string; buy: boolean; reason: string }>;
    }>(
      organizationId,
      BUYLEAD_DECISION_OPERATION,
      prompt,
      AI_SCHEMA,
      SYSTEM_PROMPT,
      // The model comes from the "Web capture" route in Settings → AI. High effort (only low / high
      // exist): each verdict spends a paid credit, and low effort misread the owner's catalogue-view
      // rule (Nov 2026).
      'high',
    );
    const out = new Map<string, { buy: boolean; reason: string }>();
    for (const d of Array.isArray(raw?.decisions) ? raw.decisions : []) {
      if (typeof d?.key !== 'string') continue;
      out.set(d.key, {
        buy: d.buy === true,
        reason:
          String(d.reason ?? '').slice(0, 300) ||
          (d.buy ? 'Matches' : 'Does not match'),
      });
    }
    return out;
  }

  /** Industry, description, categories and up to 60 active product names. */
  private async businessContext(organizationId: string): Promise<string> {
    const [profile] = await this.db
      .select({
        name: businessProfiles.companyName,
        industry: businessProfiles.industry,
        description: businessProfiles.description,
      })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    const cats = await this.db
      .select({ name: productCategories.name })
      .from(productCategories)
      .where(
        and(
          eq(productCategories.organizationId, organizationId),
          isNull(productCategories.deletedAt),
        ),
      )
      .limit(40);
    const prods = await this.db
      .select({ name: products.name })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
        ),
      )
      .orderBy(desc(products.updatedAt))
      .limit(60);
    return [
      profile?.name ? `Company: ${profile.name}` : null,
      profile?.industry ? `Industry: ${profile.industry}` : null,
      profile?.description
        ? `About: ${String(profile.description).slice(0, 800)}`
        : null,
      cats.length ? `Categories: ${cats.map((c) => c.name).join(', ')}` : null,
      prods.length ? `Products: ${prods.map((p) => p.name).join(', ')}` : null,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private async save(
    organizationId: string,
    card: BuyLeadCard,
    verdict: 'buy' | 'skip',
    reason: string,
    decidedBy: 'filter' | 'ai',
    fingerprint: string,
  ): Promise<BuyLeadVerdictView> {
    const savedCard = {
      ...card,
      [DECIDED_WITH_KEY]: fingerprint,
    } as unknown as Record<string, unknown>;
    const [row] = await this.db
      .insert(indiamartBuyleadDecisions)
      .values({
        organizationId,
        cardKey: card.key.slice(0, 200),
        title: String(card.title || '').slice(0, 300) || '(no title)',
        city: card.city ? String(card.city).slice(0, 120) : null,
        state: card.state ? String(card.state).slice(0, 120) : null,
        card: savedCard,
        verdict,
        reason,
        decidedBy,
      })
      // Re-check with new rules: replace the old verdict, never one that is being bought / bought.
      .onConflictDoUpdate({
        target: [
          indiamartBuyleadDecisions.organizationId,
          indiamartBuyleadDecisions.cardKey,
        ],
        set: {
          card: savedCard,
          verdict,
          reason,
          decidedBy,
          updatedAt: new Date(),
        },
        where: and(
          eq(indiamartBuyleadDecisions.status, 'decided'),
          sql`${indiamartBuyleadDecisions.decidedBy} <> 'person'`,
          isNull(indiamartBuyleadDecisions.approvedAt),
        ),
      })
      .returning();
    if (row) return view(row);
    const [existing] = await this.db
      .select()
      .from(indiamartBuyleadDecisions)
      .where(
        and(
          eq(indiamartBuyleadDecisions.organizationId, organizationId),
          eq(indiamartBuyleadDecisions.cardKey, card.key),
        ),
      )
      .limit(1);
    return view(existing);
  }

  // ── Buying ───────────────────────────────────────────────────────────────────────────────

  /**
   * Called right before the extension clicks "Contact Buyer Now": checks buying is on, the mode,
   * the verdict and today's limit, and holds one of today's credits. The daily limit is enforced
   * here, so it holds across agents and browsers.
   */
  async reserve(
    organizationId: string,
    actor: BuyLeadActor,
    dto: ReserveBuyLeadDto,
  ) {
    const settings = await this.loadSettings(organizationId);
    if (!settings.enabled) {
      throw new BadRequestException(
        'BuyLead buying is off. The owner can turn it on in Web Capture → IndiaMART BuyLeads.',
      );
    }
    if (isPaused(settings)) {
      throw new BadRequestException(
        `BuyLead autopilot is paused (${settings.pauseReason ?? 'paused'}). The owner can resume it in Web Capture.`,
      );
    }
    const row = await this.findDecision(organizationId, dto.key);
    if (row.status === 'bought')
      return {
        ok: true,
        alreadyBought: true,
        leftToday: await this.leftToday(organizationId, settings),
      };
    if (row.status === 'buying')
      throw new BadRequestException('This BuyLead is already being bought.');
    // A person pressed Buy (server-issued approval token, see issueApproval), or approved this
    // pick on the web or the app. The old approvedByUser flag is ignored: a client could set it.
    const pressedBuy =
      !!dto.approvalToken &&
      (await consumeBuyApproval(this.redis(), dto.approvalToken, {
        organizationId,
        userId: actor.userId,
        cardKey: row.cardKey,
      }));
    if (dto.approvalToken && !pressedBuy) {
      throw new BadRequestException(
        'This Buy press has expired or was already used. Press Buy again.',
      );
    }
    const byPerson = pressedBuy || !!row.approvedAt;
    if (!byPerson && !withinBuyingHours(settings)) {
      throw new BadRequestException(
        `Outside buying hours (${settings.hoursStart}:00 to ${settings.hoursEnd}:00 India time).`,
      );
    }
    if (!byPerson && settings.mode !== 'auto') {
      throw new BadRequestException(
        'Buying mode is "Approve first": a person has to press Buy and confirm it in the Leadhood Capture window (extension 1.6.0 or newer).',
      );
    }
    if (!byPerson && row.verdict !== 'buy')
      throw new BadRequestException('The AI did not pick this BuyLead.');

    // Claim the credit and the row in one statement so two agents cannot pass the limit together.
    const dayStart = startOfIndiaDay();
    const limit = await this.limitFor(organizationId, settings);
    const claimed = await this.db.execute(sql`
      UPDATE ${indiamartBuyleadDecisions}
      SET status = 'buying', buying_at = now(), buy_mode = ${byPerson ? 'approve' : 'auto'},
          bought_by_id = ${actor.userId}, fail_reason = NULL, updated_at = now()
      WHERE id = ${row.id}
        AND status IN ('decided', 'failed')
        AND (SELECT count(*) FROM ${indiamartBuyleadDecisions}
             WHERE organization_id = ${organizationId}
               AND status IN ('buying', 'bought')
               AND buying_at >= ${dayStart.toISOString()}::timestamptz) < ${limit}
      RETURNING id`);
    const ok =
      (Array.isArray(claimed) ? claimed : ((claimed as any)?.rows ?? []))
        .length > 0;
    if (!ok) {
      const used = await this.usedToday(organizationId);
      if (used >= limit) {
        throw new BadRequestException(
          `Today's limit of ${limit} BuyLeads is used up. The owner can raise it in Web Capture.`,
        );
      }
      throw new BadRequestException(
        'This BuyLead could not be reserved; read the page again.',
      );
    }
    return {
      ok: true,
      alreadyBought: false,
      leftToday: await this.leftToday(organizationId, settings),
    };
  }

  /** Called after the click: bought, or failed with what IndiaMART said (releases the credit). */
  async recordResult(organizationId: string, dto: BuyLeadResultDto) {
    const row = await this.findDecision(organizationId, dto.key);
    if (row.status !== 'buying' && !(row.status === 'bought' && dto.bought)) {
      throw new BadRequestException('Reserve this BuyLead first.');
    }
    await this.db
      .update(indiamartBuyleadDecisions)
      .set(
        dto.bought
          ? {
              status: 'bought',
              boughtAt: row.boughtAt ?? new Date(),
              failReason: null,
              updatedAt: new Date(),
            }
          : {
              status: 'failed',
              failReason: (dto.message || 'Not bought').slice(0, 500),
              updatedAt: new Date(),
            },
      )
      .where(eq(indiamartBuyleadDecisions.id, row.id));
    const settings = await this.loadSettings(organizationId);
    let paused: { reason: string; until: string | null } | null = null;
    if (!dto.bought) {
      const recent = await this.db
        .select({ status: indiamartBuyleadDecisions.status })
        .from(indiamartBuyleadDecisions)
        .where(
          and(
            eq(indiamartBuyleadDecisions.organizationId, organizationId),
            inArray(indiamartBuyleadDecisions.status, ['bought', 'failed']),
          ),
        )
        .orderBy(desc(indiamartBuyleadDecisions.updatedAt))
        .limit(3);
      const decision = pauseAfterFailure(
        dto.message,
        recent.map((r) => (r.status === 'bought' ? 'bought' : 'failed')),
      );
      if (decision) {
        await this.setPause(organizationId, decision.reason, decision.until);
        paused = { reason: decision.reason, until: decision.until };
      }
    }
    return {
      ok: true,
      status: dto.bought ? 'bought' : 'failed',
      paused,
      leftToday: await this.leftToday(organizationId, settings),
    };
  }

  // ── Learning ─────────────────────────────────────────────────────────────────────────────

  /** Product + city of everything bought in the last 14 days (repeat buyers are not bought twice). */
  private async recentBoughtKeys(organizationId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({
        title: indiamartBuyleadDecisions.title,
        city: indiamartBuyleadDecisions.city,
      })
      .from(indiamartBuyleadDecisions)
      .where(
        and(
          eq(indiamartBuyleadDecisions.organizationId, organizationId),
          inArray(indiamartBuyleadDecisions.status, ['buying', 'bought']),
          gte(
            indiamartBuyleadDecisions.buyingAt,
            new Date(Date.now() - 14 * 86_400_000),
          ),
        ),
      );
    return new Set(
      rows.map((r) => repeatKey({ title: r.title, city: r.city })),
    );
  }

  /** Where the owner went against the AI: bought a skip, or declined a pick. */
  private async overrides(organizationId: string, limit = 60) {
    const rows = await this.db
      .select()
      .from(indiamartBuyleadDecisions)
      .where(
        and(
          eq(indiamartBuyleadDecisions.organizationId, organizationId),
          gte(
            indiamartBuyleadDecisions.updatedAt,
            new Date(Date.now() - 90 * 86_400_000),
          ),
          or(
            sql`${indiamartBuyleadDecisions.decidedBy} = 'person'`,
            and(
              eq(indiamartBuyleadDecisions.verdict, 'skip'),
              inArray(indiamartBuyleadDecisions.status, ['buying', 'bought']),
              eq(indiamartBuyleadDecisions.buyMode, 'approve'),
            ),
          ),
        ),
      )
      .orderBy(desc(indiamartBuyleadDecisions.updatedAt))
      .limit(limit);
    return rows.map((r) => ({
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- tsc needs it
      kind: (r.decidedBy === 'person'
        ? 'declined_pick'
        : 'bought_despite_skip') as Override['kind'],
      title: r.title,
      state: r.state,
      reason: r.reason,
      orderValue:
        (
          (r.card as Record<string, unknown> | null)?.details as
            Record<string, string> | undefined
        )?.['Order Value'] ?? null,
    }));
  }

  private async ownerExamples(organizationId: string): Promise<string> {
    return overrideExamples(await this.overrides(organizationId, 16));
  }

  /** Every BuyLead bought in the window with what became of it in the CRM. */
  private async outcomeRows(
    organizationId: string,
    from: Date | null,
  ): Promise<OutcomeRow[]> {
    const rows = await this.db
      .select({
        title: indiamartBuyleadDecisions.title,
        state: indiamartBuyleadDecisions.state,
        card: indiamartBuyleadDecisions.card,
        boughtAt: indiamartBuyleadDecisions.boughtAt,
        leadId: indiamartBuyleadDecisions.leadId,
        stageKind: leadStages.kind,
        value: leads.value,
        replied: sql<boolean>`EXISTS (
          SELECT 1 FROM ${messages}
          WHERE ${messages.conversationId} = ${leads.conversationId}
            AND ${messages.senderType} = 'customer'
            AND ${messages.createdAt} > ${indiamartBuyleadDecisions.boughtAt})`,
      })
      .from(indiamartBuyleadDecisions)
      .leftJoin(leads, eq(leads.id, indiamartBuyleadDecisions.leadId))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(
        and(
          eq(indiamartBuyleadDecisions.organizationId, organizationId),
          eq(indiamartBuyleadDecisions.status, 'bought'),
          ...(from ? [gte(indiamartBuyleadDecisions.boughtAt, from)] : []),
        ),
      )
      .limit(5000);
    return rows.map((r) => {
      const bought = r.boughtAt ?? new Date();
      const details = (r.card as Record<string, unknown> | null)?.details as
        Record<string, string> | undefined;
      return {
        title: r.title,
        state: r.state,
        orderValueText: details?.['Order Value'] ?? null,
        boughtAt: bought,
        hour: new Date(bought.getTime() + 330 * 60_000).getUTCHours(),
        inCrm: !!r.leadId,
        replied: r.replied === true,
        stageKind:
          r.stageKind === 'won' || r.stageKind === 'lost'
            ? r.stageKind
            : r.stageKind
              ? 'open'
              : null,
        value: Number(r.value ?? 0) || 0,
      };
    });
  }

  /** What bought BuyLeads turned into: replies, wins, money, and where it works or does not. */
  async roi(organizationId: string, q: BuyLeadRoiQueryDto) {
    const settings = await this.loadSettings(organizationId);
    const days = q.days ?? 30;
    const rows = await this.outcomeRows(
      organizationId,
      new Date(Date.now() - days * 86_400_000),
    );
    return {
      days,
      creditPrice: settings.creditPrice,
      ...summarizeOutcomes(rows, settings.creditPrice),
    };
  }

  /** Rule changes the data supports, not yet applied. */
  async coach(organizationId: string) {
    const settings = await this.loadSettings(organizationId);
    const rows = await this.outcomeRows(
      organizationId,
      new Date(Date.now() - 60 * 86_400_000),
    );
    const overrides = await this.overrides(organizationId);
    const suggestions = coachSuggestions(
      summarizeOutcomes(rows, settings.creditPrice),
      overrides,
      settings,
    );
    return {
      suggestions,
      tuneLog: settings.tuneLog,
      selfTune: settings.selfTune,
    };
  }

  private tuneSummary(sugs: CoachSuggestion[]): string {
    return sugs
      .map((x) =>
        x.field === 'minOrderValue'
          ? `Minimum order value set to ₹${x.value}`
          : `${x.action === 'add' ? 'Added' : 'Removed'} "${x.value}" ${x.action === 'add' ? 'to' : 'from'} ${x.field === 'excludeStates' ? 'never these states' : 'skip products with'}`,
      )
      .join('; ');
  }

  /** Applies suggestions (by id) and keeps what they replaced, so Undo can restore it. */
  private async applyCoach(
    organizationId: string,
    ids: string[],
    by: 'owner' | 'auto',
    onlySafe = false,
  ) {
    const settings = await this.loadSettings(organizationId);
    const { suggestions } = await this.coach(organizationId);
    const chosen = suggestions.filter(
      (x) => ids.includes(x.id) && (!onlySafe || x.safe),
    );
    if (!chosen.length) return { applied: [] as CoachSuggestion[] };
    let next: Partial<BuyLeadSettings> = {};
    const before: Record<string, unknown> = {};
    for (const x of chosen) {
      const patch = suggestionPatch({ ...settings, ...next }, x);
      for (const k of Object.keys(patch))
        before[k] ??= (settings as unknown as Record<string, unknown>)[k];
      next = { ...next, ...patch };
    }
    const entry: TuneEntry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      by,
      summary: this.tuneSummary(chosen),
      before,
    };
    await this.patchSettings(organizationId, {
      ...next,
      tuneLog: [entry, ...settings.tuneLog].slice(0, 20),
    });
    return { applied: chosen };
  }

  async applySuggestions(
    organizationId: string,
    actor: BuyLeadActor,
    dto: ApplyCoachDto,
  ) {
    if (!SETTINGS_ROLES.has(actor.role))
      throw new ForbiddenException(
        'Only the owner or an admin can change BuyLead rules.',
      );
    const out = await this.applyCoach(organizationId, dto.ids, 'owner');
    return { ...out, settings: await this.getSettings(organizationId) };
  }

  async undoTune(
    organizationId: string,
    actor: BuyLeadActor,
    dto: UndoTuneDto,
  ) {
    if (!SETTINGS_ROLES.has(actor.role))
      throw new ForbiddenException(
        'Only the owner or an admin can change BuyLead rules.',
      );
    const settings = await this.loadSettings(organizationId);
    const entry = settings.tuneLog.find((e) => e.id === dto.id);
    if (!entry) throw new NotFoundException('That change was not found.');
    await this.patchSettings(organizationId, {
      ...(entry.before as Partial<BuyLeadSettings>),
      tuneLog: settings.tuneLog.filter((e) => e.id !== dto.id),
    });
    return this.getSettings(organizationId);
  }

  /** The daily job: every org with self-tuning on at level Automatic gets its safe changes applied. */
  async selfTuneAll() {
    const orgs = await this.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(
        sql`${organizations.settings}->'buyLeadBuying'->>'selfTune' = 'true'`,
      );
    let changed = 0;
    for (const o of orgs) {
      try {
        const s = await this.loadSettings(o.id);
        if (buyLeadLevel(s) !== 'auto' || isPaused(s)) continue;
        const { suggestions } = await this.coach(o.id);
        const safe = suggestions.filter((x) => x.safe).map((x) => x.id);
        if (!safe.length) continue;
        const r = await this.applyCoach(o.id, safe, 'auto', true);
        changed += r.applied.length;
      } catch (err) {
        this.logger.warn(
          `[buyleads] self-tune failed for org ${o.id}: ${(err as Error)?.message || err}`,
        );
      }
    }
    return { orgs: orgs.length, changed };
  }

  // ── Autopilot ────────────────────────────────────────────────────────────────────────────

  /** Writes settings (merging) without the owner check, for Leadhood's own pause. */
  private async patchSettings(
    organizationId: string,
    patch: Partial<BuyLeadSettings>,
  ) {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = (org?.settings ?? {}) as Record<string, unknown>;
    const next = normalizeBuyLeadSettings({
      ...normalizeBuyLeadSettings(settings[SETTINGS_KEY]),
      ...patch,
    });
    await this.db
      .update(organizations)
      .set({
        settings: { ...settings, [SETTINGS_KEY]: next } as any,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return next;
  }

  private async setPause(
    organizationId: string,
    reason: 'credits' | 'errors' | 'manual',
    until: string | null,
  ) {
    await this.patchSettings(organizationId, {
      pausedAt: new Date().toISOString(),
      pauseReason: reason,
      pausedUntil: until,
    });
  }

  /** Stop buying now. Any member who can manage leads may pause; only the owner or an admin resumes. */
  async pause(organizationId: string, dto: PauseBuyLeadDto) {
    await this.setPause(
      organizationId,
      'manual',
      dto.minutes
        ? new Date(Date.now() + dto.minutes * 60_000).toISOString()
        : null,
    );
    return this.getSettings(organizationId);
  }

  async resume(organizationId: string, actor: BuyLeadActor) {
    if (!SETTINGS_ROLES.has(actor.role))
      throw new ForbiddenException(
        'Only the owner or an admin can resume BuyLead buying.',
      );
    await this.patchSettings(organizationId, {
      pausedAt: null,
      pauseReason: null,
      pausedUntil: null,
    });
    return this.getSettings(organizationId);
  }

  /** Picks waiting for a person's approval, and approved ones the extension has not bought yet. */
  async queue(organizationId: string) {
    const since = new Date(Date.now() - QUEUE_WINDOW_MS);
    const rows = await this.db
      .select()
      .from(indiamartBuyleadDecisions)
      .where(
        and(
          eq(indiamartBuyleadDecisions.organizationId, organizationId),
          eq(indiamartBuyleadDecisions.verdict, 'buy'),
          eq(indiamartBuyleadDecisions.status, 'decided'),
          gte(indiamartBuyleadDecisions.createdAt, since),
        ),
      )
      .orderBy(desc(indiamartBuyleadDecisions.createdAt))
      .limit(100);
    const item = (r: (typeof rows)[number]) => {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- tsc needs it
      const card = (r.card ?? {}) as Record<string, unknown>;
      const details = (card.details ?? {}) as Record<string, string>;
      return {
        key: r.cardKey,
        title: r.title,
        city: r.city,
        state: r.state,
        reason: r.reason,
        decidedBy: r.decidedBy,
        orderValue:
          details['Order Value'] ?? details['Estimated Order Value'] ?? null,
        quantity: details['Quantity'] ?? details['Quantity Required'] ?? null,
        gstVerified: card.gstVerified === true,
        postedAgo: typeof card.postedAgo === 'string' ? card.postedAgo : null,
        createdAt: r.createdAt,
        approvedAt: r.approvedAt,
      };
    };
    return {
      waiting: rows
        .filter((r) => !r.approvedAt)
        .slice(0, 50)
        .map(item),
      approved: rows
        .filter((r) => !!r.approvedAt)
        .slice(0, 50)
        .map(item),
    };
  }

  /** Approve picks (the extension buys them next time it is on the BuyLeads page) or decline them. */
  async approve(
    organizationId: string,
    actor: BuyLeadActor,
    dto: ApproveBuyLeadsDto,
  ) {
    const base = [
      eq(indiamartBuyleadDecisions.organizationId, organizationId),
      inArray(indiamartBuyleadDecisions.status, ['decided', 'failed']),
    ];
    let where: SQL | undefined;
    if (dto.all) {
      where = and(
        ...base,
        eq(indiamartBuyleadDecisions.verdict, 'buy'),
        isNull(indiamartBuyleadDecisions.approvedAt),
        gte(
          indiamartBuyleadDecisions.createdAt,
          new Date(Date.now() - QUEUE_WINDOW_MS),
        ),
      );
    } else if (dto.keys?.length) {
      where = and(
        ...base,
        inArray(indiamartBuyleadDecisions.cardKey, dto.keys),
      );
    } else {
      throw new BadRequestException('Give keys, or all=true.');
    }
    const rows = dto.decline
      ? await this.db
          .update(indiamartBuyleadDecisions)
          .set({
            verdict: 'skip',
            decidedBy: 'person',
            reason: 'Declined by a person',
            approvedAt: null,
            approvedById: null,
            updatedAt: new Date(),
          })
          .where(where)
          .returning({ key: indiamartBuyleadDecisions.cardKey })
      : await this.db
          .update(indiamartBuyleadDecisions)
          .set({
            status: 'decided',
            approvedAt: new Date(),
            approvedById: actor.userId,
            updatedAt: new Date(),
          })
          .where(where)
          .returning({ key: indiamartBuyleadDecisions.cardKey });
    return { ok: true, changed: rows.length, keys: rows.map((r) => r.key) };
  }

  /**
   * Suggests the whole setup from the business: what to buy in plain words and the structured
   * filters, buying hours and a daily limit. Nothing is saved; the owner accepts it. When the owner
   * gave their own words, they are compiled into the filters.
   */
  async propose(
    organizationId: string,
    actor: BuyLeadActor,
    dto: ProposeBuyLeadAutopilotDto,
  ) {
    if (!SETTINGS_ROLES.has(actor.role))
      throw new ForbiddenException(
        'Only the owner or an admin can set up BuyLead buying.',
      );
    const current = await this.loadSettings(organizationId);
    const rules = (dto.rules ?? '').trim() || current.rules.trim();
    const past = await this.db
      .select({
        verdict: indiamartBuyleadDecisions.verdict,
        status: indiamartBuyleadDecisions.status,
        title: indiamartBuyleadDecisions.title,
        state: indiamartBuyleadDecisions.state,
        reason: indiamartBuyleadDecisions.reason,
      })
      .from(indiamartBuyleadDecisions)
      .where(eq(indiamartBuyleadDecisions.organizationId, organizationId))
      .orderBy(desc(indiamartBuyleadDecisions.createdAt))
      .limit(40);
    const prompt = [
      'OUR BUSINESS',
      await this.businessContext(organizationId),
      '',
      rules
        ? `THE OWNER'S OWN WORDS ABOUT WHAT TO BUY\n${rules}`
        : 'The owner has not said what to buy: work it out from the business.',
      '',
      past.length
        ? `RECENT BUYLEADS SEEN (verdict, status, product, state)\n${past
            .map(
              (p) =>
                `- ${p.verdict}/${p.status}: ${p.title}${p.state ? ` (${p.state})` : ''}`,
            )
            .join('\n')}`
        : 'No BuyLeads have been checked yet.',
    ].join('\n');
    const raw = await this.aiCore().generateStructured<Record<string, unknown>>(
      organizationId,
      BUYLEAD_AUTOPILOT_OPERATION,
      prompt,
      PROPOSE_SCHEMA,
      PROPOSE_SYSTEM,
      'low',
    );
    const arr = (v: unknown) =>
      Array.isArray(v)
        ? v.map((x) => String(x ?? '').trim()).filter(Boolean)
        : [];
    const proposal = normalizeBuyLeadSettings({
      ...current,
      rules: (typeof raw?.rules === 'string'
        ? raw.rules
        : typeof rules === 'string'
          ? rules
          : ''
      ).slice(0, 4000),
      states: arr(raw?.states),
      excludeStates: arr(raw?.excludeStates),
      includeWords: arr(raw?.includeWords),
      excludeWords: arr(raw?.excludeWords),
      minOrderValue: Number(raw?.minOrderValue) || 0,
      maxAgeHours: Number(raw?.maxAgeHours) || current.maxAgeHours,
      dailyLimit: Number(raw?.dailyLimit) || current.dailyLimit,
      gstOnly: raw?.gstOnly === true,
      hoursOn: true,
      hoursStart: Number.isFinite(Number(raw?.hoursStart))
        ? Number(raw?.hoursStart)
        : current.hoursStart,
      hoursEnd: Number.isFinite(Number(raw?.hoursEnd))
        ? Number(raw?.hoursEnd)
        : current.hoursEnd,
    });
    // Only the fields the wizard owns; on/off, level and pause are never touched here.
    const {
      rules: r,
      states,
      excludeStates,
      includeWords,
      excludeWords,
      minOrderValue,
      maxAgeHours,
      dailyLimit,
      gstOnly,
      hoursOn,
      hoursStart,
      hoursEnd,
    } = proposal;
    return {
      proposal: {
        rules: r,
        states,
        excludeStates,
        includeWords,
        excludeWords,
        minOrderValue,
        maxAgeHours,
        dailyLimit,
        gstOnly,
        hoursOn,
        hoursStart,
        hoursEnd,
      },
      notes: arr(raw?.notes).slice(0, 8),
    };
  }

  private async leftToday(organizationId: string, settings: BuyLeadSettings) {
    const used = await this.usedToday(organizationId);
    return Math.max(
      0,
      (await this.limitFor(organizationId, settings, used)) - used,
    );
  }

  private async findDecision(organizationId: string, key: string) {
    const [row] = await this.db
      .select()
      .from(indiamartBuyleadDecisions)
      .where(
        and(
          eq(indiamartBuyleadDecisions.organizationId, organizationId),
          eq(indiamartBuyleadDecisions.cardKey, key),
        ),
      )
      .limit(1);
    if (!row)
      throw new NotFoundException(
        'This BuyLead was not checked yet; read the page again.',
      );
    return row;
  }

  // ── Log ──────────────────────────────────────────────────────────────────────────────────

  async listDecisions(organizationId: string, q: BuyLeadDecisionQueryDto) {
    const page = Math.max(1, q.page ?? 1);
    const limit = Math.min(100, Math.max(1, q.limit ?? 25));
    const period = q.period ?? '7d';
    const conds: SQL[] = [
      eq(indiamartBuyleadDecisions.organizationId, organizationId),
    ];
    if (period !== 'all') {
      const from =
        period === 'today'
          ? startOfIndiaDay()
          : new Date(Date.now() - (period === '30d' ? 30 : 7) * 86_400_000);
      conds.push(gte(indiamartBuyleadDecisions.createdAt, from));
    }
    if (q.verdict) conds.push(eq(indiamartBuyleadDecisions.verdict, q.verdict));
    if (q.status) conds.push(eq(indiamartBuyleadDecisions.status, q.status));
    if (q.search?.trim()) {
      const like = `%${q.search.trim()}%`;
      conds.push(
        or(
          ilike(indiamartBuyleadDecisions.title, like),
          ilike(indiamartBuyleadDecisions.city, like),
          ilike(indiamartBuyleadDecisions.state, like),
        )!,
      );
    }
    const where = and(...conds);
    const [rows, [count], summary] = await Promise.all([
      this.db
        .select({
          id: indiamartBuyleadDecisions.id,
          key: indiamartBuyleadDecisions.cardKey,
          title: indiamartBuyleadDecisions.title,
          city: indiamartBuyleadDecisions.city,
          state: indiamartBuyleadDecisions.state,
          card: indiamartBuyleadDecisions.card,
          verdict: indiamartBuyleadDecisions.verdict,
          reason: indiamartBuyleadDecisions.reason,
          decidedBy: indiamartBuyleadDecisions.decidedBy,
          status: indiamartBuyleadDecisions.status,
          buyMode: indiamartBuyleadDecisions.buyMode,
          boughtAt: indiamartBuyleadDecisions.boughtAt,
          failReason: indiamartBuyleadDecisions.failReason,
          leadId: indiamartBuyleadDecisions.leadId,
          createdAt: indiamartBuyleadDecisions.createdAt,
          boughtBy: users.name,
        })
        .from(indiamartBuyleadDecisions)
        .leftJoin(users, eq(users.id, indiamartBuyleadDecisions.boughtById))
        .where(where)
        .orderBy(desc(indiamartBuyleadDecisions.createdAt))
        .limit(limit)
        .offset((page - 1) * limit),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(indiamartBuyleadDecisions)
        .where(where),
      this.db
        .select({
          checked: sql<number>`count(*)::int`,
          picked: sql<number>`count(*) FILTER (WHERE ${indiamartBuyleadDecisions.verdict} = 'buy')::int`,
          bought: sql<number>`count(*) FILTER (WHERE ${indiamartBuyleadDecisions.status} = 'bought')::int`,
          failed: sql<number>`count(*) FILTER (WHERE ${indiamartBuyleadDecisions.status} = 'failed')::int`,
          inCrm: sql<number>`count(*) FILTER (WHERE ${indiamartBuyleadDecisions.leadId} IS NOT NULL)::int`,
        })
        .from(indiamartBuyleadDecisions)
        .where(where),
    ]);
    return {
      items: rows,
      total: Number(count?.n ?? 0),
      page,
      limit,
      summary: summary[0],
    };
  }

  // ── Bought BuyLead arrives through the IndiaMART pull ────────────────────────────────────

  /**
   * A type-B lead was saved by the IndiaMART pull: if the extension bought a matching card in the
   * last 72 hours (same city, most product words shared), link them, tag the lead and add a note
   * with why it was bought. Never throws.
   */
  async linkPulledLead(
    organizationId: string,
    leadId: string,
    pulled: {
      productName?: string | null;
      subject?: string | null;
      city?: string | null;
    },
  ): Promise<string | null> {
    try {
      const since = new Date(Date.now() - MATCH_WINDOW_MS);
      const rows = await this.db
        .select()
        .from(indiamartBuyleadDecisions)
        .where(
          and(
            eq(indiamartBuyleadDecisions.organizationId, organizationId),
            isNull(indiamartBuyleadDecisions.leadId),
            // IndiaMART pushes the lead seconds after the click, usually before the extension
            // reports "bought", so a reserved ("buying") card counts too.
            or(
              and(
                eq(indiamartBuyleadDecisions.status, 'bought'),
                gte(indiamartBuyleadDecisions.boughtAt, since),
              ),
              and(
                eq(indiamartBuyleadDecisions.status, 'buying'),
                gte(indiamartBuyleadDecisions.buyingAt, since),
              ),
            ),
          ),
        );
      const product = `${pulled.productName ?? ''} ${pulled.subject ?? ''}`;
      const city = String(pulled.city ?? '')
        .trim()
        .toLowerCase();
      let best: (typeof rows)[number] | null = null;
      let bestScore = 0;
      for (const r of rows) {
        const rc = String(r.city ?? '')
          .trim()
          .toLowerCase();
        if (city && rc && rc !== city) continue;
        const score =
          productOverlap(r.title, product) + (city && rc === city ? 0.5 : 0);
        if (score > bestScore) {
          best = r;
          bestScore = score;
        }
      }
      if (!best || bestScore < 0.5) return null;

      const [claimed] = await this.db
        .update(indiamartBuyleadDecisions)
        .set({ leadId, matchedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(indiamartBuyleadDecisions.id, best.id),
            isNull(indiamartBuyleadDecisions.leadId),
          ),
        )
        .returning({ id: indiamartBuyleadDecisions.id });
      if (!claimed) return null;

      const [lead] = await this.db
        .select({ tags: leads.tags })
        .from(leads)
        .where(eq(leads.id, leadId))
        .limit(1);
      const tags = Array.isArray(lead?.tags) ? lead.tags : [];
      if (
        !tags.some((t) => String(t).toLowerCase() === BUYLEAD_TAG.toLowerCase())
      ) {
        await this.db
          .update(leads)
          .set({ tags: [...tags, BUYLEAD_TAG], updatedAt: new Date() })
          .where(eq(leads.id, leadId));
      }
      const how =
        best.buyMode === 'auto'
          ? 'bought automatically by Leadhood Capture'
          : 'bought from Leadhood Capture after a person pressed Buy';
      await this.db.insert(leadNotes).values({
        organizationId,
        leadId,
        createdById: null,
        content: `IndiaMART BuyLead ${how}. ${best.decidedBy === 'ai' ? 'AI reason' : 'Reason'}: ${best.reason ?? '—'}`,
      });
      return best.id;
    } catch (err) {
      this.logger.warn(
        `[buyleads] linking lead ${leadId} failed: ${(err as Error)?.message || err}`,
      );
      return null;
    }
  }

  /**
   * After a bought BuyLead is matched to its lead and routed: fill the lead from the card, write a
   * suggested first message, and make a "Call buyer now" task. Each part has its own switch; none
   * of them sends anything to the buyer.
   */
  async afterBuy(
    organizationId: string,
    leadId: string,
    decisionId: string,
  ): Promise<void> {
    try {
      const settings = await this.loadSettings(organizationId);
      if (
        !settings.afterBuyCallTask &&
        !settings.afterBuyFillLead &&
        !settings.afterBuySuggestOpener
      )
        return;
      const [row] = await this.db
        .select()
        .from(indiamartBuyleadDecisions)
        .where(eq(indiamartBuyleadDecisions.id, decisionId))
        .limit(1);
      if (!row) return;
      const card = {
        ...(row.card as unknown as BuyLeadCard),
        key: row.cardKey,
        title: row.title,
      };
      const [lead] = await this.db
        .select({
          assignedUserId: leads.assignedUserId,
          value: leads.value,
          customerData: leads.customerData,
        })
        .from(leads)
        .where(eq(leads.id, leadId))
        .limit(1);
      if (!lead) return;

      let opener: string | null = null;
      if (settings.afterBuySuggestOpener) {
        opener = await this.writeOpener(organizationId, card);
        await this.db.insert(leadNotes).values({
          organizationId,
          leadId,
          createdById: null,
          content: `Suggested first message (Leadhood did not send it):\n${opener}`,
        });
      }

      if (settings.afterBuyFillLead) {
        const f = leadFieldsFromCard(card);
        await this.db
          .update(leads)
          .set({
            customerData: {
              ...((lead.customerData as Record<string, unknown>) ?? {}),
              buyLead: f.buyLead,
            },
            ...(f.value && Number(lead.value) === 0
              ? { value: String(f.value) }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(leads.id, leadId));
        await this.db.insert(leadNotes).values({
          organizationId,
          leadId,
          createdById: null,
          content: `BuyLead details:\n${f.lines.join('\n')}`,
        });
      }

      if (settings.afterBuyCallTask) {
        const assignee = lead.assignedUserId ?? row.boughtById;
        if (assignee) {
          const t = callTaskContent(card, row.reason, opener);
          await this.moduleRef
            .get(EscalationTaskService, { strict: false })
            .createWorkplaceTask(organizationId, assignee, {
              title: t.title,
              description: t.description,
              assignedToId: assignee,
              leadId,
              dueAt: new Date(
                Date.now() + settings.afterBuyCallMinutes * 60_000,
              ).toISOString(),
              priority: 'high',
              category: 'BuyLead call',
              via: 'ui',
            } as any);
        }
      }
    } catch (err) {
      this.logger.warn(
        `[buyleads] after-buy steps for lead ${leadId} failed: ${(err as Error)?.message || err}`,
      );
    }
  }

  /** A short first WhatsApp message from the card; a plain template when the AI cannot be used. */
  private async writeOpener(
    organizationId: string,
    card: BuyLeadCard,
  ): Promise<string> {
    try {
      const raw = await this.aiCore().generateStructured<{ message?: string }>(
        organizationId,
        BUYLEAD_AUTOPILOT_OPERATION,
        [
          'OUR BUSINESS',
          await this.businessContext(organizationId),
          '',
          'THE BUYER ASKED FOR',
          cardForPrompt(card),
        ].join('\n'),
        {
          type: 'object',
          properties: { message: { type: 'string' } },
          required: ['message'],
        },
        'Write the first WhatsApp message to an IndiaMART buyer who just asked for a product. 2 to 3 short sentences in plain English: thank them, name their product and quantity, say we can help, and ask for the one detail we need to quote (size, thickness, delivery place). Never give a price, never promise stock, no emojis.',
        'low',
      );
      const text = String(raw?.message ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      return text.length >= 20 ? text.slice(0, 600) : fallbackOpener(card);
    } catch {
      return fallbackOpener(card);
    }
  }
}

function view(
  r: typeof indiamartBuyleadDecisions.$inferSelect,
): BuyLeadVerdictView {
  return {
    key: r.cardKey,
    verdict: r.verdict,
    reason: r.reason,
    decidedBy: r.decidedBy,
    status: r.status,
    approved: !!r.approvedAt,
  };
}

function dedupeCards(cards: BuyLeadCard[]): BuyLeadCard[] {
  const seen = new Set<string>();
  return cards.filter((c) => {
    const k = String(c?.key ?? '').trim();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
