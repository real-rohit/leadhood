import {
  EMPTY_BUSINESS_VOCABULARY,
  type BusinessVocabulary,
} from '../../products/business-vocabulary/business-vocabulary.util.js';
import { guessFamily, sourceGroupOf } from './reflector-features.util.js';
import type {
  ConversationRecord,
  Outcome,
  ReflectorMessage,
} from './reflector.types.js';

/**
 * Where the reflector reads won and lost conversations. Behind this small interface on purpose: today
 * it reads leads, stage history and messages (the same definitions as the P8 mining scripts); when
 * P7's `episodes` table is merged, an episodes-backed source replaces it without touching the core.
 */
export interface ReflectorDataSource {
  /**
   * Conversations with customer messages since `sinceMs`. Decided ones (won / lost) feed the
   * comparisons; open ones count only for the request report.
   */
  conversations(
    organizationId: string,
    sinceMs: number,
    settings?: { progressStages?: string[]; notBuyerLabels?: string[] },
  ): Promise<Array<ConversationRecord | OpenConversation>>;
  /** Names the business has said it does not stock (catalogue knowledge), lower case. */
  notStockedNames(organizationId: string): Promise<string[]>;
  /** The business's own product words (categories, other names, uses, units). */
  vocabulary(organizationId: string): Promise<BusinessVocabulary>;
}

/** Per-business inputs of `buildConversations` (all optional: without them the result is neutral). */
export interface BuildConversationOptions {
  vocab?: BusinessVocabulary;
  /** Open stages that count as "the chat did its job" (reflector settings `progressStages`). */
  progressStages?: string[];
  /** Stage or customer-type names that are not buyers (reflector settings `notBuyerLabels`). */
  notBuyerLabels?: string[];
}

/** An open conversation: only its customer messages are read (for the request report). */
export interface OpenConversation {
  id: string;
  leadId: string;
  outcome: 'open';
  customerType: string;
  messages: ReflectorMessage[];
}

export function isDecided(
  c: ConversationRecord | OpenConversation,
): c is ConversationRecord {
  return c.outcome === 'won' || c.outcome === 'lost';
}

/** Seller messages up to 6 h after the stage change still count (same exchange). */
const GRACE_MS = 6 * 3600 * 1000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The two read-only queries. Values are checked (uuid, ISO date) before they are put in the text, so
 * the same SQL runs through drizzle in the backend and through psql in the command-line dry run.
 */
