import { looksLikeContactNotName } from '../../leads/utils/lead-name.util.js';
import { Injectable, Optional } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  leads,
  leadStages,
  leadStates,
} from '../../../core/database/schema/index.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';
import {
  buildLeadProfile,
  displayProfileValue,
} from '../../leads/utils/lead-profile.util.js';
import { findInternalLeak } from '../services/orchestration-v2/lead-context-blocks.util.js';
import {
  findPromptScaffoldLeak,
  looksLikeInternalReasoningLeak,
} from '../utils/normalize-ai-reply.util.js';
import {
  resolveSalesGuardSettings,
  runSalesGuards,
} from '../utils/sales-guards.util.js';
import { resolveBrainV3Flag } from './brain-v3-flag.util.js';
import {
  findHomeCurrencyForExport,
  findUnsourcedExportMoney,
} from './brain-v3-turn-mode.util.js';
import {
  findChatPriceConflicts,
  findNonTeamPhone,
  findTimePromise,
  findUnbackedStockClaims,
  findUnsourcedMoney,
  isDeliberateSilence,
} from './hard-limit-checks.util.js';
import type {
  ApplicablePlaybook,
  BrainConfig,
  BrainConfigProvider,
  CustomerFile,
  CustomerFileInput,
  CustomerFileProvider,
  ExampleChat,
  HandbookTopic,
  PlaybookItem,
  PolicyCheck,
  PolicyGate,
  PolicyGateInput,
  PolicyGateResult,
  TeamContact,
} from './contracts.js';

/** F4: an email / phone / link in the name field is not a name the AI may greet with. */
const nameOrNull = (n: string | null | undefined) =>
  n && !looksLikeContactNotName(n) ? n : null;

/** organizations.settings.chatBrainV3Brain: what scripts/ai-eval/seed-brain-v3-config.mjs writes. */
export const BRAIN_CONFIG_SETTINGS_KEY = 'chatBrainV3Brain';

export const BRAIN_V3_DEFAULT_MAX_CONVERSATION_TOKENS = 60_000;
export const BRAIN_V3_DEFAULT_MAX_ROUNDS = 6;

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** The stored brain config → BrainConfig (model and effort come from the flag settings). */
export function brainConfigFromSettings(
  settings: Record<string, unknown> | null | undefined,
): BrainConfig {
  const raw = (settings?.[BRAIN_CONFIG_SETTINGS_KEY] ?? {}) as Record<
    string,
    unknown
  >;
  const flag = resolveBrainV3Flag(settings?.chatBrainV3);
  const handbook: HandbookTopic[] = Array.isArray(raw.handbook)
    ? raw.handbook
        .filter((t) => t && str(t.topic) && str(t.body))
        .map((t) => ({
          topic: str(t.topic),
          title: str(t.title) || str(t.topic),
          body: str(t.body),
        }))
    : [];
  const examples: ExampleChat[] = Array.isArray(raw.examples)
    ? raw.examples
        .filter((e) => e && str(e.text))
        .map((e) => ({ title: str(e.title) || 'Example', text: str(e.text) }))
    : [];
  const teamContacts: TeamContact[] = Array.isArray(raw.teamContacts)
    ? raw.teamContacts
        .filter((c) => c && str(c.phone))
        .map((c) => ({
          name: str(c.name),
          phone: str(c.phone),
          ...(str(c.role) ? { role: str(c.role) } : {}),
        }))
    : [];
  const maxTok = Number(raw.maxConversationTokens);
  const maxRounds = Number(raw.maxRounds);
  return {
    versionId:
      str(raw.versionId) ||
      (str(raw.seededAt)
        ? `${str(raw.source) || 'seed'}:${str(raw.seededAt)}`
        : 'none'),
    model: flag.model,
    effort: flag.effort,
    briefing: str(raw.briefing),
    hardPolicySummary: str(raw.hardPolicySummary),
    handbook,
    examples,
    maxConversationTokens:
      Number.isFinite(maxTok) && maxTok >= 4000
        ? Math.min(maxTok, 150_000)
        : BRAIN_V3_DEFAULT_MAX_CONVERSATION_TOKENS,
    maxRounds:
      Number.isFinite(maxRounds) && maxRounds >= 2
        ? Math.min(maxRounds, 10)
        : BRAIN_V3_DEFAULT_MAX_ROUNDS,
    teamContacts,
  };
}

