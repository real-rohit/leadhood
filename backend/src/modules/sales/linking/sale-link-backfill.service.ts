import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import type { SaleFormMapping } from '../../../core/database/schema/sales.js';
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { leadLinkFieldKey } from '../../operations/forms/form-lead-link.util.js';
import { draftFromFormEntry, type SalesViewer } from '../contracts.js';
import { rowsOf, withOrg } from '../sales-db.util.js';
import { SalesWritersService } from '../sales-writers.service.js';
import { SalesService } from '../sales.service.js';
import {
  decide,
  last10Of,
  productTermsOf,
  type MatchSubject,
  type SaleLinkBand,
} from './linking.contracts.js';
import { SaleLinkingSettingsService } from './linking-settings.service.js';
import {
  SaleLinkingService,
  subjectOfSale,
  type ProposalRow,
} from './sale-linking.service.js';
import {
  SaleMatcherService,
  type MatchResult,
} from './sale-matcher.service.js';

const ADMIN = ['owner', 'admin', 'super_admin'];

export interface BackfillSummary {
  organizationId: string;
  dryRun: boolean;
  /** Old entries of sale forms with no sale yet, and unlinked sales, looked at. */
  formEntries: number;
  unlinkedSales: number;
  /** Per band: how many would link (high), are likely (medium), possible (low), have nothing (none). */
  bands: Record<SaleLinkBand, number>;
  /** By how the best candidate was found. */
  methods: Record<string, number>;
  /** Entries that already had a lead link on the form itself. */
  entryAlreadyLinked: number;
  /** Phone numbers in these records that belong to two or more leads (merge first). */
  sharedPhones: number;
  written: number;
  forms: Array<{
    formId: string;
    name: string;
    entries: number;
    bands: Record<SaleLinkBand, number>;
  }>;
}

const emptyBands = (): Record<SaleLinkBand, number> => ({
  high: 0,
  medium: 0,
  low: 0,
  none: 0,
});

/**
 * Backfill as proposals only (package S2): runs the matcher over an org's unlinked sales and over the
 * old entries of its sale forms that have no sale yet, and writes `sale_link_proposals` (origin
 * backfill) for the owner to approve in bulk. Nothing is linked or imported until approved. No AI
 * call (deterministic only). `dryRun` writes nothing and returns counts only.
 */
