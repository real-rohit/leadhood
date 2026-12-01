/**
 * Chat brain v3 (P6 wiring): the real providers behind the four P4 contracts, plus the two ports
 * the tool runner uses (catalog knowledge, negotiation).
 *
 *   BrainConfigProvider  → P9 agent version (LearningProvidersService.getConfig), else the P2 seed
 *                          in settings.chatBrainV3Brain (DefaultBrainConfigProvider). Limits text from
 *                          P3's policy snapshot when the policy store is there.
 *   CustomerFileProvider → P5 CustomerFileService.getForPrompt, else the lead-profile default.
 *   PolicyGate           → the default deterministic checks + P3 PolicyGateService.checkReply (enforce).
 *   ApplicablePlaybook   → P9 LearningProvidersService.forSituation (approved items), else none.
 *   Catalog knowledge    → D2 CatalogKnowledgeLookupService.lookup: "we do not have X" before search.
 *   Negotiation          → P3 PolicyGateService.nextOffer: code picks the number, the model words it.
 *
 * Every outside service is found at start-up through ModuleRef (strict: false) with a lazy import, so
 * AiModule's files do not import those modules (no import cycle). A missing service, a module that
 * is off or a failing call falls back to the P4 default: v3 keeps working on its own.
 */
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type {
  BrainConfig as LearningBrainConfig,
  BrainConfigProvider as LearningConfigPort,
  ApplicablePlaybook as LearningPlaybookPort,
  PlaybookItemView,
} from '../../learning/contracts.js';
import type { MoveChoiceView } from '../../learning/bandit/move-chooser.types.js';
import type {
  CheckReplyInput,
  CheckReplyResult,
  NextOfferInput,
  NextOfferResult,
  PolicySnapshot,
  PolicyScope,
} from '../../policy/contracts.js';
import type { CustomerFileForPrompt } from '../../memory/customer-file/customer-file.contracts.js';
import type { MoveChooser } from '../../learning/bandit/move-chooser.token.js';
import type { CatalogKnowledgeLookupResult } from '../../products/catalog-knowledge/catalog-knowledge-lookup.service.js';
import type {
  ApplicablePlaybook,
  BrainConfig,
  BrainConfigProvider,
  CustomerFile,
  CustomerFileInput,
  CustomerFileProvider,
  ExampleChat,
  PlaybookInput,
  PlaybookItem,
  PolicyCheck,
  PolicyGate,
  PolicyGateInput,
  PolicyGateResult,
} from './contracts.js';
import {
  DefaultBrainConfigProvider,
  DefaultCustomerFileProvider,
  DefaultPolicyGate,
} from './default-providers.js';

// ───────────────────────────── ports (the slice of each service v3 calls) ─────────────────────────────

export interface PolicyPort {
  snapshot(org: string, scope?: PolicyScope | null): Promise<PolicySnapshot>;
  checkReply(input: CheckReplyInput): Promise<CheckReplyResult>;
  nextOffer(input: NextOfferInput): Promise<NextOfferResult>;
}
export interface CustomerFilePort {
  getForPrompt(
    org: string,
    leadId: string,
    budget?: number,
  ): Promise<CustomerFileForPrompt>;
  markUsed(org: string, leadId: string, factIds: string[]): Promise<number>;
}
export interface PlaybookUsePort {
  markUsed(org: string, itemIds: string[]): Promise<unknown>;
}
/** P13 move chooser (token MOVE_CHOOSER): keeps one item per group of alternatives. */
export type MoveChooserPort = Pick<MoveChooser, 'applyToTurn'>;
export interface CatalogKnowledgePort {
  lookup(org: string, phrase: string): Promise<CatalogKnowledgeLookupResult>;
}

/** The outside services v3 found at start-up (each may be absent). */
export interface BrainV3PortSet {
  policy?: PolicyPort | null;
  customerFile?: CustomerFilePort | null;
  learningConfig?: LearningConfigPort | null;
  learningPlaybook?: LearningPlaybookPort | null;
  playbookUse?: PlaybookUsePort | null;
  catalogKnowledge?: CatalogKnowledgePort | null;
  moveChooser?: MoveChooserPort | null;
}