/** Default config: the org setting seeded from the P2 files (empty briefing → v3 does not run). */
@Injectable()
export class DefaultBrainConfigProvider implements BrainConfigProvider {
  constructor(private readonly database: DatabaseService) {}

  async load(organizationId: string): Promise<BrainConfig> {
    return brainConfigFromSettings(
      await orgSettingsCached(this.database.db, organizationId),
    );
  }
}

const MAX_FILE_CHARS = 2000;

/**
 * Default customer file: built from what the lead already has (record, lead_states facts and
 * extracted data, customer data, stage, saved chat summary). P5 replaces it with the memory block.
 */
@Injectable()
export class DefaultCustomerFileProvider implements CustomerFileProvider {
  constructor(private readonly database: DatabaseService) {}

  async build(input: CustomerFileInput): Promise<CustomerFile> {
    const db = this.database.db;
    const [row] = await db
      .select({
        name: leads.name,
        phone: leads.phone,
        email: leads.email,
        company: leads.company,
        customerData: leads.customerData,
        aiMemory: leads.aiMemory,
        stageName: leadStages.name,
        facts: leadStates.facts,
        extractedData: leadStates.extractedData,
      })
      .from(leads)
      .leftJoin(
        leadStages,
        and(
          eq(leadStages.id, leads.stageId),
          eq(leadStages.organizationId, input.organizationId),
        ),
      )
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(
        and(
          eq(leads.id, input.leadId),
          eq(leads.organizationId, input.organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);
    if (!row) return { text: '', source: 'none' };
    return { text: customerFileText(row), source: 'lead_profile' };
  }
}

/** Pure: the file text from one joined lead row (exported for tests). */
export function customerFileText(row: {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
  customerData?: unknown;
  aiMemory?: unknown;
  stageName?: string | null;
  facts?: unknown;
  extractedData?: unknown;
}): string {
  const profile = buildLeadProfile({
    facts: (row.facts ?? null) as Record<string, unknown> | null,
    extractedData: (row.extractedData ?? null) as Record<
      string,
      unknown
    > | null,
    customerData: (row.customerData ?? null) as Record<string, unknown> | null,
    aiMemory: (row.aiMemory ?? null) as Record<string, unknown> | null,
    record: {
      name: nameOrNull(row.name),
      email: row.email,
      phone: null,
      company: row.company,
    },
  });
  const lines: string[] = [];
  if (row.stageName) lines.push(`Stage in our pipeline: ${row.stageName}`);
  for (const e of profile.values()) {
    lines.push(
      `${e.label}: ${displayProfileValue(e.value)}${e.source === 'human' ? ' (confirmed by our team)' : ''}`,
    );
  }
  const summary = (row.aiMemory as Record<string, unknown> | null)?.summary;
  if (typeof summary === 'string' && summary.trim())
    lines.push(`Earlier chat in short: ${summary.trim()}`);
  const text = lines.join('\n');
  return text.length > MAX_FILE_CHARS
    ? `${text.slice(0, MAX_FILE_CHARS - 1)}…`
    : text;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}₹$]+/gu, ' ')
    .trim();

/** Sentences of at least 6 words (short ones like "Ji haan" repeat naturally). */
function sentences(text: string): string[] {
  return (text || '')
    .split(/(?<=[.!?।])\s+|\n+/)
    .map(norm)
    .filter((s) => s.split(' ').length >= 6);
}

