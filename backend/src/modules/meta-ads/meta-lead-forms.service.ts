import { Optional, BadRequestException, Injectable } from '@nestjs/common';
import { MetaTokenService } from '../meta-connection/meta-token.service.js';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { metaAdsConnections } from '../../core/database/schema/meta_ads.js';
import { setConnectionMetaSubKey } from './meta-ads-metadata.util.js';
import {
  QUALIFICATION_FIELDS,
  formAnswerLabel,
  formQuestionKey,
  type MetaFormMapping,
  type QualificationKey,
} from '../leads/utils/lead-qualification.util.js';

const SKIP_QUESTIONS = new Set(['full_name', 'phone', 'phone_number', 'email', 'inbox_url', 'first_name', 'last_name']);

/**
 * Meta lead forms the business already runs: each form's questions (read from the leads it sent),
 * which lead field each answer is saved to and how the answer reads. The owner can change the
 * field (or ignore a question) and rename answers; new form leads use it from the next sync.
 */
@Injectable()
export class MetaLeadFormsService {
  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly tokens?: MetaTokenService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async connection(organizationId: string) {
    const [c] = await this.db
      .select({ accessToken: metaAdsConnections.accessToken, metadata: metaAdsConnections.metadata })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    if (!c) return null;
    const accessToken = (await this.tokens?.tokenOr(organizationId, 'leads', c.accessToken)) ?? c.accessToken;
    return { ...c, accessToken };
  }

  async list(organizationId: string) {
    const conn = await this.connection(organizationId);
    const mappings = ((conn?.metadata as any)?.formMapping ?? {}) as Record<string, MetaFormMapping>;
    const rows = (await this.db.execute(sql`
      select a.form_id, count(*)::int as leads, max(a.created_time) as last_at,
             count(a.lead_id)::int as matched
      from meta_ad_attributions a
      where a.organization_id = ${organizationId} and a.source = 'lead_ads' and a.form_id is not null
      group by a.form_id order by max(a.created_time) desc nulls last limit 20
    `)) as unknown as { form_id: string; leads: number; last_at: string | null; matched: number }[];
    const forms = [];
    for (const r of Array.from(rows)) {
      const answers = (await this.db.execute(sql`
        select f->>'name' as q, f->'values'->>0 as v, count(*)::int as n
        from meta_ad_attributions a, jsonb_array_elements(a.raw_payload->'field_data') f
        where a.organization_id = ${organizationId} and a.form_id = ${r.form_id}
        group by 1, 2 order by 1, 3 desc
      `)) as unknown as { q: string; v: string | null; n: number }[];
      const mapping = mappings[r.form_id] ?? {};
      const byQ = new Map<string, { value: string; count: number }[]>();
      for (const a of Array.from(answers)) {
        if (!a.q || SKIP_QUESTIONS.has(a.q)) continue;
        if (!byQ.has(a.q)) byQ.set(a.q, []);
        if (a.v) byQ.get(a.q)!.push({ value: a.v, count: a.n });
      }
      const name = conn?.accessToken
        ? await fetch(`https://graph.facebook.com/v21.0/${r.form_id}?fields=name&access_token=${encodeURIComponent(conn.accessToken)}`)
            .then((x) => x.json())
            .then((j: any) => (j?.name as string) || null)
            .catch(() => null)
        : null;
      forms.push({
        formId: r.form_id,
        name: name || r.form_id,
        leads: r.leads,
        matched: r.matched,
        lastAt: r.last_at,
        questions: [...byQ.entries()].map(([q, vals]) => {
          // Free-text questions (city) have many answers: show the top ones only.
          const top = vals.slice(0, 12);
          return {
            question: q,
            label: q.replace(/_/g, ' ').replace(/\?$/, '').trim(),
            field: mapping[q]?.field ?? null,
            autoField: formQuestionKey(q, null),
            savedAs: formQuestionKey(q, mapping),
            answers: top.map((a) => ({
              value: a.value,
              count: a.count,
              label: mapping[q]?.answers?.[a.value] ?? null,
              savedAs: formAnswerLabel(q, a.value, mapping),
            })),
            moreAnswers: Math.max(0, vals.length - top.length),
          };
        }),
      });
    }
    return {
      fields: QUALIFICATION_FIELDS.map((f) => ({ key: f.key, label: f.label })),
      forms,
    };
  }

  async saveMapping(organizationId: string, formId: string, mapping: MetaFormMapping) {
    if (!/^\d{5,25}$/.test(formId)) throw new BadRequestException('Unknown form');
    const conn = await this.connection(organizationId);
    if (!conn) throw new BadRequestException('Connect Meta Ads first');
    const keys = new Set<string>(QUALIFICATION_FIELDS.map((f) => f.key));
    const clean: MetaFormMapping = {};
    for (const [q, m] of Object.entries(mapping ?? {}).slice(0, 40)) {
      const field = m?.field === 'ignore' ? 'ignore' : m?.field && keys.has(m.field) ? (m.field as QualificationKey) : null;
      const answers = Object.fromEntries(
        Object.entries(m?.answers ?? {})
          .filter(([, v]) => typeof v === 'string' && v.trim())
          .slice(0, 50)
          .map(([k, v]) => [k.slice(0, 200), String(v).trim().slice(0, 120)]),
      );
      if (field || Object.keys(answers).length) clean[q.slice(0, 200)] = { ...(field ? { field } : {}), ...(Object.keys(answers).length ? { answers } : {}) };
    }
    // Answer labels merge with the saved ones (the page shows only the top answers of a question);
    // an empty label sent for an answer removes it.
    const saved = (((conn.metadata ?? {}) as Record<string, any>).formMapping?.[formId] ?? {}) as MetaFormMapping;
    const sentEmpty = new Map<string, Set<string>>();
    for (const [q, m] of Object.entries(mapping ?? {})) {
      for (const [k, v] of Object.entries(m?.answers ?? {})) if (typeof v === 'string' && !v.trim()) {
        if (!sentEmpty.has(q)) sentEmpty.set(q, new Set());
        sentEmpty.get(q)!.add(k);
      }
    }
    const merged: MetaFormMapping = {};
    for (const q of new Set([...Object.keys(saved), ...Object.keys(clean)])) {
      const answers = { ...(saved[q]?.answers ?? {}), ...(clean[q]?.answers ?? {}) };
      for (const k of sentEmpty.get(q) ?? []) delete answers[k];
      const field = q in clean ? clean[q].field : mapping && q in mapping ? undefined : saved[q]?.field;
      if (field || Object.keys(answers).length) merged[q] = { ...(field ? { field } : {}), ...(Object.keys(answers).length ? { answers } : {}) };
    }
    await setConnectionMetaSubKey(this.db, organizationId, 'formMapping', formId, merged);
    return this.list(organizationId);
  }
}
