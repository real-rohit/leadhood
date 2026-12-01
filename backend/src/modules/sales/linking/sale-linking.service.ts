import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import type {
  SaleLinkOrigin,
  SaleLinkStatus,
} from '../../../core/database/schema/sale_linking.js';
import type { SaleRow } from '../../../core/database/schema/sales.js';
import {
  canAccessAssignedUser,
  resolveTeamDataScope,
} from '../../../core/auth/rbac/scope.util.js';
import { LeadsService } from '../../leads/leads.service.js';
import {
  SALE_RECORDED_EVENT,
  type SaleRecordedEvent,
  type SalesViewer,
} from '../contracts.js';
import { isUuid, rowsOf, withOrg } from '../sales-db.util.js';
import { SalesService, saleJson } from '../sales.service.js';
import {
  last10Of,
  productTermsOf,
  type MatchSubject,
  type SaleLinkCandidate,
} from './linking.contracts.js';
import { SaleLinkingSettingsService } from './linking-settings.service.js';
import {
  SaleMatcherService,
  type MatchResult,
} from './sale-matcher.service.js';

const ADMIN = ['owner', 'admin', 'super_admin'];

export interface ProposalRow {
  id: string;
  subjectType: 'sale' | 'form_entry';
  subjectId: string;
  saleId: string | null;
  formId: string | null;
  status: SaleLinkStatus;
  origin: SaleLinkOrigin;
  method: string;
  band: string;
  confidence: number | null;
  bestLeadId: string | null;
  candidates: SaleLinkCandidate[];
  tieBreak: Record<string, unknown> | null;
  groupAsk: Record<string, unknown> | null;
  decidedLeadId: string | null;
  decision: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapProposal(r: Record<string, any>): ProposalRow {
  return {
    id: r.id,
    subjectType: r.subject_type,
    subjectId: r.subject_id,
    saleId: r.sale_id ?? null,
    formId: r.form_id ?? null,
    status: r.status,
    origin: r.origin,
    method: r.method,
    band: r.band,
    confidence:
      r.confidence === null || r.confidence === undefined
        ? null
        : Number(r.confidence),
    bestLeadId: r.best_lead_id ?? null,
    candidates: (r.candidates ?? []) as SaleLinkCandidate[],
    tieBreak: r.tie_break ?? null,
    groupAsk: r.group_ask ?? null,
    decidedLeadId: r.decided_lead_id ?? null,
    decision: r.decision ?? null,
    decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

export interface ProcessOutcome {
  proposal: ProposalRow;
  linked: boolean;
  leadId: string | null;
  match: MatchResult | null;
}

/** What a sale says about its customer, for the matcher. */
export function subjectOfSale(s: SaleRow): MatchSubject {
  return {
    customerName: s.customerName,
    phoneLast10: last10Of(s.customerPhone),
    city: s.city,
    salespersonId: s.salespersonId,
    saleDate: s.saleDate,
    productTerms: productTermsOf(s.items ?? []),
  };
}

/**
 * Link every sale (package S2). Runs the matcher on each new unlinked sale (live), keeps the
 * candidates as a proposal, links by itself at high confidence (S1's `linkToLead` runs every effect),
 * and lets people link, create the customer, or mark "not a customer sale". Only while the sales
 * ledger module is on. Every query on the new tables runs in `withOrg`.
 */
@Injectable()
export class SaleLinkingService {
  private readonly logger = new Logger(SaleLinkingService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly sales: SalesService,
    private readonly settings: SaleLinkingSettingsService,
    private readonly matcher: SaleMatcherService,
    private readonly leads: LeadsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async assertOn(organizationId: string) {
    await this.sales.assertOn(organizationId);
  }

  // ───────────────────────────── Live: every new sale ─────────────────────────────

  @OnEvent(SALE_RECORDED_EVENT, { async: true })
  async onRecorded(e: SaleRecordedEvent) {
    if (
      !e?.organizationId ||
      e.leadId ||
      e.change === 'cancelled' ||
      e.change === 'linked'
    )
      return;
    try {
      await this.processSale(e.organizationId, e.saleId, 'live');
    } catch (err) {
      this.logger.warn(
        `sale link for ${e.saleId} failed: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /**
   * Match one unlinked sale and keep the result. Links by itself at high confidence unless this is a
   * backfill (proposals only) or `noAutoLink`. A proposal a person already decided is left alone.
   */
  async processSale(
    organizationId: string,
    saleId: string,
    origin: SaleLinkOrigin,
    opts: {
      noAutoLink?: boolean;
      allowAi?: boolean;
      excludeLeadIds?: string[];
    } = {},
  ): Promise<ProcessOutcome | null> {
    if (!(await this.settings.moduleOn(organizationId))) return null;
    const sale = await this.sales.getRaw(organizationId, saleId);
    if (!sale) return null;
    const existing = await this.proposalFor(organizationId, 'sale', saleId);
    if (sale.leadId || sale.status === 'cancelled') {
      return existing
        ? {
            proposal: existing,
            linked: !!sale.leadId,
            leadId: sale.leadId,
            match: null,
          }
        : null;
    }
    if (existing && existing.status !== 'open') {
      return { proposal: existing, linked: false, leadId: null, match: null };
    }
    const st = await this.settings.get(organizationId);
    const match = await this.matcher.match(
      organizationId,
      subjectOfSale(sale),
      st,
      {
        allowAi: opts.allowAi ?? origin !== 'backfill',
        excludeLeadIds: opts.excludeLeadIds,
      },
    );
    const proposal = await this.upsertProposal(organizationId, {
      subjectType: 'sale',
      subjectId: saleId,
      saleId,
      formId: (sale.metadata?.formId as string) ?? null,
      origin: existing?.origin === 'group' ? 'group' : origin,
      match,
    });
    if (
      match.autoLink &&
      match.best &&
      origin !== 'backfill' &&
      !opts.noAutoLink
    ) {
      const linked = await this.linkSale(
        organizationId,
        saleId,
        match.best.leadId,
        null,
        'auto',
      );
      if (linked)
        return {
          proposal: linked,
          linked: true,
          leadId: match.best.leadId,
          match,
        };
    }
    return { proposal, linked: false, leadId: null, match };
  }

  private async upsertProposal(
    org: string,
    p: {
      subjectType: 'sale' | 'form_entry';
      subjectId: string;
      saleId: string | null;
      formId: string | null;
      origin: SaleLinkOrigin;
      match: MatchResult;
    },
  ): Promise<ProposalRow> {
    const m = p.match;
    return withOrg(this.db, org, async (tx) => {
      const [r] = rowsOf(
        await tx.execute(sql`
          insert into sale_link_proposals (organization_id, subject_type, subject_id, sale_id, form_id, status,
            origin, method, band, confidence, best_lead_id, candidates, tie_break)
          values (${org}, ${p.subjectType}, ${p.subjectId}, ${p.saleId}, ${p.formId}, 'open', ${p.origin},
            ${m.method}, ${m.band}, ${m.best ? m.best.confidence : null}, ${m.best?.leadId ?? null},
            ${JSON.stringify(m.candidates)}::jsonb, ${m.tieBreak ? JSON.stringify(m.tieBreak) : null}::jsonb)
          on conflict (organization_id, subject_type, subject_id) do update set
            sale_id = coalesce(excluded.sale_id, sale_link_proposals.sale_id),
            form_id = coalesce(excluded.form_id, sale_link_proposals.form_id),
            method = excluded.method, band = excluded.band, confidence = excluded.confidence,
            best_lead_id = excluded.best_lead_id, candidates = excluded.candidates,
            tie_break = coalesce(excluded.tie_break, sale_link_proposals.tie_break),
            updated_at = now()
          where sale_link_proposals.status = 'open'
          returning *`),
      );
      if (r) return mapProposal(r);
      const [again] = rowsOf(
        await tx.execute(sql`select * from sale_link_proposals where organization_id = ${org}
          and subject_type = ${p.subjectType} and subject_id = ${p.subjectId}`),
      );
      return mapProposal(again);
    });
  }

  async proposalFor(
    org: string,
    subjectType: 'sale' | 'form_entry',
    subjectId: string,
  ): Promise<ProposalRow | null> {
    if (!isUuid(subjectId)) return null;
    return withOrg(this.db, org, async (tx) => {
      const [r] = rowsOf(
        await tx.execute(sql`select * from sale_link_proposals where organization_id = ${org}
          and subject_type = ${subjectType} and subject_id = ${subjectId}`),
      );
      return r ? mapProposal(r) : null;
    });
  }

  async proposalById(org: string, id: string): Promise<ProposalRow> {
    if (!isUuid(id)) throw new NotFoundException('Proposal not found');
    const p = await withOrg(this.db, org, async (tx) => {
      const [r] = rowsOf(
        await tx.execute(
          sql`select * from sale_link_proposals where organization_id = ${org} and id = ${id}`,
        ),
      );
      return r ? mapProposal(r) : null;
    });
    if (!p) throw new NotFoundException('Proposal not found');
    return p;
  }

  /** Remember that the bot asked in the group (once per sale). */
  async setGroupAsk(org: string, saleId: string, ask: Record<string, unknown>) {
    await withOrg(this.db, org, async (tx) =>
      tx.execute(sql`update sale_link_proposals set group_ask = ${JSON.stringify(ask)}::jsonb, origin = 'group',
        updated_at = now() where organization_id = ${org} and subject_type = 'sale' and subject_id = ${saleId}`),
    );
  }

  // ───────────────────────────── Linking ─────────────────────────────

  /**
   * Link a sale to a lead through S1 (Won or proposal, repeat deal, customer, ledger, Meta) and close
   * its proposal. The proposal is claimed first, so two callers (event + group bot) never link twice.
   * Returns the closed proposal, or null when someone else got there first.
   */
  async linkSale(
    org: string,
    saleId: string,
    leadId: string,
    actorId: string | null,
    decision: 'auto' | 'person' | 'group' | 'bulk' | 'created_lead',
    viewer?: SalesViewer,
  ): Promise<ProposalRow | null> {
    const sale = await this.sales.getRaw(org, saleId);
    if (!sale) throw new NotFoundException('Sale not found');
    if (sale.leadId) {
      if (sale.leadId === leadId)
        return this.closeProposal(org, saleId, leadId, actorId, decision);
      throw new BadRequestException(
        'This sale is already linked to another lead',
      );
    }
    // Claim: open (or missing) → linked, in one statement.
    const claimed = await withOrg(this.db, org, async (tx) => {
      const out = rowsOf(
        await tx.execute(sql`
          insert into sale_link_proposals (organization_id, subject_type, subject_id, sale_id, form_id, status,
            decided_lead_id, decided_by, decided_at, decision)
          values (${org}, 'sale', ${saleId}, ${saleId}, ${(sale.metadata?.formId as string) ?? null}, 'linked',
            ${leadId}, ${actorId}, now(), ${decision})
          on conflict (organization_id, subject_type, subject_id) do update set
            status = 'linked', decided_lead_id = ${leadId}, decided_by = ${actorId}, decided_at = now(),
            decision = ${decision}, updated_at = now()
          where sale_link_proposals.status in ('open', 'dismissed')
          returning *`),
      );
      return out[0] ? mapProposal(out[0]) : null;
    });
    if (!claimed) return null;
    try {
      await this.sales.linkToLead(org, saleId, leadId, actorId, viewer);
    } catch (err) {
      await withOrg(this.db, org, async (tx) =>
        tx.execute(sql`update sale_link_proposals set status = 'open', decided_lead_id = null, decided_by = null,
          decided_at = null, decision = null, updated_at = now()
          where organization_id = ${org} and id = ${claimed.id}`),
      );
      throw err;
    }
    await this.linkSourceEntry(org, sale, leadId, actorId, decision, claimed);
    return claimed;
  }

  private async closeProposal(
    org: string,
    saleId: string,
    leadId: string,
    actorId: string | null,
    decision: string,
  ) {
    return withOrg(this.db, org, async (tx) => {
      const [r] = rowsOf(
        await tx.execute(sql`update sale_link_proposals set status = 'linked', decided_lead_id = ${leadId},
          decided_by = coalesce(decided_by, ${actorId}), decided_at = coalesce(decided_at, now()),
          decision = coalesce(decision, ${decision}), updated_at = now()
          where organization_id = ${org} and subject_type = 'sale' and subject_id = ${saleId} returning *`),
      );
      return r ? mapProposal(r) : null;
    });
  }

  /**
   * A sale from a form entry: the entry gets the same lead (it shows on the lead's timeline) when it
   * had none, and the lead's timeline says why the sale was linked.
   */
  private async linkSourceEntry(
    org: string,
    sale: SaleRow,
    leadId: string,
    actorId: string | null,
    decision: string,
    proposal: ProposalRow,
  ) {
    try {
      const why =
        proposal.candidates
          .find((c) => c.leadId === leadId)
          ?.reasons.map((r) => r.text) ?? [];
      if (sale.source === 'form_entry' && isUuid(sale.sourceId)) {
        await this.db
          .execute(sql`update ops_form_submissions set lead_id = ${leadId}, lead_linked_at = now()
          where id = ${sale.sourceId} and organization_id = ${org} and lead_id is null`);
      }
      await this.db.execute(sql`
        insert into lead_activities (organization_id, lead_id, type, description, performed_by_id, metadata)
        values (${org}, ${leadId}, 'sale_linked',
          ${decision === 'auto' ? 'Sale linked automatically' : 'Sale linked'},
          ${actorId}, ${JSON.stringify({ saleId: sale.id, decision, reasons: why.slice(0, 6) })}::jsonb)`);
    } catch (err) {
      this.logger.warn(
        `sale ${sale.id}: entry / timeline link failed: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  private async team(v: SalesViewer) {
    return resolveTeamDataScope(this.db, v.organizationId, {
      userId: v.userId,
      role: v.role,
    });
  }

  /** A sale this member may see (S1's rule), unlinked. */
  private async visibleUnlinkedSale(
    v: SalesViewer,
    saleId: string,
  ): Promise<SaleRow> {
    await this.assertOn(v.organizationId);
    await this.sales.detail(v, saleId); // throws when not visible
    const sale = await this.sales.getRaw(v.organizationId, saleId);
    if (!sale) throw new NotFoundException('Sale not found');
    return sale;
  }

  /** A person links a sale to a lead (one tap on the Unlinked list). */
  async linkByPerson(v: SalesViewer, saleId: string, leadId: string) {
    await this.visibleUnlinkedSale(v, saleId);
    await this.sales.visibleLead(v, leadId);
    const p = await this.linkSale(
      v.organizationId,
      saleId,
      leadId,
      v.userId,
      'person',
      v,
    );
    if (!p)
      throw new BadRequestException(
        'This sale was just linked by someone else',
      );
    return {
      sale: saleJson((await this.sales.getRaw(v.organizationId, saleId))!),
      proposal: p,
    };
  }

  /** None of the candidates fits: create the customer as a new lead and link the sale to it. */
  async createLeadAndLink(
    v: SalesViewer,
    saleId: string,
    input: { name?: string; phone?: string; city?: string },
  ) {
    const sale = await this.visibleUnlinkedSale(v, saleId);
    if (sale.leadId)
      throw new BadRequestException('This sale is already linked');
    const name = (input.name ?? sale.customerName ?? '').trim();
    if (!name) throw new BadRequestException('Give the customer a name');
    const phone = (input.phone ?? sale.customerPhone ?? '').trim() || undefined;
    const city = (input.city ?? sale.city ?? '').trim() || undefined;
    const lead = await this.leads.create(v.organizationId, v.userId, {
      name: name.slice(0, 255),
      ...(phone ? { phone } : {}),
      ...(city ? { customerData: { city } } : {}),
      ...(sale.salespersonId ? { assignedUserId: sale.salespersonId } : {}),
    });
    if (!lead?.id)
      throw new BadRequestException('The lead could not be created');
    const p = await this.linkSale(
      v.organizationId,
      saleId,
      lead.id,
      v.userId,
      'created_lead',
      v,
    );
    return {
      leadId: lead.id,
      sale: saleJson((await this.sales.getRaw(v.organizationId, saleId))!),
      proposal: p,
    };
  }

  /** "Not a customer sale" (stock transfer, sample, test entry): the sale is cancelled and leaves the list. */
  async markNotSale(v: SalesViewer, saleId: string, reason?: string) {
    const sale = await this.visibleUnlinkedSale(v, saleId);
    if (sale.leadId)
      throw new BadRequestException('This sale is already linked to a lead');
    const note = (reason?.trim() || 'Not a customer sale').slice(0, 500);
    await this.sales.cancelSale(v, saleId, note);
    await this.sales.patchInternal(v.organizationId, saleId, {
      metadata: { notCustomerSale: true },
    });
    await withOrg(this.db, v.organizationId, async (tx) =>
      tx.execute(sql`
        insert into sale_link_proposals (organization_id, subject_type, subject_id, sale_id, status, decided_by,
          decided_at, decision)
        values (${v.organizationId}, 'sale', ${saleId}, ${saleId}, 'not_sale', ${v.userId}, now(), 'not_sale')
        on conflict (organization_id, subject_type, subject_id) do update set status = 'not_sale',
          decided_by = ${v.userId}, decided_at = now(), decision = 'not_sale', updated_at = now()`),
    );
    return { ok: true };
  }

  /** Match one sale again now (the page's "Find the customer"), optionally with the AI tie-break. */
  async rematch(v: SalesViewer, saleId: string, useAi = false) {
    await this.visibleUnlinkedSale(v, saleId);
    const out = await this.processSale(v.organizationId, saleId, 'live', {
      noAutoLink: true,
      allowAi: useAi,
    });
    if (!out) throw new NotFoundException('Sale not found');
    return this.proposalView(v, out.proposal);
  }

  /** A proposal as a member sees it: candidates limited to leads they may see. */
  async proposalView(v: SalesViewer, p: ProposalRow) {
    const team = await this.team(v);
    const candidates = team.unrestricted
      ? p.candidates
      : p.candidates.filter((c) =>
          canAccessAssignedUser(team, c.assignedUserId),
        );
    return { ...p, candidates, bestLeadId: candidates[0]?.leadId ?? null };
  }

  // ───────────────────────────── Unlinked list ─────────────────────────────

  /** Unlinked sales this member may see, each with its candidates (S1 visibility rule). */
  async listUnlinked(
    v: SalesViewer,
    f: { q?: string; band?: string; limit?: number; offset?: number } = {},
  ) {
    await this.assertOn(v.organizationId);
    const page = await this.sales.list(v, {
      link: 'unlinked',
      q: f.q,
      limit: f.limit ?? 50,
      offset: f.offset ?? 0,
    });
    const ids = page.items.map((s) => s.id);
    const proposals = new Map<string, ProposalRow>();
    if (ids.length) {
      await withOrg(this.db, v.organizationId, async (tx) => {
        const rows = rowsOf(
          await tx.execute(sql`select * from sale_link_proposals where organization_id = ${v.organizationId}
            and subject_type = 'sale' and subject_id = any(array[${sql.join(
              ids.map((i) => sql`${i}::uuid`),
              sql`, `,
            )}])`),
        );
        for (const r of rows)
          proposals.set(r.subject_id as string, mapProposal(r));
      });
    }
    const items = [];
    for (const s of page.items) {
      const p = proposals.get(s.id);
      const view = p ? await this.proposalView(v, p) : null;
      if (f.band && (view?.band ?? 'none') !== f.band) continue;
      items.push({ ...s, proposal: view });
    }
    return { items, total: page.total, limit: page.limit, offset: page.offset };
  }

  /** Count badge: unlinked sales this member may see. */
  async count(v: SalesViewer) {
    if (!(await this.settings.moduleOn(v.organizationId)))
      return { moduleOn: false, unlinked: 0, proposals: 0 };
    const page = await this.sales.list(v, { link: 'unlinked', limit: 1 });
    let proposals = 0;
    if (ADMIN.includes(v.role)) {
      proposals = await withOrg(this.db, v.organizationId, async (tx) => {
        const [r] = rowsOf<{ n: number }>(
          await tx.execute(sql`select count(*)::int as n from sale_link_proposals where organization_id = ${v.organizationId}
            and status = 'open' and origin = 'backfill'`),
        );
        return Number(r?.n ?? 0);
      });
    }
    return { moduleOn: true, unlinked: page.total, proposals };
  }

  // ───────────────────────────── Proposals (backfill, owner / admin) ─────────────────────────────

  private assertAdmin(v: SalesViewer) {
    if (!ADMIN.includes(v.role))
      throw new ForbiddenException(
        'Only the owner or an admin can approve link proposals',
      );
  }

  async listProposals(
    v: SalesViewer,
    f: {
      origin?: string;
      band?: string;
      status?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) {
    await this.assertOn(v.organizationId);
    this.assertAdmin(v);
    const limit = Math.min(200, Math.max(1, Math.round(f.limit ?? 50)));
    const offset = Math.max(0, Math.round(f.offset ?? 0));
    const status = f.status || 'open';
    return withOrg(this.db, v.organizationId, async (tx) => {
      const where = sql`where p.organization_id = ${v.organizationId} and p.status = ${status}
        ${f.origin ? sql`and p.origin = ${f.origin}` : sql``} ${f.band ? sql`and p.band = ${f.band}` : sql``}`;
      const rows = rowsOf<Record<string, any>>(
        await tx.execute(sql`
          select p.*, f.name as form_name, sub.payload as entry_payload, sub.created_at as entry_at,
            s.customer_name, s.customer_phone, s.city as sale_city, s.sale_date, s.items as sale_items
          from sale_link_proposals p
          left join ops_forms f on f.id = p.form_id and f.organization_id = p.organization_id
          left join ops_form_submissions sub on p.subject_type = 'form_entry' and sub.id = p.subject_id
          left join sales s on s.id = p.sale_id and s.organization_id = p.organization_id
          ${where}
          order by p.confidence desc nulls last, p.created_at desc
          limit ${limit} offset ${offset}`),
      );
      const bands = rowsOf<Record<string, any>>(
        await tx.execute(
          sql`select p.band, count(*)::int as n from sale_link_proposals p ${where} group by p.band`,
        ),
      );
      return {
        items: rows.map((r) => ({
          ...mapProposal(r),
          formName: r.form_name ?? null,
          customerName: r.customer_name ?? null,
          saleDate: r.sale_date
            ? String(
                r.sale_date instanceof Date
                  ? r.sale_date.toISOString()
                  : r.sale_date,
              ).slice(0, 10)
            : r.entry_at
              ? new Date(r.entry_at).toISOString().slice(0, 10)
              : null,
          entry: r.entry_payload ?? null,
        })),
        bands: Object.fromEntries(bands.map((b) => [b.band, b.n])),
        limit,
        offset,
      };
    });
  }

  /** Owner / admin: decline a proposal (the sale stays unlinked, the entry is not imported). */
  async rejectProposal(v: SalesViewer, id: string) {
    await this.assertOn(v.organizationId);
    this.assertAdmin(v);
    await this.proposalById(v.organizationId, id);
    await withOrg(this.db, v.organizationId, async (tx) =>
      tx.execute(sql`update sale_link_proposals set status = 'dismissed', decided_by = ${v.userId}, decided_at = now(),
        decision = 'dismissed', updated_at = now() where organization_id = ${v.organizationId} and id = ${id} and status = 'open'`),
    );
    return { ok: true };
  }
}
