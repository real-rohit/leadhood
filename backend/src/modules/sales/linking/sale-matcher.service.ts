import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { rowsOf } from '../sales-db.util.js';
import {
  applyTieBreak,
  decide,
  nameSimilarity,
  nameTokens,
  tradeWordForms,
  scoreCandidate,
  type CandidateFacts,
  type MatchDecision,
  type MatchSubject,
  type SaleLinkCandidate,
  type SaleLinkingSettings,
} from './linking.contracts.js';
import { loadBusinessVocabulary } from '../../products/business-vocabulary/business-vocabulary.query.js';

/** Operation name for the AI usage log (one cheap call, only to break a tie). */
export const SALE_LINK_TIEBREAK_OPERATION = 'sale_link_tiebreak';

export interface MatchResult extends MatchDecision {
  method: 'phone' | 'name' | 'none';
  tieBreak: {
    used: boolean;
    pick: string | null;
    why: string;
    error?: string;
  } | null;
}

const TIEBREAK_SCHEMA = {
  type: 'object',
  properties: {
    pick: {
      type: 'string',
      description:
        'The id of the lead that is this customer, or "none" when it cannot be told',
    },
    why: { type: 'string', description: 'One short sentence: why' },
  },
  required: ['pick', 'why'],
};

const DAY = 86_400_000;
/** A bound-parameter array: `array[$1, $2]` (casts per item when given). */
const arr = (values: string[], cast = '') =>
  sql`array[${sql.join(
    values.map((v) => (cast ? sql`${v}${sql.raw(cast)}` : sql`${v}`)),
    sql`, `,
  )}]`;
const daysBetween = (a: Date | string, b: Date | string) =>
  Math.max(
    0,
    Math.round((Date.parse(String(b)) - Date.parse(String(a))) / DAY),
  );

/**
 * Finds the lead of a sale. Phone first (last 10 digits on the lead or its chat). Without a phone hit:
 * leads whose name is like the written customer name, scored with city, salesperson, the lot /
 * product discussed in the chat, recent chats and the salesperson's recent work on the lead.
 * Deterministic; one cheap model call only when two candidates are too close to call.
 */
@Injectable()
export class SaleMatcherService {
  private readonly logger = new Logger(SaleMatcherService.name);

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private get db() {
    return this.database.db;
  }

  async match(
    organizationId: string,
    s: MatchSubject,
    st: SaleLinkingSettings,
    opts: { allowAi?: boolean; excludeLeadIds?: string[] } = {},
  ): Promise<MatchResult> {
    const exclude = opts.excludeLeadIds ?? [];
    if (!s.tradeWords) {
      const vocab = await loadBusinessVocabulary(this.database, organizationId);
      s = { ...s, tradeWords: tradeWordForms(vocab.kindWords) };
    }
    if (s.phoneLast10) {
      const facts = await this.byPhone(organizationId, s.phoneLast10, exclude);
      if (facts.length) {
        const scored = facts.map((f, i) => {
          const c = scoreCandidate(s, {
            ...f,
            samePhoneLeads: facts.length - 1,
          });
          // Same rule as the form link: open deal first, then the latest; the rest rank below it.
          return i === 0
            ? c
            : { ...c, confidence: Math.max(0.3, c.confidence - 0.07) };
        });
        return { ...decide(scored, st), method: 'phone', tieBreak: null };
      }
    }
    if (!s.customerName || !nameTokens(s.customerName, s.tradeWords).length)
      return { ...decide([], st), method: 'none', tieBreak: null };

    const facts = await this.byName(organizationId, s, exclude);
    if (!facts.length)
      return { ...decide([], st), method: 'none', tieBreak: null };
    await this.addContext(organizationId, s, facts);
    const scored = facts.map((f) => scoreCandidate(s, f));
    let decision = decide(scored, st);
    let tieBreak: MatchResult['tieBreak'] = null;
    if (decision.needsTieBreak && st.aiTieBreak && opts.allowAi !== false) {
      tieBreak = await this.tieBreak(organizationId, s, decision.candidates);
      if (tieBreak.pick) {
        decision = decide(
          applyTieBreak(decision.candidates, tieBreak.pick, tieBreak.why),
          st,
          { tieBroken: true },
        );
      }
    }
    return { ...decision, method: 'name', tieBreak };
  }