/** Customer-file token budget (P5 architecture doc: about 500 tokens). */
export const CUSTOMER_FILE_TOKENS = 500;

/** How each outside service's DI token is loaded (lazy imports; tests pass their own). */
export interface PortLoaders {
  policy: () => Promise<unknown>;
  customerFile: () => Promise<unknown>;
  learningConfig: () => Promise<unknown>;
  learningPlaybook: () => Promise<unknown>;
  playbookUse: () => Promise<unknown>;
  catalogKnowledge: () => Promise<unknown>;
  moveChooser?: () => Promise<unknown>;
}
export const BRAIN_V3_PORT_LOADERS = Symbol('BRAIN_V3_PORT_LOADERS');

export const DEFAULT_PORT_LOADERS: PortLoaders = {
  policy: async () =>
    (await import('../../policy/policy-gate.service.js')).PolicyGateService,
  customerFile: async () =>
    (await import('../../memory/customer-file/customer-file.service.js'))
      .CustomerFileService,
  learningConfig: async () =>
    (await import('../../learning/contracts.js')).BRAIN_CONFIG_PROVIDER,
  learningPlaybook: async () =>
    (await import('../../learning/contracts.js')).APPLICABLE_PLAYBOOK,
  playbookUse: async () =>
    (await import('../../learning/learning-candidates.service.js'))
      .LearningCandidatesService,
  moveChooser: async () =>
    (await import('../../learning/bandit/move-chooser.token.js')).MOVE_CHOOSER,
  catalogKnowledge: async () =>
    (
      await import('../../products/catalog-knowledge/catalog-knowledge-lookup.service.js')
    ).CatalogKnowledgeLookupService,
};

/**
 * Finds the outside services once, after the app graph is built. Lazy imports: nothing in AiModule
 * imports policy / memory / learning / products at file level.
 */
@Injectable()
export class BrainV3Ports implements OnModuleInit, BrainV3PortSet {
  private readonly logger = new Logger('BrainV3Ports');
  private readonly loaders: PortLoaders;
  policy: PolicyPort | null = null;
  customerFile: CustomerFilePort | null = null;
  learningConfig: LearningConfigPort | null = null;
  learningPlaybook: LearningPlaybookPort | null = null;
  playbookUse: PlaybookUsePort | null = null;
  catalogKnowledge: CatalogKnowledgePort | null = null;
  moveChooser: MoveChooserPort | null = null;

  constructor(
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() @Inject(BRAIN_V3_PORT_LOADERS) loaders?: PortLoaders,
  ) {
    this.loaders = loaders ?? DEFAULT_PORT_LOADERS;
  }

  /** Tests: set the ports directly. */
  static of(set: BrainV3PortSet): BrainV3Ports {
    const p = new BrainV3Ports();
    Object.assign(p, set);
    return p;
  }

  async onModuleInit(): Promise<void> {
    if (!this.moduleRef) return;
    const get = async <T>(key: keyof PortLoaders): Promise<T | null> => {
      try {
        const token = (await this.loaders[key]!()) as any;
        return this.moduleRef!.get(token, { strict: false }) ?? null;
      } catch (err: any) {
        this.logger.log(
          `${key} not available, default used: ${err?.message || err}`,
        );
        return null;
      }
    };
    this.policy = await get<PolicyPort>('policy');
    this.customerFile = await get<CustomerFilePort>('customerFile');
    this.learningConfig = await get<LearningConfigPort>('learningConfig');
    this.learningPlaybook = await get<LearningPlaybookPort>('learningPlaybook');
    this.playbookUse = await get<PlaybookUsePort>('playbookUse');
    this.catalogKnowledge = await get<CatalogKnowledgePort>('catalogKnowledge');
    this.moveChooser = this.loaders.moveChooser
      ? await get<MoveChooserPort>('moveChooser')
      : null;
    this.logger.log(
      `wired: policy=${!!this.policy} customerFile=${!!this.customerFile} config=${!!this.learningConfig} playbook=${!!this.learningPlaybook} catalogKnowledge=${!!this.catalogKnowledge} moveChooser=${!!this.moveChooser}`,
    );
  }
}