export function reflectorQueries(organizationId: string, sinceMs: number) {
  if (!UUID_RE.test(organizationId)) throw new Error('Bad organization id');
  const since = new Date(sinceMs);
  if (!Number.isFinite(since.getTime())) throw new Error('Bad date');
  const ORG = `'${organizationId}'::uuid`;
  const SINCE = `'${since.toISOString()}'::timestamptz`;
  const leads = `
    select row_to_json(t) from (
      select l.id, l.conversation_id as c, l.source, l.updated_at as updated,
             s.name as stage, s.kind as stage_kind,
             ns.label as segment,
             (select pc.name from lead_products lp
                join products p on p.id = lp.product_id and p.organization_id = ${ORG}
                join product_categories pc on pc.id = p.category_id
               where lp.lead_id = l.id and lp.organization_id = ${ORG}
               group by pc.name order by count(*) desc, pc.name limit 1) as family,
             (select json_agg(json_build_object('to', ts.name, 'kind', ts.kind, 'at', a.created_at) order by a.created_at)
                from lead_activities a join lead_stages ts on ts.id = (a.metadata->>'toStageId')::uuid
               where a.lead_id = l.id and a.type = 'stage_change') as history
      from leads l
      join lead_stages s on s.id = l.stage_id
      left join nurture_segments ns on ns.id = l.segment_id
      where l.organization_id = ${ORG} and l.deleted_at is null and l.conversation_id is not null
        and exists (select 1 from messages m where m.organization_id = ${ORG}
                      and m.conversation_id = l.conversation_id and m.sender_type = 'customer'
                      and m.deleted_at is null and m.created_at >= ${SINCE})
    ) t`;
  const messages = `
    select row_to_json(t) from (
      select m.conversation_id as c, m.sender_type as s,
             (m.metadata ? 'decisionTrace') as ai,
             m.metadata->>'mediaType' as media,
             left(m.content, 400) as text,
             m.created_at as at
      from messages m
      where m.organization_id = ${ORG} and m.deleted_at is null and not m.is_internal
        and m.sender_type in ('customer', 'user', 'ai')
        and m.created_at >= ${SINCE}::timestamptz - interval '60 days'
        and m.conversation_id in (
          select distinct m2.conversation_id from messages m2
          where m2.organization_id = ${ORG} and m2.sender_type = 'customer'
            and m2.deleted_at is null and m2.created_at >= ${SINCE})
      order by m.conversation_id, m.created_at
    ) t`;
  const notStocked = `
    select row_to_json(t) from (
      select lower(e.name) as name from catalog_knowledge_entries e
      where e.organization_id = ${ORG} and e.status = 'approved'
    ) t`;
  // The org's own words and reflector settings (command-line dry run; the backend uses its loaders).
  const vocabulary = `
    select row_to_json(t) from (select
      (select coalesce(json_agg(json_build_object('name', c.name, 'aliases', c.aliases)), '[]')
         from product_categories c where c.organization_id = ${ORG} and c.deleted_at is null) as "categories",
      (select coalesce(json_agg(json_build_object('alias', a.alias, 'categoryName', c.name)), '[]')
         from catalog_knowledge_aliases a join product_categories c on c.id = a.target_category_id
        where a.organization_id = ${ORG} and a.status <> 'rejected') as "categoryAliases",
      (select coalesce(json_agg(x.n), '[]') from (
         select e.name as n from catalog_knowledge_entries e
          where e.organization_id = ${ORG} and e.status <> 'rejected'
         union all
         select a.alias from catalog_knowledge_aliases a
          where a.organization_id = ${ORG} and a.status <> 'rejected' and a.target_category_id is null) x) as "otherNames",
      (select coalesce(json_agg(r.use_case), '[]') from catalog_fit_rules r
        where r.organization_id = ${ORG} and r.status <> 'rejected') as "useCases",
      (select coalesce(json_agg(distinct p.unit), '[]') from products p
        where p.organization_id = ${ORG} and p.deleted_at is null and p.unit is not null) as "units",
      (select o.settings->'learningReflector' from organizations o where o.id = ${ORG}) as "reflectorSettings"
    ) t`;
  return { leads, messages, notStocked, vocabulary };
}

export interface RawLead {
  id: string;
  c: string;
  source: string | null;
  updated: string | null;
  stage: string;
  stage_kind: string;
  segment: string | null;
  family: string | null;
  history: Array<{ to: string; kind: string; at: string }> | null;
}

export interface RawMessage {
  c: string;
  s: string;
  ai: boolean | null;
  media: string | null;
  text: string | null;
  at: string;
}

const ms = (v: string | null | undefined) => (v ? new Date(v).getTime() : NaN);

/**
 * Raw rows → conversations, with the outcome rules of P8: won = reached a visit-or-later stage or a
 * won stage (leads imported as existing customers are left out: their chat is after the sale); lost =
 * a lost stage; vendors / job seekers / auto-replies are left out. Only messages up to the outcome
 * (+6 h) count. Caveat carried into every report: outcomes are stages that staff set themselves.
 */