@Injectable()
export class SaleLinkBackfillService {
  private readonly logger = new Logger(SaleLinkBackfillService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly sales: SalesService,
    private readonly writers: SalesWritersService,
    private readonly settings: SaleLinkingSettingsService,
    private readonly matcher: SaleMatcherService,
    private readonly linking: SaleLinkingService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Sale forms of the org (records_sale) with their mapping and questions. */
  private async saleForms(org: string) {
    return withOrg(this.db, org, async (tx) =>
      rowsOf<Record<string, any>>(
        await tx.execute(sql`
          select m.form_id, m.mapping, f.name, f.fields from sale_form_mappings m
          join ops_forms f on f.id = m.form_id and f.deleted_at is null
          where m.organization_id = ${org} and m.records_sale = true`),
      ),
    );
  }

  /**
   * The matcher over everything old. `formIds` limits it (e.g. the dry run names the owner's three
   * forms before they are marked); else the org's sale forms.
   */
  async run(
    organizationId: string,
    opts: { dryRun: boolean; formIds?: string[]; limit?: number } = {
      dryRun: true,
    },
  ): Promise<BackfillSummary> {
    const st = await this.settings.get(organizationId);
    const summary: BackfillSummary = {
      organizationId,
      dryRun: opts.dryRun,
      formEntries: 0,
      unlinkedSales: 0,
      bands: emptyBands(),
      methods: {},
      entryAlreadyLinked: 0,
      sharedPhones: 0,
      written: 0,
      forms: [],
    };
    if (!opts.dryRun && !st.moduleOn)
      throw new BadRequestException(
        'Turn on the sales ledger first (Settings → Sales)',
      );
    const limit = Math.min(5000, Math.max(1, opts.limit ?? 2000));
    const count = (m: MatchResult) => {
      summary.bands[m.band] += 1;
      summary.methods[m.method] = (summary.methods[m.method] ?? 0) + 1;
      if (m.best?.reasons.some((r) => r.code === 'phone_shared'))
        summary.sharedPhones += 1;
    };

    // 1. Old entries of sale forms that have no sale row yet.
    // A dry run may run where the ledger is not migrated yet (no sales tables): then every old entry counts.
    const [reg] = rowsOf<{ ledger: boolean }>(
      await this.db.execute(sql`select to_regclass('public.sales') is not null
        and to_regclass('public.sale_form_mappings') is not null as ledger`),
    );
    const ledger = !!reg?.ledger;
    if (!ledger && !opts.dryRun)
      throw new BadRequestException(
        'Turn on the sales ledger first (Settings → Sales)',
      );
    const forms = opts.formIds?.length
      ? rowsOf<Record<string, any>>(
          await this.db
            .execute(sql`select f.id as form_id, f.name, f.fields, ${ledger ? sql`m.mapping` : sql`null::jsonb as mapping`} from ops_forms f
            ${ledger ? sql`left join sale_form_mappings m on m.form_id = f.id and m.organization_id = f.organization_id` : sql``}
            where f.organization_id = ${organizationId} and f.deleted_at is null
              and f.id = any(array[${sql.join(
                opts.formIds.map((i) => sql`${i}::uuid`),
                sql`, `,
              )}])`),
        )
      : st.moduleOn
        ? await this.saleForms(organizationId)
        : [];
    for (const f of forms) {
      const fields = (f.fields ?? []) as OpsFieldDefinition[];
      const mapping = {
        ...guessMapping(fields),
        ...((f.mapping ?? {}) as SaleFormMapping),
      };
      // Inside withOrg: the `sales` check must see the org's rows under row-level security.
      const entries = await withOrg(this.db, organizationId, async (tx) =>
        rowsOf<Record<string, any>>(
          await tx.execute(sql`
          select s.id, s.payload, s.lead_id, s.created_at, s.submitted_by from ops_form_submissions s
          where s.organization_id = ${organizationId} and s.form_id = ${f.form_id} and s.deleted_at is null
            ${
              ledger
                ? sql`and not exists (select 1 from sales x where x.organization_id = s.organization_id
              and x.source = 'form_entry' and x.source_id = s.id::text)`
                : sql``
            }
          order by s.created_at limit ${limit}`),
        ),
      );
      const formSummary = {
        formId: f.form_id as string,
        name: f.name as string,
        entries: entries.length,
        bands: emptyBands(),
      };
      summary.forms.push(formSummary);
      for (const e of entries) {
        summary.formEntries += 1;
        const payload = (e.payload ?? {}) as Record<string, unknown>;
        const draft = draftFromFormEntry(payload, mapping, e.created_at);
        const phoneKey = mapping.phone || leadLinkFieldKey(fields);
        let match: MatchResult;
        if (e.lead_id) {
          summary.entryAlreadyLinked += 1;
          match = {
            ...decide(
              [
                {
                  leadId: e.lead_id,
                  name: null,
                  phone: null,
                  city: null,
                  stage: null,
                  stageKind: null,
                  assignedUserId: null,
                  confidence: 1,
                  reasons: [
                    {
                      code: 'phone',
                      text: 'The entry is already linked to this lead',
                      weight: 1,
                    },
                  ],
                },
              ],
              st,
            ),
            method: 'phone',
            tieBreak: null,
          };
        } else {
          const subject: MatchSubject = {
            customerName: draft.customerName ?? null,
            phoneLast10: last10Of(
              phoneKey ? payload[phoneKey] : draft.customerPhone,
            ),
            city: draft.city ?? null,
            salespersonId:
              (draft.salespersonName
                ? await this.memberByName(organizationId, draft.salespersonName)
                : null) ??
              e.submitted_by ??
              null,
            saleDate: draft.saleDate,
            productTerms: productTermsOf(draft.items ?? []),
          };
          match = await this.matcher.match(organizationId, subject, st, {
            allowAi: false,
          });
        }
        count(match);
        formSummary.bands[match.band] += 1;
        if (!opts.dryRun) {
          await this.writeProposal(
            organizationId,
            'form_entry',
            e.id,
            null,
            f.form_id,
            match,
          );
          summary.written += 1;
        }
      }
    }

    // 2. Sales already in the ledger and still unlinked.
    if (st.moduleOn && ledger) {
      const unlinked = await withOrg(this.db, organizationId, async (tx) =>
        rowsOf<{ id: string }>(
          await tx.execute(sql`select id from sales where organization_id = ${organizationId}
            and link_state = 'unlinked' and status <> 'cancelled' order by sale_date limit ${limit}`),
        ),
      );
      for (const s of unlinked) {
        summary.unlinkedSales += 1;
        if (opts.dryRun) {
          const sale = await this.sales.getRaw(organizationId, s.id);
          if (!sale) continue;
          count(
            await this.matcher.match(organizationId, subjectOfSale(sale), st, {
              allowAi: false,
            }),
          );
        } else {
          const out = await this.linking.processSale(
            organizationId,
            s.id,
            'backfill',
            { allowAi: false },
          );
          if (out?.match) count(out.match);
          summary.written += 1;
        }
      }
    }
    return summary;
  }

  private async writeProposal(
    org: string,
    subjectType: 'form_entry' | 'sale',
    subjectId: string,
    saleId: string | null,
    formId: string | null,
    m: MatchResult,
  ) {
    await withOrg(this.db, org, async (tx) =>
      tx.execute(sql`
        insert into sale_link_proposals (organization_id, subject_type, subject_id, sale_id, form_id, status,
          origin, method, band, confidence, best_lead_id, candidates)
        values (${org}, ${subjectType}, ${subjectId}, ${saleId}, ${formId}, 'open', 'backfill', ${m.method},
          ${m.band}, ${m.best ? m.best.confidence : null}, ${m.best?.leadId ?? null}, ${JSON.stringify(m.candidates)}::jsonb)
        on conflict (organization_id, subject_type, subject_id) do update set
          method = excluded.method, band = excluded.band, confidence = excluded.confidence,
          best_lead_id = excluded.best_lead_id, candidates = excluded.candidates, updated_at = now()
        where sale_link_proposals.status = 'open'`),
    );
  }

  private async memberByName(
    org: string,
    name: string,
  ): Promise<string | null> {
    const n = name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!n) return null;
    const rows = rowsOf<{ id: string }>(
      await this.db.execute(sql`
        select u.id from users u join organization_memberships m on m.user_id = u.id
        where m.organization_id = ${org} and u.deleted_at is null
          and (lower(regexp_replace(trim(u.name), '\\s+', ' ', 'g')) = ${n}
            or lower(split_part(trim(u.name), ' ', 1)) = ${n})
        limit 2`),
    );
    return rows.length === 1 ? rows[0].id : null;
  }