// ───────────────────────────── brain config (P9 → P2 seed) ─────────────────────────────

/** Pure: a P9 agent version → the v3 BrainConfig. Model / effort stay the owner's v3 settings. */
export function brainConfigFromVersion(
  v: LearningBrainConfig,
  fallback: BrainConfig,
): BrainConfig {
  const facts = (v.businessFacts || [])
    .filter((f) => f && String(f.value || '').trim())
    .map((f) => `- ${String(f.value).trim()}`);
  const briefing = [
    String(v.briefing || '').trim(),
    facts.length ? `Facts about the business:\n${facts.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const handbook = (v.handbook || [])
    .filter((t) => t && t.topic && t.body)
    .map((t) => ({
      topic: String(t.topic),
      title: String(t.title || t.topic),
      body: String(t.body),
    }));
  const examples: ExampleChat[] = (v.examples || [])
    .filter((e) => e && String(e.doText || '').trim())
    .map((e) => ({
      title: e.when?.customerType
        ? `Example (${e.when.customerType})`
        : 'Example',
      text: String(e.doText),
    }));
  return {
    ...fallback,
    versionId: `agent_version:${v.versionId}`,
    briefing: briefing || fallback.briefing,
    handbook: handbook.length ? handbook : fallback.handbook,
    examples: examples.length ? examples : fallback.examples,
  };
}

/**
 * The agent version for this conversation (P9), else the seeded org setting. The limits text comes
 * from the policy store when it has one (code enforces the same numbers in the gate).
 */
@Injectable()
export class IntegratedBrainConfigProvider implements BrainConfigProvider {
  private readonly logger = new Logger('BrainV3Config');
  constructor(
    private readonly fallback: DefaultBrainConfigProvider,
    private readonly ports: BrainV3Ports,
  ) {}

  async load(
    organizationId: string,
    opts?: { conversationId?: string | null; mode?: 'live' | 'shadow' },
  ): Promise<BrainConfig> {
    const base = await this.fallback.load(organizationId);
    let config = base;
    let source = 'seed';
    if (this.ports.learningConfig) {
      try {
        // Shadow v3 drafts read the live version (the one customers would get); P9 shadow
        // versions are compared through the eval runner, not here.
        const v = await this.ports.learningConfig.getConfig(organizationId, {
          conversationId: opts?.conversationId ?? null,
          mode: 'live',
        });
        if (v && String(v.briefing || '').trim()) {
          config = brainConfigFromVersion(v, base);
          source = 'agent_version';
        }
      } catch (err: any) {
        this.logger.warn(`agent version read failed: ${err?.message || err}`);
      }
    }
    if (this.ports.policy) {
      try {
        const snap = await this.ports.policy.snapshot(organizationId, null);
        if (snap?.promptSummary?.trim())
          config = { ...config, hardPolicySummary: snap.promptSummary.trim() };
      } catch (err: any) {
        this.logger.warn(`policy snapshot failed: ${err?.message || err}`);
      }
    }
    return { ...config, configSource: source };
  }
}

// ───────────────────────────── customer file (P5 → lead profile) ─────────────────────────────

@Injectable()
export class IntegratedCustomerFileProvider implements CustomerFileProvider {
  constructor(
    private readonly fallback: DefaultCustomerFileProvider,
    private readonly ports: BrainV3Ports,
  ) {}

  async build(input: CustomerFileInput): Promise<CustomerFile> {
    const port = this.ports.customerFile;
    if (port) {
      try {
        const f = await port.getForPrompt(
          input.organizationId,
          input.leadId,
          CUSTOMER_FILE_TOKENS,
        );
        if (f && !f.empty && f.text.trim()) {
          return {
            text: f.text,
            source: 'customer_file',
            factIds: f.factIds,
          };
        }
      } catch {
        /* default below */
      }
    }
    return this.fallback.build(input);
  }

  /** After a live send: count the facts the reply read (P5 used_count). */
  async markUsed(
    organizationId: string,
    leadId: string,
    file: CustomerFile,
  ): Promise<void> {
    if (!file.factIds?.length || !this.ports.customerFile) return;
    await this.ports.customerFile
      .markUsed(organizationId, leadId, file.factIds)
      .catch(() => undefined);
  }
}

// ───────────────────────────── policy gate (default checks + P3 enforce) ─────────────────────────────

/** Pure: products the search tool returned this turn (name + list price), for the P3 check. */
export function productsFromToolResults(
  toolResults: string[],
): CheckReplyInput['products'] {
  const out = new Map<string, CheckReplyInput['products'][number]>();
  for (const raw of toolResults) {
    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    for (const p of Array.isArray(parsed?.products) ? parsed.products : []) {
      const listPrice = Number(p?.basePrice);
      if (!p?.name || !Number.isFinite(listPrice) || listPrice <= 0) continue;
      const key = String(p.id || p.name);
      if (!out.has(key))
        out.set(key, {
          name: String(p.name),
          listPrice,
          productId: typeof p.id === 'string' ? p.id : null,
          productFamily: null,
        });
    }
  }
  return [...out.values()];
}

/** Pure: P3 hits → v3 gate checks (all block: v3 runs the gate on enforce). */
export function policyHitsToChecks(r: CheckReplyResult): PolicyCheck[] {
  if (r.verdict !== 'block') return [];
  return r.hits.map((h) => ({
    check: `policy_${h.check}`,
    outcome: 'block' as const,
    reason:
      h.check === 'price_below_allowed' || h.check === 'discount_over_limit'
        ? `Price below what we may offer${h.product ? ` for ${h.product}` : ''}${h.lowestAllowed ? ` (lowest ${h.lowestAllowed})` : ''}`
        : h.check === 'promise_not_allowed'
          ? 'Makes a promise the owner does not allow'
          : 'Shares information the owner keeps private',
    fix: h.fix,
    evidence: h.evidence,
    ...(h.evidence &&
    (h.check === 'price_below_allowed' || h.check === 'discount_over_limit')
      ? { safe: { kind: 'price' as const, texts: [h.evidence] } }
      : {}),
  }));
}

/** The P4 deterministic checks, then the P3 policy store check on enforce. */
@Injectable()
export class IntegratedPolicyGate implements PolicyGate {
  private readonly logger = new Logger('BrainV3Gate');
  constructor(
    private readonly fallback: DefaultPolicyGate,
    private readonly ports: BrainV3Ports,
  ) {}

  async check(input: PolicyGateInput): Promise<PolicyGateResult> {
    const base = await this.fallback.check(input);
    if (!this.ports.policy) return base;
    const reply = input.messages.join('\n');
    if (!reply.trim()) return base;
    try {
      const r = await this.ports.policy.checkReply({
        organizationId: input.organizationId,
        conversationId:
          input.conversationId === 'eval' ? null : input.conversationId,
        leadId: input.leadId ?? null,
        turnId: input.turnId ?? null,
        reply,
        products: productsFromToolResults(input.toolResults),
        mode: 'enforce',
      });
      const checks = [...base.checks, ...policyHitsToChecks(r)];
      return {
        ok: !checks.some((c) => c.outcome === 'block'),
        checks,
        gate: 'default+policy',
      };
    } catch (err: any) {
      this.logger.warn(`policy check failed: ${err?.message || err}`);
      return base;
    }
  }
}

// ───────────────────────────── playbook (P9) ─────────────────────────────

export function playbookItemFromView(v: PlaybookItemView): PlaybookItem {
  return {
    id: v.id,
    text: v.doText,
    standing: v.standing,
  };
}

@Injectable()
export class IntegratedPlaybook implements ApplicablePlaybook {
  constructor(private readonly ports: BrainV3Ports) {}

  async pick(input: PlaybookInput): Promise<PlaybookItem[]> {
    const port = this.ports.learningPlaybook;
    if (!port) return [];
    const situation = {
      customerType: input.customerType ?? null,
      productFamily: input.productFamily ?? null,
      stage: input.stageName ?? null,
      channel: 'whatsapp',
    };
    let items: PlaybookItemView[];
    try {
      items =
        (await port.forSituation(input.organizationId, situation, {
          conversationId: input.conversationId ?? null,
          kinds: [
            'style',
            'qualification',
            'objection_move',
            'followup_timing',
          ],
          // 16, so both alternatives of a P13 group reach the chooser before the cut to 8.
          limit: 16,
        })) || [];
    } catch {
      return [];
    }
    // P13: keep one item per group of alternatives. Off (its own switch / learningV3) or any
    // error → the same items, today's behaviour.
    const chosen = new Map<string, MoveChoiceView>();
    if (this.ports.moveChooser && items.length) {
      try {
        const r = await this.ports.moveChooser.applyToTurn(
          input.organizationId,
          {
            conversationId: input.conversationId ?? null,
            leadId: input.leadId ?? null,
            turnId: input.turnId ?? null,
            agentVersionId: input.agentVersionId ?? null,
            situation,
            items,
          },
        );
        if (Array.isArray(r?.items)) items = r.items;
        for (const c of r?.choices ?? []) chosen.set(c.chosenItemId, c);
      } catch {
        /* chooser failed: keep every item */
      }
    }
    return items.slice(0, 8).map((v) => {
      const item = playbookItemFromView(v);
      const c = chosen.get(v.id);
      return c
        ? {
            ...item,
            moveChoice: {
              choiceId: c.id,
              groupId: c.groupId,
              explored: c.explored,
              sticky: c.sticky,
              bucketKey: c.bucketKey,
            },
          }
        : item;
    });
  }

  async markUsed(organizationId: string, items: PlaybookItem[]) {
    if (!items.length || !this.ports.playbookUse) return;
    await this.ports.playbookUse
      .markUsed(
        organizationId,
        items.map((i) => i.id),
      )
      .catch(() => undefined);
  }
}

// ───────────────────────────── catalog knowledge (D2) ─────────────────────────────

/** What the search tool and the prompt get when a name is one we do not stock. */
export interface NotStockedNote {
  name: string;
  statement: string;
  whatItIs: string | null;
  substitute: string | null;
  sourcing: string | null;
  rules: string[];
}

/** Pure: lookup result → short notes (approved rows only; the service never returns drafts here). */
export function notStockedNotes(
  r: CatalogKnowledgeLookupResult | null | undefined,
): NotStockedNote[] {
  if (!r || r.kind !== 'not_stocked') return [];
  const seen = new Set<string>();
  const out: NotStockedNote[] = [];
  for (const h of r.notStocked) {
    if (seen.has(h.entryId)) continue;
    seen.add(h.entryId);
    out.push({
      name: h.name,
      statement: h.parts.statement,
      whatItIs: h.parts.whatItIs,
      substitute: h.parts.substitute?.sentence ?? null,
      sourcing: h.parts.sourcing?.sentence ?? null,
      rules: h.parts.rules ?? [],
    });
  }
  return out;
}

/** Prompt block for this turn when the customer named something we do not stock. */
export function notStockedBlock(notes: NotStockedNote[]): string {
  if (!notes.length) return '';
  const lines = notes.map((n) =>
    [
      `- ${n.name}: ${n.statement}`,
      n.whatItIs ? `  What it is: ${n.whatItIs}` : '',
      n.substitute ? `  You may offer: ${n.substitute}` : '',
      n.sourcing ? `  You may say: ${n.sourcing}` : '',
      ...n.rules.map((r) => `  Rule: ${r}`),
    ]
      .filter(Boolean)
      .join('\n'),
  );
  return `[NAMES WE DO NOT STOCK: the customer used one of these]\nSay plainly, in the customer's language, that we do not have it. Do not present any other product as that name. Offer an alternative only where a line below allows it. If a person on our team already offered or sent this item in this chat, the team's word wins: say you will check with the team instead.\n${lines.join('\n')}`;
}

/** The catalog-knowledge call, never throws (none on error). */
export async function lookupNotStocked(
  port: CatalogKnowledgePort | null | undefined,
  org: string,
  text: string,
): Promise<NotStockedNote[]> {
  if (!port || !String(text || '').trim()) return [];
  try {
    return notStockedNotes(await port.lookup(org, text));
  } catch {
    return [];
  }
}

// ───────────────────────────── negotiation (P3) ─────────────────────────────

export const NEGOTIATION_TOOL = 'work_out_price_offer';

/** What the negotiation tool needs from the turn. */
export interface NegotiationTurn {
  organizationId: string;
  leadId: string | null;
  conversationId: string | null;
  turnId: string | null;
  /** Shadow / eval: never write ledger events. */
  record: boolean;
  /** Eval: no ledger history to read. */
  noHistory: boolean;
}

/** Pure: the tool result text for the model. */
export function negotiationToolResult(
  d: NextOfferResult,
  productName: string,
): Record<string, unknown> {
  const sayNow: Record<string, string> = {
    hold: `Keep the price at ${d.price}. Explain the value; do not lower it this turn.`,
    offer: `You may offer ${d.price} for ${productName}.${d.needsTrade ? ' Ask for something in return (bigger quantity, quick confirmation or advance).' : ''}`,
    accept: `You may accept the customer's price of ${d.price}.`,
    hand_over:
      'Do not offer anything lower and do not promise a price. Say a senior colleague will confirm the best price, and call send_reply with handover true.',
  };
  return {
    action: d.action,
    price: d.price,
    percentOff: d.percentOff,
    needsTrade: d.needsTrade,
    explanation: d.explanation,
    sayNow: sayNow[d.action] ?? '',
  };
}