  /** Leads with this phone (lead phone or chat phone): open deal first, then the latest. */
  private async byPhone(
    org: string,
    last10: string,
    exclude: string[],
  ): Promise<CandidateFacts[]> {
    const rows = rowsOf<Record<string, any>>(
      await this.db.execute(sql`
        select l.id, l.name, l.company, l.phone, l.assigned_user_id, l.customer_data->>'city' as city,
          st.name as stage, st.kind as stage_kind
        from leads l
        left join conversations c on c.id = l.conversation_id
        left join lead_stages st on st.id = l.stage_id
        where l.organization_id = ${org} and l.deleted_at is null
          and (right(regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'), 10) = ${last10}
            or right(regexp_replace(coalesce(c.customer_phone, ''), '[^0-9]', '', 'g'), 10) = ${last10})
        order by l.is_open desc, l.updated_at desc
        limit 10`),
    );
    return rows
      .filter((r) => !exclude.includes(r.id))
      .map((r) => this.facts(r, true));
  }

  /** Leads whose name (or company) shares a word with the written name, best first (max 40). */
  private async byName(
    org: string,
    s: MatchSubject,
    exclude: string[],
  ): Promise<CandidateFacts[]> {
    const drop = [...(s.city ? [s.city] : []), ...(s.tradeWords ?? [])];
    const tokens = nameTokens(s.customerName, drop).filter(
      (t) => t.length >= 3,
    );
    const full = nameTokens(s.customerName, s.tradeWords).join(' ');
    if (!tokens.length && !full) return [];
    const likes = tokens
      .slice(0, 6)
      .map((t) => `%${t.replace(/[\\%_]/g, '')}%`);
    const likeSql = likes.length
      ? sql`or lower(coalesce(l.name, '')) like any(${arr(likes)})
          or lower(coalesce(l.company, '')) like any(${arr(likes)})`
      : sql``;
    const rows = rowsOf<Record<string, any>>(
      await this.db.execute(sql`
        select l.id, l.name, l.company, l.phone, l.assigned_user_id, l.customer_data->>'city' as city,
          st.name as stage, st.kind as stage_kind
        from leads l
        left join lead_stages st on st.id = l.stage_id
        where l.organization_id = ${org} and l.deleted_at is null
          and (similarity(lower(coalesce(l.name, '')), ${full}) > 0.3 ${likeSql})
        order by similarity(lower(coalesce(l.name, '')), ${full}) desc, l.updated_at desc
        limit 120`),
    );
    return rows
      .filter((r) => !exclude.includes(r.id))
      .map((r) => ({
        f: this.facts(r, false),
        sim: Math.max(
          nameSimilarity(s.customerName, r.name, drop),
          nameSimilarity(s.customerName, r.company, drop),
        ),
      }))
      .filter((x) => x.sim >= 0.4)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, 15)
      .map((x) => x.f);
  }

  private facts(r: Record<string, any>, phoneMatch: boolean): CandidateFacts {
    return {
      leadId: r.id,
      name: r.name ?? null,
      company: r.company ?? null,
      phone: r.phone ?? null,
      city: r.city ?? null,
      stage: r.stage ?? null,
      stageKind: r.stage_kind ?? null,
      assignedUserId: r.assigned_user_id ?? null,
      phoneMatch,
    };
  }

  /** Chats and the salesperson's recent work around the sale date, for the candidates. */
  private async addContext(
    org: string,
    s: MatchSubject,
    facts: CandidateFacts[],
  ) {
    if (!facts.length) return;
    const ids = facts.map((f) => f.leadId);
    const idList = arr(ids, '::uuid');
    const saleEnd = new Date(Date.parse(s.saleDate) + 2 * DAY).toISOString();
    const chatFrom = new Date(Date.parse(s.saleDate) - 120 * DAY).toISOString();
    const terms = s.productTerms.map((t) => `%${t.replace(/[\\%_]/g, '')}%`);
    const termSql = terms.length ? arr(terms) : null;
    const chats = rowsOf<Record<string, any>>(
      await this.db.execute(sql`
        select l.id as lead_id, max(m.created_at) as last_at,
          ${termSql ? sql`max(m.created_at) filter (where m.content ilike any(${termSql}))` : sql`null::timestamptz`} as product_at,
          ${termSql ? sql`(array_agg(m.content order by m.created_at desc) filter (where m.content ilike any(${termSql})))[1]` : sql`null::text`} as product_text
        from leads l
        join conversations c on c.organization_id = l.organization_id
          and (c.id = l.conversation_id or c.active_lead_id = l.id)
        join messages m on m.conversation_id = c.id and m.deleted_at is null
        where l.organization_id = ${org} and l.id = any(${idList})
          and m.created_at between ${chatFrom}::timestamptz and ${saleEnd}::timestamptz
        group by l.id`),
    );
    const byLead = new Map(chats.map((r) => [r.lead_id, r]));
    let touches = new Map<string, Date>();
    if (s.salespersonId) {
      const touchFrom = new Date(
        Date.parse(s.saleDate) - 30 * DAY,
      ).toISOString();
      const rows = rowsOf<Record<string, any>>(
        await this.db.execute(sql`
          select lead_id, max(created_at) as at from lead_activities
          where organization_id = ${org} and lead_id = any(${idList}) and performed_by_id = ${s.salespersonId}
            and type in ('call', 'form_submitted', 'note', 'note_added', 'message_sent', 'stage_change')
            and created_at between ${touchFrom}::timestamptz and ${saleEnd}::timestamptz
          group by lead_id`),
      );
      touches = new Map(rows.map((r) => [r.lead_id, new Date(r.at)]));
    }
    for (const f of facts) {
      const c = byLead.get(f.leadId);
      if (c?.last_at) f.lastChatDaysBefore = daysBetween(c.last_at, s.saleDate);
      if (c?.product_at) {
        f.productChatAt = new Date(c.product_at).toISOString();
        const text = String(c.product_text ?? '').toLowerCase();
        f.productTerm =
          s.productTerms.find((t) => text.includes(t.toLowerCase())) ??
          s.productTerms[0] ??
          null;
      }
      const t = touches.get(f.leadId);
      if (t) f.salespersonTouchDays = daysBetween(t, s.saleDate);
    }
  }

  /** One cheap model call: which of the close candidates is this customer? Never throws. */
  private async tieBreak(
    org: string,
    s: MatchSubject,
    candidates: SaleLinkCandidate[],
  ): Promise<NonNullable<MatchResult['tieBreak']>> {
    const close = candidates.slice(0, 3);
    if (!this.moduleRef)
      return { used: false, pick: null, why: '', error: 'AI not available' };
    try {
      const { AiCoreService } =
        await import('../../ai/services/ai-core.service.js');
      const ai = this.moduleRef?.get(AiCoreService, { strict: false });
      if (!ai)
        return { used: false, pick: null, why: '', error: 'AI not available' };
      const snippets = await this.lastCustomerLines(
        org,
        close.map((c) => c.leadId),
        s.saleDate,
      );
      const prompt = [
        "A sale was recorded without the customer's phone. Which lead is the customer?",
        `Sale: customer written as "${s.customerName ?? ''}", city "${s.city ?? ''}", date ${s.saleDate}, items: ${s.productTerms.join(', ') || 'not given'}.`,
        'Candidates:',
        ...close.map(
          (c, i) =>
            `${i + 1}. id ${c.leadId}: name "${c.name ?? ''}", city "${c.city ?? ''}", stage "${c.stage ?? ''}". Signals: ${c.reasons.map((r) => r.text).join('; ')}. Last customer messages: ${(snippets.get(c.leadId) ?? []).join(' | ') || 'none'}`,
        ),
        'Answer with the id of the lead that is clearly this customer, or "none" when it cannot be told. Do not guess.',
      ].join('\n');
      const out = await ai.generateStructured<{ pick?: string; why?: string }>(
        org,
        SALE_LINK_TIEBREAK_OPERATION,
        prompt,
        TIEBREAK_SCHEMA,
        'You match sales records to customer leads for a business. Be careful: a wrong match marks the wrong customer as a buyer.',
        'low',
      );
      const pick =
        close.find((c) => c.leadId === String(out?.pick ?? '').trim())
          ?.leadId ?? null;
      return { used: true, pick, why: String(out?.why ?? '').slice(0, 300) };
    } catch (err) {
      const msg = String((err as Error)?.message || err).slice(0, 200);
      this.logger.warn(`sale link tie-break skipped: ${msg}`);
      return { used: false, pick: null, why: '', error: msg };
    }
  }

  private async lastCustomerLines(
    org: string,
    leadIds: string[],
    saleDate: string,
  ) {
    const out = new Map<string, string[]>();
    if (!leadIds.length) return out;
    const idList = arr(leadIds, '::uuid');
    const until = new Date(Date.parse(saleDate) + 2 * DAY).toISOString();
    const rows = rowsOf<Record<string, any>>(
      await this.db.execute(sql`
        select lead_id, content from (
          select l.id as lead_id, m.content, row_number() over (partition by l.id order by m.created_at desc) as n
          from leads l join messages m on m.conversation_id = l.conversation_id
          where l.organization_id = ${org} and l.id = any(${idList}) and m.sender_type = 'customer'
            and m.deleted_at is null and m.created_at <= ${until}::timestamptz and coalesce(m.content, '') <> ''
        ) x where n <= 3`),
    );
    for (const r of rows) {
      const list = out.get(r.lead_id) ?? [];
      list.push(String(r.content).replace(/\s+/g, ' ').slice(0, 120));
      out.set(r.lead_id, list);
    }
    return out;
  }
}