  /**
   * Owner / admin approve proposals in bulk: by ids, or every open backfill proposal of a band.
   * A sale is linked through S1 (every effect); an old entry is first imported as its sale.
   */
  async approve(
    v: SalesViewer,
    input: {
      ids?: string[];
      band?: SaleLinkBand;
      origin?: string;
      leadOverrides?: Record<string, string>;
    },
  ) {
    if (!ADMIN.includes(v.role))
      throw new ForbiddenException(
        'Only the owner or an admin can approve link proposals',
      );
    await this.sales.assertOn(v.organizationId);
    if (!input.ids?.length && !input.band)
      throw new BadRequestException(
        'Pick proposals, or a confidence band to approve',
      );
    const rows = await withOrg(this.db, v.organizationId, async (tx) =>
      rowsOf<Record<string, any>>(
        await tx.execute(sql`select id from sale_link_proposals where organization_id = ${v.organizationId}
          and status = 'open'
          ${
            input.ids?.length
              ? sql`and id = any(array[${sql.join(
                  input.ids.slice(0, 500).map((i) => sql`${i}::uuid`),
                  sql`, `,
                )}])`
              : sql``
          }
          ${input.band ? sql`and band = ${input.band}` : sql``}
          ${input.origin ? sql`and origin = ${input.origin}` : sql``}
          order by created_at limit 500`),
      ),
    );
    const out = { approved: 0, skipped: 0, failed: 0, errors: [] as string[] };
    for (const r of rows) {
      try {
        const p = await this.linking.proposalById(v.organizationId, r.id);
        const leadId = input.leadOverrides?.[p.id] ?? p.bestLeadId;
        if (!leadId) {
          out.skipped += 1;
          continue;
        }
        const ok = await this.approveOne(v, p, leadId);
        if (ok) out.approved += 1;
        else out.skipped += 1;
      } catch (err) {
        out.failed += 1;
        if (out.errors.length < 10)
          out.errors.push(String((err as Error)?.message || err).slice(0, 200));
      }
    }
    return out;
  }