/** Called by the tool runner for work_out_price_offer. */
export async function runNegotiation(
  policy: PolicyPort,
  turn: NegotiationTurn,
  product: { id: string; name: string; basePrice: unknown; unit?: unknown },
  ask: { price?: number; percent?: number; tradeOffered?: boolean },
): Promise<{
  result: Record<string, unknown>;
  handover: string | null;
}> {
  const listPrice = Number(product.basePrice);
  if (!Number.isFinite(listPrice) || listPrice <= 0) {
    return {
      result: {
        action: 'hold',
        sayNow:
          'This product has no list price: do not name a number, say the team will confirm the rate.',
      },
      handover: null,
    };
  }
  const d = await policy.nextOffer({
    organizationId: turn.organizationId,
    leadId: turn.leadId,
    conversationId: turn.conversationId,
    turnId: turn.turnId,
    listPrice,
    productId: product.id,
    productName: product.name,
    unit: typeof product.unit === 'string' ? product.unit : null,
    ask: {
      price: Number(ask.price) > 0 ? Number(ask.price) : null,
      percent: Number(ask.percent) > 0 ? Number(ask.percent) : null,
      tradeOffered: ask.tradeOffered === true,
    },
    ...(turn.noHistory ? { history: [] } : {}),
    record: turn.record,
  });
  return {
    result: negotiationToolResult(d, product.name),
    handover:
      d.action === 'hand_over'
        ? (d.handover?.lines?.join(' ') ??
          'Customer asks for more than the discount limit')
        : null,
  };
}

/** "agent_version:<uuid>" → the uuid; seed / settings configs have no agent version. */
export function agentVersionIdOf(versionId: string | null | undefined) {
  const m = /^agent_version:(.+)$/.exec(String(versionId || ''));
  return m ? m[1] : null;
}