export function buildConversations(
  leads: RawLead[],
  messages: RawMessage[],
  sinceMs: number,
  opts: BuildConversationOptions = {},
): Array<ConversationRecord | OpenConversation> {
  const vocab = opts.vocab ?? EMPTY_BUSINESS_VOCABULARY;
  const VISIT_STAGES = new Set(opts.progressStages ?? []);
  const NOT_A_BUYER = new Set(opts.notBuyerLabels ?? []);
  const msgsBy = new Map<string, RawMessage[]>();
  for (const m of messages) {
    if (!msgsBy.has(m.c)) msgsBy.set(m.c, []);
    msgsBy.get(m.c)!.push(m);
  }
  const leadsBy = new Map<string, RawLead[]>();
  for (const l of leads) {
    if (!leadsBy.has(l.c)) leadsBy.set(l.c, []);
    leadsBy.get(l.c)!.push(l);
  }
  const out: Array<ConversationRecord | OpenConversation> = [];
  for (const [cid, ls] of leadsBy) {
    const raw = msgsBy.get(cid) ?? [];
    if (!raw.length) continue;
    if (ls.some((l) => l.stage_kind === 'won' && l.source === 'import'))
      continue;
    if (
      ls.some(
        (l) => NOT_A_BUYER.has(l.stage) || NOT_A_BUYER.has(l.segment ?? ''),
      )
    )
      continue;
    let outcome: Outcome | 'open' = 'open';
    let outcomeAt: number | null = null;
    let lead = ls[0];
    for (const l of ls) {
      const hit = (l.history ?? []).find(
        (h) => VISIT_STAGES.has(h.to) || h.kind === 'won',
      );
      const reached =
        l.stage_kind === 'won' || VISIT_STAGES.has(l.stage) || !!hit;
      if (reached && outcome !== 'won') {
        outcome = 'won';
        outcomeAt = hit ? ms(hit.at) : null;
        lead = l;
      }
    }
    if (outcome !== 'won') {
      const lost = ls.filter((l) => l.stage_kind === 'lost');
      if (lost.length) {
        outcome = 'lost';
        lead = lost[lost.length - 1];
        const h = (lead.history ?? []).filter((x) => x.kind === 'lost');
        outcomeAt = h.length ? ms(h[h.length - 1].at) : null;
      }
    }
    const toMsg = (m: RawMessage): ReflectorMessage => ({
      role: m.s === 'customer' ? 'customer' : 'seller',
      ai: !!m.ai,
      text: m.text ?? '',
      media: m.media && m.media !== 'text' ? m.media : null,
      at: ms(m.at),
    });
    const customerType = lead.segment || 'Unknown type';
    if (outcome === 'open') {
      out.push({
        id: cid,
        leadId: lead.id,
        outcome: 'open',
        customerType,
        messages: raw
          .filter((m) => m.s === 'customer' && ms(m.at) >= sinceMs)
          .map(toMsg),
      });
      continue;
    }
    // Decided in the window: the outcome time (or, with no stage time, the lead's last update).
    const decidedAt = outcomeAt ?? ms(lead.updated);
    if (!Number.isFinite(decidedAt) || decidedAt < sinceMs) continue;
    const cutoff = outcomeAt != null ? outcomeAt + GRACE_MS : Infinity;
    const before = raw.filter((m) => ms(m.at) <= cutoff).map(toMsg);
    if (!before.some((m) => m.role === 'seller')) continue;
    if (!before.some((m) => m.role === 'customer')) continue;
    const allCustomerText = before
      .filter((m) => m.role === 'customer')
      .map((m) => m.text)
      .join('\n');
    const guessed = lead.family ? null : guessFamily(allCustomerText, vocab);
    out.push({
      id: cid,
      leadId: lead.id,
      outcome,
      outcomeAt,
      customerType,
      productFamily: lead.family || guessed || 'Unknown family',
      familySource: lead.family
        ? 'lead_products'
        : guessed
          ? 'chat_keywords'
          : 'unknown',
      sourceGroup: sourceGroupOf(lead.source),
      month: new Date(decidedAt).toISOString().slice(0, 7),
      messages: before,
    });
  }
  return out;
}

/** psql / drizzle rows → objects (`row_to_json` gives one json column per row). */
export function parseJsonRows<T>(rows: unknown[]): T[] {
  return rows.map((r: any) => {
    if (typeof r === 'string') return JSON.parse(r) as T;
    const v = r?.row_to_json ?? r;
    return (typeof v === 'string' ? JSON.parse(v) : v) as T;
  });
}