  private async approveOne(
    v: SalesViewer,
    p: ProposalRow,
    leadId: string,
  ): Promise<boolean> {
    await this.sales.visibleLead(v, leadId);
    if (p.subjectType === 'sale') {
      return !!(await this.linking.linkSale(
        v.organizationId,
        p.subjectId,
        leadId,
        v.userId,
        'bulk',
        v,
      ));
    }
    // An old form entry: import it as its sale (S1 writer, idempotent), then link.
    const sale = await this.writers.syncFormEntry(
      v.organizationId,
      p.subjectId,
    );
    if (!sale)
      throw new BadRequestException(
        'Mark this form as a sale form first (Settings → Sales)',
      );
    await withOrg(this.db, v.organizationId, async (tx) =>
      tx.execute(sql`update sale_link_proposals set status = 'linked', sale_id = ${sale.id}, decided_lead_id = ${leadId},
        decided_by = ${v.userId}, decided_at = now(), decision = 'bulk', updated_at = now()
        where organization_id = ${v.organizationId} and id = ${p.id}`),
    );
    if (sale.leadId) return true; // the entry's own link (or its phone) already gave it the lead
    const linked = await this.linking.linkSale(
      v.organizationId,
      sale.id,
      leadId,
      v.userId,
      'bulk',
      v,
    );
    return (
      !!linked || !!(await this.sales.getRaw(v.organizationId, sale.id))?.leadId
    );
  }
}

/**
 * The dry run may read forms the owner has not mapped yet: take the questions whose labels say what
 * they are (customer / client name, phone, city, block / lot, quality, sold by, date).
 */
export function guessMapping(fields: OpsFieldDefinition[]): SaleFormMapping {
  const find = (re: RegExp, types?: string[]) =>
    (fields || []).find(
      (f) =>
        f?.key &&
        re.test(`${f.label} ${f.key}`) &&
        (!types || types.includes(f.type)),
    )?.key ?? null;
  return {
    customerName: find(
      /(customer|client|party).*(name|naam)|name of (new )?client|naam/i,
      ['text'],
    ),
    phone: find(/phone|mobile|contact|number/i, ['phone']),
    city: find(/city|shahar/i, ['text', 'select']),
    lotRef: find(/block|lot/i, ['text', 'lookup']),
    product: find(/quality|material|product/i, ['text', 'lookup', 'select']),
    salesperson: find(/sold|salesperson|seller|kisne/i, ['text', 'select']),
    date: find(/dispatch.*(kab|date)|date/i, ['date']),
  };
}