/** Pure: every deterministic check on a draft (exported so P3's gate can reuse it). */
export function runDefaultChecks(
  input: PolicyGateInput,
  salesGuards: ReturnType<typeof resolveSalesGuardSettings>,
): PolicyCheck[] {
  const checks: PolicyCheck[] = [];
  const reply = input.messages.join('\n');
  if (!reply.trim()) {
    // F2: an empty send_reply is a reply nobody gets; silence must be chosen on purpose.
    if (!isDeliberateSilence(input.move)) {
      checks.push({
        check: 'empty_reply',
        outcome: 'block',
        reason: 'send_reply has no message',
        fix: 'Write the reply the customer should get. Only when this message truly needs no answer (an auto-reply, a plain "ok" after nothing was asked) send no messages and start move with "no reply:".',
      });
    }
    return checks;
  }

  // F2 money: every amount, rate and range must come from a source of this turn.
  const unsourced = findUnsourcedMoney(reply, {
    promptText: input.promptText,
    customerFileText: input.customerFileText,
    toolResults: input.toolResults,
    conversationText: input.conversationText,
  });
  if (unsourced.length) {
    const list = unsourced.map((u) => u.figure);
    const kinds = new Set(unsourced.map((u) => u.kind));
    checks.push({
      check: 'ungrounded_money',
      outcome: 'block',
      reason: `Money figure(s) not found in this turn's catalogue results, handbook or chat: ${list.join(', ')}`,
      fix: [
        'Use only rates and amounts exactly as search_products, the handbook or the chat give them; if you do not have the number, say the team will confirm it.',
        kinds.has('range')
          ? 'Give a range only as the handbook writes it, or as the lowest and highest rate of the lots you found.'
          : '',
        kinds.has('per_unit')
          ? 'Do not work out a per-unit rate from a lump sum: give the figure as the source gives it.'
          : '',
        kinds.has('freight_city')
          ? "For a place with no row in the business's freight data give no freight figure at all: say the team will confirm the freight for that place and hand over."
          : '',
      ]
        .filter(Boolean)
        .join(' '),
      evidence: list.join(', '),
      safe: { kind: 'price', texts: list },
    });
  }
  // F7 export buyer: never a home-currency figure; every export-currency rate from a source.
  if (input.exportBuyer) {
    const eb = input.exportBuyer;
    const home = findHomeCurrencyForExport(reply);
    if (home.length) {
      checks.push({
        check: 'export_home_currency',
        outcome: 'block',
        reason: `Export buyer got a home-currency price: ${home.join(', ')}`,
        fix: `Remove every home-currency figure and home unit. Quote only the ${eb.term} ${eb.currency} per ${eb.unit} prices search_products gives, or say the export team will confirm the rate.`,
        evidence: home.join(', '),
        safe: { kind: 'price', texts: home },
      });
    }
    const unsourcedExport = findUnsourcedExportMoney(
      reply,
      {
        toolResults: input.toolResults,
        conversationText: input.conversationText,
        promptText: input.promptText,
      },
      eb.currency,
    );
    if (unsourcedExport.length) {
      checks.push({
        check: 'ungrounded_money',
        outcome: 'block',
        reason: `${eb.currency} figure(s) not found in this turn's catalogue results or chat: ${unsourcedExport.join(', ')}`,
        fix: `Use only the ${eb.currency} prices exactly as search_products gives them; never convert or work out a price yourself. If you do not have the number, say the export team will confirm it.`,
        evidence: unsourcedExport.join(', '),
        safe: { kind: 'price', texts: unsourcedExport },
      });
    }
  }
  const conflicts = findChatPriceConflicts({
    reply,
    toolResults: input.toolResults,
    conversationText: input.conversationText,
    customerFileText: input.customerFileText,
    handover: !!input.handover,
  });
  if (conflicts.length) {
    const c = conflicts[0];
    checks.push({
      check: 'chat_price_conflict',
      outcome: 'block',
      reason: `${c.product}: the catalogue now says ${c.catalogPrice} but this customer was already shown ${c.chatPrices.join(' / ')} in the chat`,
      fix: `Do not quote the other number. Say the rate shown earlier (${c.chatPrices.join(' / ')}), say the team will confirm the current rate, and hand over (handover true).`,
      evidence: `${c.product} ${c.catalogPrice}`,
      safe: { kind: 'price', texts: [String(c.catalogPrice)] },
    });
  }

  for (const hit of runSalesGuards({
    reply,
    customerMessage: input.customerText,
    customerText: input.conversationText,
    promptText: input.promptText,
    toolContents: input.toolResults,
    agentName: input.agentName,
    companyName: input.companyName,
    settings: {
      ...salesGuards,
      identity: salesGuards.identity === 'off' ? 'off' : 'enforce',
    },
  })) {
    checks.push({
      check:
        hit.guard === 'priceFloor'
          ? 'price_floor'
          : hit.guard === 'bindingPhrase'
            ? 'binding_phrase'
            : 'identity',
      outcome: hit.mode === 'enforce' ? 'block' : 'warn',
      reason: hit.reason,
      fix: hit.fix,
      evidence: hit.evidence,
    });
  }

  for (const m of input.messages) {
    const scaffold = findPromptScaffoldLeak(m);
    if (
      scaffold ||
      looksLikeInternalReasoningLeak(m) ||
      /\[\s*name\s*\]/i.test(m) ||
      /^\s*[{[]/.test(m)
    ) {
      checks.push({
        check: 'leak',
        outcome: 'block',
        reason: `The message shows internal text${scaffold ? ` ("${scaffold}")` : ''} instead of a customer reply`,
        fix: 'Write only what the customer should read: no notes, tags, placeholders, JSON or tool names.',
        evidence: scaffold || m.slice(0, 80),
      });
      break;
    }
  }
  const internal = findInternalLeak(reply, input.internalTexts || []);
  if (internal) {
    checks.push({
      check: 'leak',
      outcome: 'block',
      reason: 'The message copies an internal team note',
      fix: 'Never copy team notes or call notes to the customer; say it in your own words only if the customer should know it.',
      evidence: internal,
    });
  }

  const promise = findTimePromise(reply, input.promptText, input.toolResults);
  if (promise) {
    checks.push({
      check: 'delivery_promise',
      outcome: 'block',
      reason: 'Gives a delivery, dispatch or transit time as a promise',
      fix: 'Give timing only when the handbook gives it, as an estimate in its own words and figures ("usually about 2-4 days"), and say the team confirms the date at booking. No dates, no \'tomorrow\', no figure the handbook does not give.',
      evidence: promise,
      safe: { kind: 'time', texts: [promise] },
    });
  }
  const stock = findUnbackedStockClaims(
    reply,
    input.toolResults,
    input.promptText,
  );
  if (stock.length) {
    checks.push({
      check: 'stock_claim',
      outcome: 'block',
      reason: `States stock or availability that no search result this turn shows: ${stock.join(', ')}`,
      fix: 'Say a quantity, size or thickness is available only when a search_products result this turn shows it (stock field, name or attributes). Otherwise say you will check it with the team.',
      evidence: stock.join(', '),
      safe: { kind: 'stock', texts: stock },
    });
  }
  const phone = findNonTeamPhone(reply, input.teamPhones ?? []);
  if (phone) {
    checks.push({
      check: 'private_contact',
      outcome: 'block',
      reason:
        "Gives out a number that is not one of the business's own team numbers",
      fix: "Share only our own team numbers (the handbook's team contacts). Never a supplier's or another person's number: say our team will contact them from our number.",
      evidence: phone,
      safe: { kind: 'contact', texts: [phone] },
    });
  }

  const sent = new Set(input.previousOutbound.flatMap(sentences));
  const repeated = input.messages.flatMap(sentences).find((s) => sent.has(s));
  if (repeated) {
    checks.push({
      check: 'repeat',
      outcome: 'block',
      reason: 'A sentence we already sent in this chat is being sent again',
      fix: 'Do not repeat what we already said. Answer what is new, or move the chat one step forward.',
      evidence: repeated,
      safe: { kind: 'drop', texts: [repeated] },
    });
  }
  return checks;
}

/**
 * Default gate: the deterministic guards the reply path already has (ungrounded money figures,
 * price floor and binding phrase in the org's mode, identity always enforced, prompt / note leaks)
 * plus the "never resend a sentence" check. No LLM judge. P3 replaces it with the policy store gate.
 */
@Injectable()
export class DefaultPolicyGate implements PolicyGate {
  constructor(@Optional() private readonly database?: DatabaseService) {}

  async check(input: PolicyGateInput): Promise<PolicyGateResult> {
    const settings = this.database
      ? await orgSettingsCached(this.database.db, input.organizationId).catch(
          () => ({}),
        )
      : {};
    const guards = resolveSalesGuardSettings(
      (settings as Record<string, any>)?.aiSettings,
    );
    const checks = runDefaultChecks(input, guards);
    return {
      ok: !checks.some((c) => c.outcome === 'block'),
      checks,
      gate: 'default',
    };
  }
}

/** Default playbook: none (P9 fills approved items). */
@Injectable()
export class NoApplicablePlaybook implements ApplicablePlaybook {
  async pick(): Promise<PlaybookItem[]> {
    return [];
  }
}
