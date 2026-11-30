import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'crypto';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  documentNumberSeries,
  proformaInvoices,
  proformaPayments,
} from '../../core/database/schema/documents.js';
import { leadEnquiries, leadNotes, leadProducts, leads } from '../../core/database/schema/leads.js';
import { productCategories, products } from '../../core/database/schema/products.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { opsFormSubmissions, opsForms } from '../../core/database/schema/operations.js';
import { processTemplates } from '../../core/database/schema/task_engine.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import {
  assignedUserCondition,
  canAccessAssignedUser,
  assignedUserSqlAnd,
  canSeeOrgWide,
  resolveTeamDataScope,
  type RequestScope,
} from '../../core/auth/rbac/scope.util.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { StageProgressionService } from '../leads/stage-progression.service.js';
import { normalizePhoneNumber } from '../leads/utils/phone.util.js';
import { notifications as notificationsTable } from '../../core/database/schema/notifications.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { OnEvent } from '@nestjs/event-emitter';
import { OPS_SUBMISSION_CREATED_EVENT, type OpsSubmissionEvent } from '../operations/forms/forms.service.js';
import { documentTemplates } from '../../core/database/schema/documents.js';
import { InboxService } from '../inbox/inbox.service.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import { DocumentSettingsService } from './document-settings.service.js';
import type {
  DocumentKind,
  DocumentTemplateConfig,
  PackingRow,
  PackingTotals,
  ProformaData,
  ProformaItem,
  ProformaSnapshot,
  ProformaStatus,
  ProformaTotals,
} from './document.types.js';
import {
  addDaysIso,
  approvalReasons,
  computePackingTotals,
  computeProformaTotals,
  packingUnitsFor,
  convertPackingRows,
  unitsForLength,
  lengthUnitOf,
  formatDocumentNumber,
  formatMoney,
  numberPeriod,
  round2,
  todayIst,
  validateGstin,
} from './proforma-calc.util.js';
import { renderPackingCsv, renderPackingHtml, renderProformaHtml } from './proforma-render.util.js';
import { buildChainPayload, type ChainValues } from './proforma-chain.util.js';
import { htmlToPdf } from './html-to-pdf.util.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { META_CAPI_SIGNAL_EVENT, type MetaCapiSignalEvent, type MetaCapiSignalReason } from '../../shared/events/meta-capi.event.js';
import { ASSISTANT_QUOTE_SENT_EVENT, type AssistantQuoteSentEvent } from '../assistant/assistant-events.js';
import { LEGACY_FIRM_ID, normalizeTemplateConfig, presetConfig } from './document-presets.util.js';
import { DomainEventsService } from '../ai-employees/events/domain-events.service.js';
import { textOf } from '../../shared/utils/text-of.util.js';

type ProformaRow = typeof proformaInvoices.$inferSelect;

/** Editable until it is sent; after that a change is a new version. */
const EDITABLE: ProformaStatus[] = ['draft', 'pending_approval', 'approved'];
const SENDABLE: ProformaStatus[] = ['approved', 'sent', 'viewed'];
const OPEN_TO_BUYER: ProformaStatus[] = ['sent', 'viewed'];

export interface ProformaListFilters {
  leadId?: string;
  status?: string;
  kind?: DocumentKind;
  q?: string;
  /** Only documents linked to no lead (packing lists made without a customer). */
  unlinked?: boolean;
  limit?: number;
  offset?: number;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const clip = (v: unknown, max = 500) => textOf(v).trim().slice(0, max);

@Injectable()
export class ProformaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProformaService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly settings: DocumentSettingsService,
    private readonly notifications: NotificationsService,
    @Inject(forwardRef(() => InboxService))
    private readonly inbox: InboxService,
    private readonly opsForms: OpsFormsService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService: LeadsService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() @Inject(forwardRef(() => StageProgressionService))
    private readonly stageProgression?: StageProgressionService,
    /** AI Employees v2 outbox; a no-op unless aiEmployeesV2 is on. */
    @Optional() private readonly domainEvents?: DomainEventsService,
  ) {}

  private reminderTimer?: NodeJS.Timeout;

  /** Hourly: tell agents a PI they sent runs out soon (template's reminderDaysBefore). */
  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    const tick = () => void this.remindExpiring().catch((e: Error) => this.logger.warn(`PI reminders failed: ${e.message}`));
    setTimeout(tick, 90_000).unref?.();
    this.reminderTimer = setInterval(tick, 60 * 60 * 1000);
    this.reminderTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.reminderTimer) clearInterval(this.reminderTimer);
  }

  // ---------- access ----------

  private async leadFor(organizationId: string, leadId: string, scope?: RequestScope) {
    const [lead] = await this.db.db
      .select()
      .from(leads)
      .where(and(eq(leads.organizationId, organizationId), eq(leads.id, leadId), isNull(leads.deletedAt)));
    if (!lead) throw new NotFoundException('Lead not found');
    if (scope) {
      const team = await resolveTeamDataScope(this.db.db, organizationId, scope);
      if (!canAccessAssignedUser(team, lead.assignedUserId)) throw new NotFoundException('Lead not found');
    }
    return lead;
  }

  private async load(organizationId: string, id: string, scope?: RequestScope): Promise<ProformaRow> {
    const [row] = await this.db.db
      .select()
      .from(proformaInvoices)
      .where(
        and(
          eq(proformaInvoices.organizationId, organizationId),
          eq(proformaInvoices.id, id),
          isNull(proformaInvoices.deletedAt),
        ),
      );
    if (!row) throw new NotFoundException('Proforma invoice not found');
    // Packing lists are shop-floor papers (often from a WhatsApp group photo anyone may send):
    // every member who works with them sees all of them, whoever's lead they are linked to.
    if (scope && !canSeeOrgWide(scope.role) && row.kind !== 'packing_list') {
      // A member picked as approver on the template may open a PI waiting for approval.
      if (row.status === 'pending_approval' && (await this.isListedApprover(organizationId, row, scope))) return row;
      if (row.leadId) await this.leadFor(organizationId, row.leadId, scope);
      else if (row.createdBy !== scope.userId) throw new NotFoundException('Proforma invoice not found');
    }
    return row;
  }

  private async approvalRules(organizationId: string, row: Pick<ProformaRow, 'templateId' | 'kind' | 'snapshot'>) {
    if (row.snapshot?.template?.approval) return row.snapshot.template.approval;
    if (!row.templateId) return undefined;
    const t = await this.settings.getTemplate(organizationId, row.templateId).catch(() => null);
    return t?.config.approval;
  }

  private async isListedApprover(organizationId: string, row: ProformaRow, scope: RequestScope) {
    const rules = await this.approvalRules(organizationId, row);
    return !!rules?.approverUserIds?.includes(scope.userId);
  }

  /**
   * Who may approve this PI: owner / admin always; managers unless the template turns it off;
   * plus the members listed on the template.
   */
  private async canApprove(organizationId: string, row: ProformaRow, scope?: RequestScope) {
    if (this.isAdmin(scope)) return true;
    const rules = await this.approvalRules(organizationId, row);
    if (scope!.role === 'manager' && rules?.managersCanApprove !== false) return true;
    return !!rules?.approverUserIds?.includes(scope!.userId);
  }

  private isAdmin(scope?: RequestScope) {
    return !scope || canSeeOrgWide(scope.role);
  }


  // ---------- list / get ----------

  async list(organizationId: string, scope: RequestScope | undefined, f: ProformaListFilters = {}) {
    const team = await resolveTeamDataScope(this.db.db, organizationId, scope);
    const limit = Math.min(Math.max(Number(f.limit) || 50, 1), 200);
    const offset = Math.max(Number(f.offset) || 0, 0);
    const scoped = team.unrestricted
      ? undefined
      : sql`(${proformaInvoices.leadId} IN (SELECT ${leads.id} FROM ${leads} WHERE ${leads.organizationId} = ${organizationId} AND ${assignedUserCondition(
          leads.assignedUserId,
          team,
        )}) OR ${proformaInvoices.createdBy} = ${scope!.userId} OR ${proformaInvoices.kind} = 'packing_list')`;
    const q = clip(f.q, 100);
    const rows = await this.db.db
      .select({
        id: proformaInvoices.id,
        leadId: proformaInvoices.leadId,
        leadName: leads.name,
        templateId: proformaInvoices.templateId,
        kind: proformaInvoices.kind,
        number: proformaInvoices.number,
        status: proformaInvoices.status,
        version: proformaInvoices.version,
        currency: proformaInvoices.currency,
        issueDate: proformaInvoices.issueDate,
        validUntil: proformaInvoices.validUntil,
        grandTotal: proformaInvoices.grandTotal,
        receivedTotal: proformaInvoices.receivedTotal,
        buyerName: sql<string>`${proformaInvoices.data}->'buyer'->>'name'`,
        buyerPhone: sql<string | null>`coalesce(${leads.phone}, ${proformaInvoices.data}->'buyer'->>'phone')`,
        pieces: sql<number | null>`(${proformaInvoices.totals}->>'pieces')::numeric`,
        netArea: sql<number | null>`(${proformaInvoices.totals}->>'net')::numeric`,
        areaUnit: sql<string | null>`coalesce(${proformaInvoices.data}->'packingUnits'->>'areaUnit', ${proformaInvoices.snapshot}->'template'->'packing'->>'areaUnit')`,
        packingHeader: sql<Record<string, string> | null>`${proformaInvoices.data}->'packingHeader'`,
        hasPdf: sql<boolean>`${proformaInvoices.pdfKey} IS NOT NULL`,
        firmName: sql<string | null>`${proformaInvoices.snapshot}->'seller'->>'companyName'`,
        firmId: sql<string | null>`${proformaInvoices.data}->>'firmId'`,
        sourceProformaId: proformaInvoices.sourceProformaId,
        createdBy: proformaInvoices.createdBy,
        createdAt: proformaInvoices.createdAt,
        sentAt: proformaInvoices.sentAt,
        acceptedAt: proformaInvoices.acceptedAt,
      })
      .from(proformaInvoices)
      .leftJoin(leads, eq(leads.id, proformaInvoices.leadId))
      .where(
        and(
          eq(proformaInvoices.organizationId, organizationId),
          isNull(proformaInvoices.deletedAt),
          f.leadId ? eq(proformaInvoices.leadId, f.leadId) : undefined,
          f.unlinked ? isNull(proformaInvoices.leadId) : undefined,
          f.status ? eq(proformaInvoices.status, f.status as ProformaStatus) : ne(proformaInvoices.status, 'revised'),
          f.kind ? eq(proformaInvoices.kind, f.kind) : undefined,
          q
            ? sql`(${proformaInvoices.number} ILIKE ${'%' + q + '%'} OR ${proformaInvoices.data}->'buyer'->>'name' ILIKE ${'%' + q + '%'} OR ${leads.name} ILIKE ${'%' + q + '%'} OR ${proformaInvoices.data}->'buyer'->>'phone' ILIKE ${'%' + q + '%'} OR ${leads.phone} ILIKE ${'%' + q + '%'} OR ${proformaInvoices.data}->>'packingHeader' ILIKE ${'%' + q + '%'})`
            : undefined,
          scoped,
        ),
      )
      .orderBy(desc(proformaInvoices.createdAt))
      .limit(limit)
      .offset(offset);
    const today = todayIst();
    return rows.map((r) => ({
      ...r,
      status: this.effectiveStatus(r.status, r.validUntil, today),
      balance: round2(num(r.grandTotal) - num(r.receivedTotal)),
    }));
  }

  private effectiveStatus(status: ProformaStatus, validUntil: string | null, today = todayIst()): ProformaStatus {
    return OPEN_TO_BUYER.includes(status) && validUntil && validUntil < today ? 'expired' : status;
  }

  async get(organizationId: string, id: string, scope?: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    const payments = await this.db.db
      .select()
      .from(proformaPayments)
      .where(and(eq(proformaPayments.proformaId, id), isNull(proformaPayments.deletedAt)))
      .orderBy(desc(proformaPayments.receivedOn));
    const versions = await this.versionChain(organizationId, row);
    return {
      ...row,
      status: this.effectiveStatus(row.status, row.validUntil),
      balance: round2(num(row.grandTotal) - num(row.receivedTotal)),
      advanceDue: this.advanceAmount(row),
      payments,
      versions,
      publicUrl: row.publicToken && SENDABLE.concat('accepted').includes(row.status) ? this.publicUrl(row.publicToken) : null,
      hasPdf: !!row.pdfKey,
    };
  }

  private advanceAmount(row: Pick<ProformaRow, 'grandTotal' | 'data'>) {
    return round2((num(row.grandTotal) * num(row.data?.terms?.advancePct)) / 100);
  }

  private async versionChain(organizationId: string, row: ProformaRow) {
    // Walk to the root, then list every row that descends from it (small chains).
    let rootId = row.id;
    let parent = row.parentId;
    for (let i = 0; parent && i < 20; i++) {
      const [p] = await this.db.db
        .select({ id: proformaInvoices.id, parentId: proformaInvoices.parentId })
        .from(proformaInvoices)
        .where(and(eq(proformaInvoices.organizationId, organizationId), eq(proformaInvoices.id, parent)));
      if (!p) break;
      rootId = p.id;
      parent = p.parentId;
    }
    const all = await this.db.db.execute(sql`
      WITH RECURSIVE chain AS (
        SELECT id, parent_id, version, number, status, created_at FROM proforma_invoices
         WHERE id = ${rootId} AND organization_id = ${organizationId}
        UNION ALL
        SELECT p.id, p.parent_id, p.version, p.number, p.status, p.created_at FROM proforma_invoices p
          JOIN chain c ON p.parent_id = c.id
         WHERE p.organization_id = ${organizationId} AND p.deleted_at IS NULL
      ) SELECT id, version, number, status, created_at AS "createdAt" FROM chain ORDER BY version`);
    return (all as any).rows ?? all;
  }

  // ---------- prefill ----------

  private async resolveTemplate(organizationId: string, templateId: string | undefined, kind: DocumentKind) {
    if (templateId) {
      const t = await this.settings.getTemplate(organizationId, templateId);
      if (t.kind !== kind) throw new BadRequestException(`That template is for ${t.kind}, not ${kind}`);
      return t;
    }
    const t = await this.settings.defaultTemplate(organizationId, kind);
    if (!t) {
      throw new BadRequestException(
        kind === 'proforma'
          ? 'No proforma template yet. Owner/admin: set one up in Settings → Proforma invoice.'
          : 'No packing list template yet. Owner/admin: add one in Settings → Proforma invoice.',
      );
    }
    return t;
  }

  /** Buyer + items from the lead: its products, mapped enquiries, and saved details. */
  async prefill(organizationId: string, leadId: string, templateId: string | undefined, scope?: RequestScope) {
    const lead = await this.leadFor(organizationId, leadId, scope);
    const template = await this.resolveTemplate(organizationId, templateId, 'proforma');
    const cfg = template.config;
    const cd: Record<string, any> = { ...(lead.industryData || {}), ...(lead.customerData || {}) };
    const pickField = (re: RegExp) => {
      const k = Object.keys(cd).find((key) => re.test(key) && cd[key] && typeof cd[key] !== 'object');
      return k ? String(cd[k]) : '';
    };
    const gstin = pickField(/gst/i).toUpperCase().replace(/\s/g, '');
    const gstOk = gstin ? validateGstin(gstin) : null;
    const address = [pickField(/address/i), pickField(/^city$|city/i), pickField(/^state$|state(?!.*code)/i)]
      .filter(Boolean)
      .filter((v, i, a) => a.indexOf(v) === i)
      .join(', ');

    const productRows = await this.db.db
      .select({
        productId: products.id,
        name: products.name,
        unit: products.unit,
        basePrice: products.basePrice,
        hsnCode: products.hsnCode,
        taxRatePct: products.taxRatePct,
        catHsn: productCategories.hsnCode,
        catRate: productCategories.taxRatePct,
        qty: leadProducts.quantity,
      })
      .from(leadProducts)
      .innerJoin(products, eq(products.id, leadProducts.productId))
      .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
      .where(and(eq(leadProducts.organizationId, organizationId), eq(leadProducts.leadId, leadId)));
    const enquiries = await this.db.db
      .select({
        productId: leadEnquiries.productId,
        requestedName: leadEnquiries.requestedName,
        quantity: leadEnquiries.quantity,
        unit: leadEnquiries.unit,
      })
      .from(leadEnquiries)
      .where(
        and(
          eq(leadEnquiries.organizationId, organizationId),
          eq(leadEnquiries.leadId, leadId),
          ne(leadEnquiries.status, 'rejected'),
        ),
      );

    const items: ProformaItem[] = [];
    const seen = new Set<string>();
    const enquiryByProduct = new Map(enquiries.filter((e) => e.productId).map((e) => [e.productId!, e]));
    for (const p of productRows) {
      seen.add(p.productId);
      const e = enquiryByProduct.get(p.productId);
      items.push({
        id: randomUUID(),
        productId: p.productId,
        description: p.name,
        hsn: p.hsnCode || p.catHsn || '',
        qty: e?.quantity ? num(e.quantity) : num(p.qty) || 1,
        unit: e?.unit || p.unit || cfg.defaults.unit,
        rate: num(p.basePrice),
        taxRatePct: p.taxRatePct !== null ? num(p.taxRatePct) : p.catRate !== null ? num(p.catRate) : null,
        extra: {},
      });
    }
    const extraProductIds = enquiries.map((e) => e.productId).filter((id): id is string => !!id && !seen.has(id));
    const extraProducts = extraProductIds.length
      ? await this.db.db
          .select({
            id: products.id,
            name: products.name,
            unit: products.unit,
            basePrice: products.basePrice,
            hsnCode: products.hsnCode,
            taxRatePct: products.taxRatePct,
            catHsn: productCategories.hsnCode,
            catRate: productCategories.taxRatePct,
          })
          .from(products)
          .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
          .where(and(eq(products.organizationId, organizationId), inArray(products.id, extraProductIds)))
      : [];
    const extraById = new Map(extraProducts.map((p) => [p.id, p]));
    for (const e of enquiries) {
      if (e.productId && seen.has(e.productId)) continue;
      const p = e.productId ? extraById.get(e.productId) : undefined;
      if (e.productId) seen.add(e.productId);
      items.push({
        id: randomUUID(),
        productId: p?.id || null,
        description: p?.name || e.requestedName,
        hsn: p?.hsnCode || p?.catHsn || '',
        qty: num(e.quantity) || 1,
        unit: e.unit || p?.unit || cfg.defaults.unit,
        rate: num(p?.basePrice),
        taxRatePct: p?.taxRatePct != null ? num(p.taxRatePct) : p?.catRate != null ? num(p.catRate) : null,
        extra: {},
      });
    }
    await this.fillHsnRates(organizationId, items, todayIst());

    const blocks: Record<string, Record<string, string>> = {};
    for (const b of cfg.blocks || []) {
      if (!b.enabled) continue;
      blocks[b.key] = Object.fromEntries(b.fields.map((f) => [f.key, f.defaultValue || '']));
    }
    if (blocks.shipTo) {
      blocks.shipTo.name = blocks.shipTo.name || lead.company || lead.name;
      blocks.shipTo.address = blocks.shipTo.address || address;
    }

    const data: ProformaData = {
      firmId: cfg.firmId || null,
      buyer: {
        name: lead.company || lead.name,
        address,
        gstin: gstin || undefined,
        stateCode: gstOk?.stateCode || undefined,
        contact: lead.company ? lead.name : undefined,
        phone: lead.phone || undefined,
        email: lead.email || undefined,
      },
      blocks,
      placeOfSupplyStateCode: gstOk?.stateCode || undefined,
      items,
      charges: (cfg.charges || [])
        .filter((c) => c.defaultAmount)
        .map((c) => ({ key: c.key, label: c.label, amount: num(c.defaultAmount), taxable: c.taxable })),
      terms: {
        advancePct: cfg.defaults.advancePct,
        tolerancePct: cfg.defaults.tolerancePct,
        deliveryDays: cfg.defaults.deliveryDays,
        validityDays: cfg.defaults.validityDays,
      },
    };
    return { templateId: template.id, templateName: template.name, config: cfg, data };
  }

  /** Lines with no GST % of their own take the org's rate for their HSN code. */
  private async fillHsnRates(organizationId: string, items: ProformaItem[], onDate: string) {
    const need = items.filter((i) => (i.taxRatePct === null || i.taxRatePct === undefined) && i.hsn);
    if (!need.length) return;
    const rates = await this.settings.resolveHsnRates(organizationId, need.map((i) => i.hsn!), onDate);
    for (const i of need) {
      const r = rates.get(String(i.hsn).replace(/\s/g, ''));
      if (r !== undefined) i.taxRatePct = r;
    }
  }

  // ---------- create / update ----------

  private sanitizeData(input: Partial<ProformaData> | undefined, cfg: DocumentTemplateConfig, kind: DocumentKind): ProformaData {
    const i: any = input || {};
    const b: any = i.buyer || {};
    const items: ProformaItem[] = (Array.isArray(i.items) ? i.items : []).slice(0, 200).map((it: any) => ({
      id: clip(it?.id, 60) || randomUUID(),
      productId: it?.productId ? clip(it.productId, 60) : null,
      description: clip(it?.description, 1000),
      hsn: clip(it?.hsn, 12).replace(/\s/g, ''),
      qty: num(it?.qty),
      unit: clip(it?.unit, 20) || cfg.defaults.unit,
      rate: num(it?.rate),
      discountPct: Math.min(Math.max(num(it?.discountPct), 0), 100),
      taxRatePct:
        it?.taxRatePct === null || it?.taxRatePct === undefined || it?.taxRatePct === ''
          ? null
          : Math.min(Math.max(num(it.taxRatePct), 0), 100),
      extra: Object.fromEntries(
        (cfg.columns || []).map((c) => [c.key, clip(it?.extra?.[c.key], 200)]).filter(([, v]) => v),
      ),
    }));
    const packingRows: PackingRow[] | undefined =
      kind === 'packing_list'
        ? (Array.isArray(i.packingRows) ? i.packingRows : []).slice(0, 2000).map((r: any) => ({
            id: clip(r?.id, 60) || randomUUID(),
            lot: clip(r?.lot, 60),
            length: num(r?.length),
            width: num(r?.width),
            less: (Array.isArray(r?.less) ? r.less : [])
              .slice(0, cfg.packing?.lessCuts ?? 3)
              .map((c: any) => ({ length: num(c?.length), width: num(c?.width) })),
            pieces: Math.min(Math.max(Math.round(num(r?.pieces) || 1), 1), 100000),
            ...(r?.sourceSubmissionId ? { sourceSubmissionId: clip(r.sourceSubmissionId, 60) } : {}),
            extra: Object.fromEntries(
              (cfg.packing?.columns || []).map((c) => [c.key, clip(r?.extra?.[c.key], 200)]).filter(([, v]) => v),
            ),
          }))
        : undefined;
    const t: any = i.terms || {};
    const blocks: Record<string, Record<string, string>> = {};
    for (const blk of cfg.blocks || []) {
      if (!blk.enabled) continue;
      blocks[blk.key] = Object.fromEntries(blk.fields.map((f) => [f.key, clip(i.blocks?.[blk.key]?.[f.key], 1000)]));
    }
    const gstin = clip(b.gstin, 15).toUpperCase().replace(/\s/g, '');
    return {
      firmId: clip(i.firmId, 60) || null,
      buyer: {
        name: clip(b.name, 255),
        address: clip(b.address, 1000) || undefined,
        gstin: gstin || undefined,
        stateCode: clip(b.stateCode, 2) || (gstin ? gstin.slice(0, 2) : undefined),
        contact: clip(b.contact, 255) || undefined,
        phone: clip(b.phone, 50) || undefined,
        email: clip(b.email, 255) || undefined,
        country: clip(b.country, 80) || undefined,
      },
      blocks,
      placeOfSupplyStateCode:
        clip(i.placeOfSupplyStateCode, 2) || clip(b.stateCode, 2) || (gstin ? gstin.slice(0, 2) : undefined),
      poRef: clip(i.poRef, 120) || undefined,
      items: kind === 'proforma' ? items : [],
      charges: (Array.isArray(i.charges) ? i.charges : []).slice(0, 10).map((c: any) => {
        const def = (cfg.charges || []).find((x) => x.key === c?.key);
        return {
          key: clip(c?.key, 60) || 'charge',
          label: clip(c?.label, 80) || def?.label || 'Charge',
          amount: num(c?.amount),
          taxable: def ? def.taxable : !!c?.taxable,
        };
      }),
      notes: clip(i.notes, 2000) || undefined,
      terms: {
        advancePct: Math.min(Math.max(num(t.advancePct ?? cfg.defaults.advancePct), 0), 100),
        tolerancePct: Math.min(Math.max(num(t.tolerancePct ?? cfg.defaults.tolerancePct), 0), 100),
        deliveryDays: Math.max(Math.round(num(t.deliveryDays ?? cfg.defaults.deliveryDays)), 0),
        validityDays: Math.max(Math.round(num(t.validityDays ?? cfg.defaults.validityDays)), 0),
      },
      ...(packingRows ? { packingRows } : {}),
      ...(kind === 'packing_list' && i.packingUnits && Number(i.packingUnits.divisor) > 0
        ? {
            packingUnits: {
              lengthUnit: clip(i.packingUnits.lengthUnit, 16) || 'inch',
              areaUnit: clip(i.packingUnits.areaUnit, 16) || 'SQFT',
              divisor: Math.min(Math.max(num(i.packingUnits.divisor), 0.000001), 1e9),
            },
          }
        : {}),
      ...(kind === 'packing_list'
        ? {
            packingHeader: Object.fromEntries(
              Object.entries(i.packingHeader || {})
                .slice(0, 12)
                .map(([k, v]) => [clip(k, 40), clip(v, 200)])
                .filter(([k]) => k),
            ),
          }
        : {}),
    };
  }

  private async totalsFor(organizationId: string, data: ProformaData, cfg: DocumentTemplateConfig, kind: DocumentKind) {
    if (kind === 'packing_list') {
      return computePackingTotals(data.packingRows || [], packingUnitsFor(data, cfg.packing));
    }
    const seller = await this.settings.getFirm(organizationId, data.firmId || cfg.firmId);
    return computeProformaTotals(data, cfg, seller?.stateCode);
  }

  /**
   * How a format (saved or still being edited) looks: a sample PI / packing list rendered with that
   * config and the org's firm, same HTML as the PDF. Nothing is saved.
   */
  async previewFormat(organizationId: string, dto: { kind?: string; name?: string; config?: Partial<DocumentTemplateConfig> }) {
    const kind: DocumentKind = dto.kind === 'packing_list' ? 'packing_list' : 'proforma';
    const cfg = normalizeTemplateConfig(dto.config, presetConfig(kind === 'packing_list' ? 'packing_list' : 'domestic_gst'));
    const firm = await this.settings.getFirm(organizationId, cfg.firmId);
    const { id: _firmId, code: firmCode, ...seller } = firm;
    const bank =
      (cfg.bankAccountId && seller.bankAccounts.find((b) => b.id === cfg.bankAccountId)) ||
      seller.bankAccounts.find((b) => !b.currency || b.currency === cfg.currency) ||
      seller.bankAccounts[0] ||
      null;
    const sampleExtra = (cols: Array<{ key: string; label: string }>) =>
      Object.fromEntries(cols.map((c) => [c.key, `${c.label} (sample)`]));
    const data = this.sanitizeData(
      {
        buyer: { name: 'Sample Buyer Pvt Ltd', address: '12 Sample Road\nJaipur, Rajasthan', phone: '9800000000', stateCode: seller.stateCode || undefined },
        placeOfSupplyStateCode: seller.stateCode || undefined,
        items: [
          { id: 'a', description: 'Sample product A', hsn: '', qty: 250, unit: cfg.defaults.unit, rate: 120, extra: sampleExtra(cfg.columns || []) },
          { id: 'b', description: 'Sample product B', hsn: '', qty: 100, unit: cfg.defaults.unit, rate: 85, extra: sampleExtra(cfg.columns || []) },
        ] as any,
        packingHeader: { 'Vehicle No.': 'RJ-01-AB-1234', Date: todayIst() },
        packingRows: [
          { id: 'r1', lot: 'LOT-1', length: 103, width: 59, pieces: 1, less: [], extra: sampleExtra(cfg.packing?.columns || []) },
          { id: 'r2', lot: 'LOT-1', length: 102, width: 57, pieces: 2, less: [{ length: 11, width: 3 }], extra: sampleExtra(cfg.packing?.columns || []) },
          { id: 'r3', lot: 'LOT-2', length: 95, width: 60, pieces: 1, less: [], extra: sampleExtra(cfg.packing?.columns || []) },
        ],
      } as Partial<ProformaData>,
      cfg,
      kind,
    );
    if (kind === 'proforma') await this.fillHsnRates(organizationId, data.items, todayIst());
    const issueDate = todayIst();
    const number = formatDocumentNumber(cfg.numberPattern, 1, new Date(`${issueDate}T00:00:00Z`), firmCode || '');
    const html = await this.renderHtml({
      kind,
      number,
      status: 'draft',
      issueDate,
      validUntil: kind === 'proforma' ? addDaysIso(issueDate, data.terms.validityDays) : null,
      data,
      totals: (await this.totalsFor(organizationId, data, cfg, kind)) as any,
      snapshot: { seller, template: cfg, templateName: clip(dto.name, 120) || 'Format', bank },
    });
    return { html };
  }

  async create(
    organizationId: string,
    scope: RequestScope,
    dto: { leadId: string; templateId?: string; data?: Partial<ProformaData> },
  ) {
    const lead = await this.leadFor(organizationId, dto.leadId, scope);
    let templateId = dto.templateId;
    let data: ProformaData;
    const template = await this.resolveTemplate(organizationId, templateId, 'proforma');
    templateId = template.id;
    if (dto.data) {
      data = this.sanitizeData(dto.data, template.config, 'proforma');
      await this.fillHsnRates(organizationId, data.items, todayIst());
    } else {
      data = (await this.prefill(organizationId, lead.id, templateId, scope)).data;
    }
    const totals = (await this.totalsFor(organizationId, data, template.config, 'proforma')) as ProformaTotals;
    const [row] = await this.db.db
      .insert(proformaInvoices)
      .values({
        organizationId,
        leadId: lead.id,
        templateId,
        kind: 'proforma',
        status: 'draft',
        currency: template.config.currency,
        data,
        totals,
        grandTotal: String(totals.grandTotal),
        createdBy: scope.userId,
      })
      .returning();
    return this.get(organizationId, row.id, scope);
  }

  /**
   * Chat AI (AI setting aiDraftProforma): a DRAFT PI for the lead from the catalog products the AI
   * named, at catalog rates only (the AI never sets a price). Nothing is sent: the lead owner checks
   * and sends it. A PI that is still open (draft → viewed, last 60 days) is returned instead of a new one.
   */
  async createAiDraft(
    organizationId: string,
    leadId: string,
    picks: Array<{ productId: string; quantity?: number; unit?: string }>,
  ): Promise<{ created: boolean; id: string; number: string | null; status: string; grandTotal: string | null; currency: string }> {
    const [open] = await this.db.db
      .select({
        id: proformaInvoices.id,
        number: proformaInvoices.number,
        status: proformaInvoices.status,
        grandTotal: proformaInvoices.grandTotal,
        currency: proformaInvoices.currency,
      })
      .from(proformaInvoices)
      .where(
        and(
          eq(proformaInvoices.organizationId, organizationId),
          eq(proformaInvoices.leadId, leadId),
          eq(proformaInvoices.kind, 'proforma'),
          isNull(proformaInvoices.deletedAt),
          inArray(proformaInvoices.status, ['draft', 'pending_approval', 'approved', 'sent', 'viewed']),
          sql`${proformaInvoices.updatedAt} > now() - interval '60 days'`,
        ),
      )
      .orderBy(desc(proformaInvoices.updatedAt))
      .limit(1);
    if (open) return { created: false, ...open };

    const row = await this.createFromPicks(organizationId, leadId, picks, { keepPrefillWhenEmpty: true });
    return { created: true, ...row };
  }

  /**
   * A DRAFT PI for the lead from picked products (chat AI, cart from a WhatsApp order): buyer and
   * terms as for any new PI of the lead, lines from the picks at the CRM catalog rate. A pick whose
   * product is no longer in the CRM becomes a plain line with the pick's own name and rate when it
   * has both (an order line the customer really placed), else it is left out. Nothing is sent.
   */
  async createFromPicks(
    organizationId: string,
    leadId: string,
    picks: Array<{ productId?: string | null; quantity?: number; unit?: string; description?: string; rate?: number | null }>,
    opts: { createdBy?: string | null; templateId?: string; notes?: string; keepPrefillWhenEmpty?: boolean } = {},
  ): Promise<{ id: string; number: string | null; status: string; grandTotal: string | null; currency: string }> {
    const template = await this.resolveTemplate(organizationId, opts.templateId, 'proforma');
    const cfg = template.config;
    const { data } = await this.prefill(organizationId, leadId, template.id);
    const ids = [...new Set(picks.map((p) => p.productId).filter((id): id is string => !!id))];
    const rows = ids.length
      ? await this.db.db
          .select({
            id: products.id,
            name: products.name,
            unit: products.unit,
            basePrice: products.basePrice,
            hsnCode: products.hsnCode,
            taxRatePct: products.taxRatePct,
            catHsn: productCategories.hsnCode,
            catRate: productCategories.taxRatePct,
          })
          .from(products)
          .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
          .where(and(eq(products.organizationId, organizationId), inArray(products.id, ids), isNull(products.deletedAt)))
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const items: ProformaItem[] = picks.flatMap((pick): ProformaItem[] => {
      const p = pick.productId ? byId.get(pick.productId) : undefined;
      if (!p) {
        const description = pick.description?.trim();
        const rate = num(pick.rate);
        if (!description || !(rate > 0)) return [];
        return [
          {
            id: randomUUID(),
            description,
            hsn: '',
            qty: num(pick.quantity) || 1,
            unit: pick.unit?.trim() || cfg.defaults.unit,
            rate,
            taxRatePct: null,
            extra: {},
          },
        ];
      }
      return [
        {
          id: randomUUID(),
          productId: p.id,
          description: p.name,
          hsn: p.hsnCode || p.catHsn || '',
          qty: num(pick.quantity) || 1,
          unit: pick.unit?.trim() || p.unit || cfg.defaults.unit,
          rate: num(p.basePrice),
          taxRatePct: p.taxRatePct !== null ? num(p.taxRatePct) : p.catRate !== null ? num(p.catRate) : null,
          extra: {},
        },
      ];
    });
    if (items.length) {
      await this.fillHsnRates(organizationId, items, todayIst());
      data.items = items;
    } else if (!opts.keepPrefillWhenEmpty) {
      data.items = [];
    }
    if (!data.items.length) throw new BadRequestException('No catalog product for this PI yet.');
    if (opts.notes?.trim()) data.notes = [data.notes, opts.notes.trim()].filter(Boolean).join('\n').slice(0, 4000);

    const totals = (await this.totalsFor(organizationId, data, cfg, 'proforma')) as ProformaTotals;
    const [row] = await this.db.db
      .insert(proformaInvoices)
      .values({
        organizationId,
        leadId,
        templateId: template.id,
        kind: 'proforma',
        status: 'draft',
        currency: cfg.currency,
        data,
        totals,
        grandTotal: String(totals.grandTotal),
        createdBy: opts.createdBy ?? null,
      })
      .returning();
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      grandTotal: row.grandTotal,
      currency: row.currency,
    };
  }

  async update(
    organizationId: string,
    id: string,
    scope: RequestScope,
    dto: { data?: Partial<ProformaData>; templateId?: string },
  ) {
    const row = await this.load(organizationId, id, scope);
    if (!EDITABLE.includes(row.status)) {
      throw new BadRequestException('This PI was already sent. Make a new version to change it.');
    }
    const templateId = dto.templateId || row.templateId || undefined;
    const template = await this.resolveTemplate(organizationId, templateId, row.kind);
    const data = this.sanitizeData({ ...row.data, ...(dto.data || {}) }, template.config, row.kind);
    if (row.kind === 'proforma') await this.fillHsnRates(organizationId, data.items, todayIst());
    const totals = await this.totalsFor(organizationId, data, template.config, row.kind);
    await this.db.db
      .update(proformaInvoices)
      .set({
        templateId: template.id,
        currency: template.config.currency,
        data,
        totals,
        grandTotal: String(row.kind === 'proforma' ? (totals as ProformaTotals).grandTotal : 0),
        // Any edit after approval needs the check again.
        status: 'draft',
        approvalReasons: [],
        approvedBy: null,
        approvedAt: null,
        statusNote: null,
        updatedAt: new Date(),
      })
      .where(eq(proformaInvoices.id, id));
    return this.get(organizationId, id, scope);
  }

  async remove(organizationId: string, id: string, scope: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    if (row.status !== 'draft' && row.status !== 'pending_approval') {
      throw new BadRequestException('Only drafts can be deleted. Cancel a sent PI instead.');
    }
    await this.db.db
      .update(proformaInvoices)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(proformaInvoices.id, id));
    return { success: true, id };
  }

  // ---------- generate / approve ----------

  private validateForGenerate(row: ProformaRow, cfg: DocumentTemplateConfig) {
    const errors: string[] = [];
    const d = row.data;
    if (row.kind === 'packing_list') {
      if (!d.packingRows?.length) errors.push('Add at least one row');
      d.packingRows?.forEach((r, i) => {
        if (!r.lot) errors.push(`Row ${i + 1}: lot / bundle no. is missing`);
        if (!(r.length > 0 && r.width > 0)) errors.push(`Row ${i + 1}: length and width are needed`);
      });
      return errors;
    }
    if (!d.buyer?.name) errors.push('Buyer name is missing');
    if (!d.items?.length) errors.push('Add at least one item');
    d.items?.forEach((it, i) => {
      const n = `Line ${i + 1}`;
      if (!it.description) errors.push(`${n}: description is missing`);
      if (!(it.qty > 0)) errors.push(`${n}: quantity must be more than 0`);
      if (!(it.rate >= 0)) errors.push(`${n}: rate is missing`);
      if (cfg.hsnDigits > 0) {
        const len = String(it.hsn || '').length;
        if (!/^\d+$/.test(String(it.hsn || '')) || len < cfg.hsnDigits) {
          errors.push(`${n}: ${cfg.hsnLabel || 'HSN'} needs ${cfg.hsnDigits} digits`);
        }
      }
      for (const c of cfg.columns || []) {
        if (c.required && !it.extra?.[c.key]) errors.push(`${n}: ${c.label} is missing`);
      }
    });
    if (cfg.taxMode === 'india_gst' && !d.placeOfSupplyStateCode) {
      errors.push('Place of supply (buyer state code) is missing');
    }
    if (d.buyer?.gstin && !validateGstin(d.buyer.gstin).valid) errors.push(`Buyer GSTIN ${d.buyer.gstin} is not valid`);
    return errors;
  }

  /**
   * Check, then either ask owner/admin for approval or give the PI its number and PDF.
   * Owner/admin skip the approval step.
   */
  async generate(organizationId: string, id: string, scope: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    if (!EDITABLE.includes(row.status)) {
      throw new BadRequestException('This PI was already sent. Make a new version to change it.');
    }
    const template = await this.resolveTemplate(organizationId, row.templateId || undefined, row.kind);
    const cfg = template.config;
    const errors = this.validateForGenerate(row, cfg);
    if (errors.length) throw new BadRequestException({ message: 'Fix these first', errors });
    const seller = await this.settings.getFirm(organizationId, row.data.firmId || cfg.firmId);
    if (!seller?.companyName || !seller.address) {
      throw new BadRequestException('Company name and address are not set. Owner/admin: Settings → Proforma invoice.');
    }

    if (row.kind === 'proforma' && row.status !== 'approved') {
      const productIds = row.data.items.map((i) => i.productId).filter((x): x is string => !!x);
      const listPrices = new Map<string, number>();
      if (productIds.length) {
        const ps = await this.db.db
          .select({ id: products.id, basePrice: products.basePrice })
          .from(products)
          .where(and(eq(products.organizationId, organizationId), inArray(products.id, productIds)));
        for (const p of ps) listPrices.set(p.id, num(p.basePrice));
      }
      const reasons = approvalReasons(row.data.items, listPrices, cfg.approval);
      if (reasons.length && !(await this.canApprove(organizationId, row, scope))) {
        await this.db.db
          .update(proformaInvoices)
          .set({ status: 'pending_approval', approvalReasons: reasons, updatedAt: new Date() })
          .where(eq(proformaInvoices.id, id));
        await this.notifyAdmins(organizationId, row, reasons);
        return this.get(organizationId, id, scope);
      }
    }
    await this.finalize(organizationId, row, template.name, cfg, scope.userId, await this.canApprove(organizationId, row, scope));
    return this.get(organizationId, id, scope);
  }

  async approve(organizationId: string, id: string, scope: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    if (!(await this.canApprove(organizationId, row, scope))) throw new ForbiddenException('You are not an approver for this PI');
    if (row.status !== 'pending_approval') throw new BadRequestException('This PI is not waiting for approval');
    const template = await this.resolveTemplate(organizationId, row.templateId || undefined, row.kind);
    await this.finalize(organizationId, row, template.name, template.config, scope.userId, true);
    await this.closeApprovalTasks(row.id, 'proforma_approved');
    if (row.createdBy && row.createdBy !== scope.userId) {
      await this.notifications
        .createNotification(organizationId, row.createdBy, 'PI approved', `Your proforma invoice for ${row.data.buyer?.name || 'the lead'} is approved and ready to send.`, 'workflow_alert', { proformaId: row.id, leadId: row.leadId })
        .catch(() => undefined);
    }
    return this.get(organizationId, id, scope);
  }

  async rejectApproval(organizationId: string, id: string, scope: RequestScope, reason?: string) {
    const row = await this.load(organizationId, id, scope);
    if (!(await this.canApprove(organizationId, row, scope))) throw new ForbiddenException('You are not an approver for this PI');
    if (row.status !== 'pending_approval') throw new BadRequestException('This PI is not waiting for approval');
    const note = clip(reason, 500) || 'Approval rejected';
    await this.db.db
      .update(proformaInvoices)
      .set({ status: 'draft', statusNote: note, updatedAt: new Date() })
      .where(eq(proformaInvoices.id, id));
    await this.closeApprovalTasks(row.id, 'proforma_sent_back');
    if (row.createdBy && row.createdBy !== scope.userId) {
      await this.notifications
        .createNotification(organizationId, row.createdBy, 'PI not approved', note, 'workflow_alert', { proformaId: row.id, leadId: row.leadId })
        .catch(() => undefined);
    }
    return this.get(organizationId, id, scope);
  }

  /** Owner/admins plus the creator's manager: notified and given a task to approve. */
  private async notifyAdmins(organizationId: string, row: ProformaRow, reasons: string[]) {
    const members = await this.db.db
      .select({ userId: organizationMemberships.userId, role: organizationMemberships.role, reportsTo: organizationMemberships.reportsToUserId })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.organizationId, organizationId));
    const rules = await this.approvalRules(organizationId, row);
    const listed = new Set(rules?.approverUserIds || []);
    const creatorManager = rules?.managersCanApprove === false ? null : members.find((m) => m.userId === row.createdBy)?.reportsTo;
    const approvers = [
      ...new Set(
        members
          .filter(
            (m) =>
              ['owner', 'admin'].includes(m.role) ||
              (creatorManager && m.userId === creatorManager) ||
              listed.has(m.userId),
          )
          .map((m) => m.userId)
          .filter((u) => u !== row.createdBy),
      ),
    ];
    const summary = `${row.data.buyer?.name || 'A lead'}: ${reasons[0]}${reasons.length > 1 ? ` (+${reasons.length - 1} more)` : ''}`;
    for (const userId of approvers) {
      await this.notifications
        .createNotification(organizationId, userId, 'PI needs approval', summary, 'workflow_alert', {
          proformaId: row.id,
          leadId: row.leadId,
          kind: 'proforma_approval',
        })
        .catch((e: Error) => this.logger.warn(`PI approval notify failed: ${e.message}`));
    }
    await this.closeApprovalTasks(row.id, 'replaced');
    if (!approvers.length) return;
    // A task on each approver's Tasks list (web + app), closed when anyone approves or sends it back.
    await this.db.db
      .insert(tasks)
      .values(
        approvers.map((userId) => ({
          organizationId,
          title: `Approve PI: ${(row.data.buyer?.name || 'lead').slice(0, 120)}`,
          description: [...reasons, `Open: /dashboard/proformas?open=${row.id}`].join('\n').slice(0, 2000),
          status: 'todo' as const,
          priority: 'high' as const,
          assignedToId: userId,
          leadId: row.leadId,
          taskType: 'proforma_approval',
          source: 'proforma',
          dueAt: new Date(),
          metadata: { proformaId: row.id, kind: 'proforma_approval', link: `/dashboard/proformas?open=${row.id}` },
        })),
      )
      .catch((e: Error) => this.logger.warn(`PI approval task failed: ${e.message}`));
  }

  private async closeApprovalTasks(proformaId: string, reason: string) {
    await this.db.db
      .update(tasks)
      .set({ status: 'done', completedAt: new Date(), completedReason: reason.slice(0, 64), updatedAt: new Date() })
      .where(
        and(
          eq(tasks.taskType, 'proforma_approval'),
          sql`${tasks.metadata}->>'proformaId' = ${proformaId}`,
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
        ),
      )
      .catch((e: Error) => this.logger.warn(`PI approval task close failed: ${e.message}`));
  }

  /** Move the PI's lead to a stage set on the template (accepted / fully paid). */
  /**
   * Lead stage rules on the PI's life: sent / accepted / rejected fire the org's auto stage-move
   * rules (triggers artifact_sent / artifact_accepted / artifact_rejected, named from the old quote
   * documents). Rules decide the stage; a failure never blocks the PI.
   */
  private async progressLead(
    row: Pick<ProformaRow, 'id' | 'organizationId' | 'leadId'>,
    trigger: 'artifact_sent' | 'artifact_accepted' | 'artifact_rejected',
  ) {
    if (!row.leadId || !this.stageProgression) return;
    try {
      await this.stageProgression.evaluate(row.organizationId, row.leadId, { trigger });
    } catch (e: any) {
      this.logger.warn(`PI ${row.id} stage rule ${trigger} failed: ${e.message}`);
    }
  }

  private async moveLeadStage(row: ProformaRow, stageId: string | null | undefined, why: string, actorId: string | null) {
    if (!stageId || !row.leadId) return;
    try {
      await this.leadsService.update(row.organizationId, actorId, row.leadId, { stageId } as any, undefined, {
        stageChangeDescription: why,
        stageChangeMetadata: { proformaId: row.id, number: row.number },
      });
    } catch (e: any) {
      this.logger.warn(`PI ${row.id} lead stage move failed: ${e.message}`);
    }
  }

  /** Next number in the template's series for this period (atomic upsert). */
  private async nextNumber(organizationId: string, seriesKey: string, pattern: string, on: Date, firmCode = '') {
    const period = numberPeriod(pattern, on);
    const res = await this.db.db.execute(sql`
      INSERT INTO document_number_series (organization_id, series_key, period, last_number, updated_at)
      VALUES (${organizationId}, ${seriesKey}, ${period}, 1, now())
      ON CONFLICT (organization_id, series_key, period)
      DO UPDATE SET last_number = document_number_series.last_number + 1, updated_at = now()
      RETURNING last_number`);
    const seq = Number(((res as any).rows ?? res)[0]?.last_number);
    return formatDocumentNumber(pattern, seq, on, firmCode);
  }

  private async finalize(
    organizationId: string,
    row: ProformaRow,
    templateName: string,
    cfg: DocumentTemplateConfig,
    userId: string,
    approvedNow: boolean,
  ) {
    const firm = await this.settings.getFirm(organizationId, row.data.firmId || cfg.firmId);
    const { id: firmId, code: firmCode, ...seller } = firm;
    const issueDate = todayIst();
    const on = new Date(`${issueDate}T00:00:00Z`);
    let number = row.number;
    if (!number) {
      const parent = row.parentId ? await this.rootNumber(organizationId, row.parentId) : null;
      number = parent
        ? `${parent}-R${row.version - 1}`
        : await this.nextNumber(
            organizationId,
            // Each firm keeps its own counter; the first (pre-firms) firm keeps the old key.
            firmId === LEGACY_FIRM_ID ? row.templateId || row.kind : `${row.templateId || row.kind}:${firmId}`,
            cfg.numberPattern,
            on,
            firmCode || '',
          );
      // Keep it right away so a failed PDF render retries with the same number (no gaps).
      await this.db.db.update(proformaInvoices).set({ number }).where(eq(proformaInvoices.id, row.id));
    }
    const bank =
      (cfg.bankAccountId && seller.bankAccounts.find((b) => b.id === cfg.bankAccountId)) ||
      seller.bankAccounts.find((b) => !b.currency || b.currency === cfg.currency) ||
      seller.bankAccounts[0] ||
      null;
    const snapshot: ProformaSnapshot = { seller, template: cfg, templateName, bank };
    const data = { ...row.data, firmId };
    if (row.kind === 'proforma') await this.fillHsnRates(organizationId, data.items, issueDate);
    const totals = await this.totalsFor(organizationId, data, cfg, row.kind);
    const validUntil = row.kind === 'proforma' ? addDaysIso(issueDate, data.terms.validityDays) : null;
    const sourceNumber = row.sourceProformaId
      ? (
          await this.db.db
            .select({ number: proformaInvoices.number })
            .from(proformaInvoices)
            .where(eq(proformaInvoices.id, row.sourceProformaId))
        )[0]?.number ?? null
      : null;
    const html = await this.renderHtml(
      { ...row, number, status: 'approved', issueDate, validUntil, data, totals, snapshot },
      sourceNumber,
    );
    const pdf = await htmlToPdf(html);
    const key = this.storage.buildObjectKey(
      'outbound',
      organizationId,
      'proforma',
      `${String(number).replace(/[^a-zA-Z0-9-]/g, '_')}-${Date.now()}.pdf`,
    );
    const uploaded = await this.storage.uploadBuffer(key, pdf, 'application/pdf');
    await this.db.db
      .update(proformaInvoices)
      .set({
        number,
        status: 'approved',
        data,
        issueDate,
        validUntil,
        totals,
        grandTotal: String(row.kind === 'proforma' ? (totals as ProformaTotals).grandTotal : 0),
        snapshot,
        pdfKey: uploaded.key || key,
        publicToken: row.publicToken || randomBytes(24).toString('base64url'),
        ...(approvedNow ? { approvedBy: userId, approvedAt: new Date() } : {}),
        statusNote: null,
        updatedAt: new Date(),
      })
      .where(eq(proformaInvoices.id, row.id));
  }

  private async rootNumber(organizationId: string, parentId: string): Promise<string | null> {
    let id: string | null = parentId;
    let number: string | null = null;
    for (let i = 0; id && i < 20; i++) {
      const [p] = await this.db.db
        .select({ number: proformaInvoices.number, parentId: proformaInvoices.parentId })
        .from(proformaInvoices)
        .where(and(eq(proformaInvoices.organizationId, organizationId), eq(proformaInvoices.id, id)));
      if (!p) break;
      if (p.number) number = p.number.replace(/-R\d+$/, '');
      id = p.parentId;
    }
    return number;
  }

  async renderHtml(
    row: Pick<ProformaRow, 'number' | 'status' | 'issueDate' | 'validUntil' | 'data' | 'totals' | 'snapshot' | 'kind'>,
    sourceNumber?: string | null,
  ) {
    const snapshot = row.snapshot!;
    const input = {
      number: row.number,
      status: row.status,
      issueDate: row.issueDate,
      validUntil: row.validUntil,
      data: row.data,
      totals: row.totals as any,
      snapshot,
      logoUrl: await this.settings.imageDataUri(snapshot.seller.logoKey),
      signatureUrl: await this.settings.imageDataUri(snapshot.seller.signatureKey),
      sourceNumber,
    };
    return row.kind === 'packing_list' ? renderPackingHtml(input) : renderProformaHtml(input);
  }

  /** Preview of an unsaved/draft document as HTML (no number, DRAFT mark). */
  async previewHtml(organizationId: string, id: string, scope?: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    if (row.snapshot && !EDITABLE.includes(row.status)) return this.renderHtml(row);
    const template = await this.resolveTemplate(organizationId, row.templateId || undefined, row.kind);
    const { id: _firmId, code: _code, ...seller } = await this.settings.getFirm(
      organizationId,
      row.data.firmId || template.config.firmId,
    );
    const bank =
      (template.config.bankAccountId && seller.bankAccounts.find((b) => b.id === template.config.bankAccountId)) ||
      seller.bankAccounts.find((b) => !b.currency || b.currency === template.config.currency) ||
      seller.bankAccounts[0] ||
      null;
    return this.renderHtml({
      ...row,
      issueDate: row.issueDate || todayIst(),
      snapshot: { seller, template: template.config, templateName: template.name, bank },
    });
  }

  /**
   * A stored PDF ready for WhatsApp: the file itself (base64) read from storage — the bucket is
   * private, so a link would not open for WhatsApp or the people in the chat.
   */
  async pdfMedia(pdfKey: string): Promise<{ media: string; mimeType: string }> {
    const obj = await this.storage.readObject(pdfKey);
    let buf = obj?.buffer;
    if (!buf && obj?.path) buf = await (await import('fs/promises')).readFile(obj.path);
    if (!buf?.length) throw new Error('PDF file not found in storage');
    return { media: buf.toString('base64'), mimeType: 'application/pdf' };
  }

  /** A packing list as a CSV file (Excel): header, rows and totals, in the list's units and rounding. */
  async packingCsv(organizationId: string, id: string, scope?: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    if (row.kind !== 'packing_list') throw new BadRequestException('Only packing lists have a CSV');
    const packing = row.snapshot?.template?.packing ?? (await this.resolveTemplate(organizationId, row.templateId || undefined, 'packing_list')).config.packing;
    const totals = (row.totals as PackingTotals | null) ?? computePackingTotals(row.data.packingRows || [], packingUnitsFor(row.data, packing));
    const csv = renderPackingCsv({ number: row.number, issueDate: row.issueDate, data: row.data, totals, packing });
    const fileName = `Packing-list-${String(row.number || 'draft').replace(/[^a-zA-Z0-9-]/g, '_')}.csv`;
    return { csv, fileName };
  }

  /** A one-hour download link to the generated PDF (the same file sent on WhatsApp) and its file name. */
  async pdfLink(organizationId: string, id: string, scope?: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    if (!row.pdfKey) throw new NotFoundException('No PDF yet. Generate it first.');
    const fileName = this.fileName(row);
    // The bucket is private: a signed link that works for an hour.
    const url = await this.storage.signedDownloadUrl(row.pdfKey, { fileName, contentType: 'application/pdf', expiresInSeconds: 3600 });
    if (!url) throw new BadRequestException('The PDF link cannot be made here; download it in the app.');
    return { url, fileName, number: row.number, expiresInSeconds: 3600 };
  }

  async pdfStream(organizationId: string, id: string, scope?: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    if (!row.pdfKey) throw new NotFoundException('No PDF yet. Generate the PI first.');
    return this.openPdf(row);
  }

  private async openPdf(row: ProformaRow) {
    const obj = await this.storage.openObject(row.pdfKey!);
    if (!obj) throw new NotFoundException('PDF file is missing');
    return { ...obj, fileName: this.fileName(row) };
  }

  private fileName(row: Pick<ProformaRow, 'number' | 'kind'>) {
    return `${row.kind === 'packing_list' ? 'Packing-list' : 'PI'}-${String(row.number || 'draft').replace(/[^a-zA-Z0-9-]/g, '_')}.pdf`;
  }

  // ---------- send / buyer ----------

  publicUrl(token: string) {
    const base = (process.env.API_PUBLIC_URL || process.env.BACKEND_URL || 'http://localhost:4000').replace(/\/+$/, '');
    return `${base}/api/public/proformas/${token}`;
  }

  /** Send the PDF into the lead's chat (normal inbox send, so chat access rules apply). */
  async send(
    organizationId: string,
    id: string,
    scope: RequestScope,
    dto: { conversationId?: string; message?: string; providerInstanceId?: string },
    audit?: Record<string, unknown>,
  ) {
    const row = await this.load(organizationId, id, scope);
    const status = this.effectiveStatus(row.status, row.validUntil);
    if (!SENDABLE.includes(status)) {
      throw new BadRequestException(
        status === 'pending_approval'
          ? 'Waiting for owner/admin approval'
          : status === 'expired'
            ? 'This PI has expired. Make a new version.'
            : 'Generate the PI first',
      );
    }
    let conversationId = dto.conversationId;
    if (!conversationId && row.leadId) {
      const lead = await this.leadFor(organizationId, row.leadId);
      conversationId = lead.conversationId || undefined;
    }
    if (!conversationId) {
      throw new BadRequestException('This lead has no chat yet. Download the PDF or copy the link and share it.');
    }
    const total = row.kind === 'proforma' ? formatMoney(num(row.grandTotal), row.currency) : '';
    const caption = [
      `${row.kind === 'packing_list' ? 'Packing list' : 'Proforma invoice'} ${row.number}`,
      total ? `Total ${total}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const message =
      clip(dto.message, 1000) ||
      (row.kind === 'proforma' && row.publicToken
        ? `Please find the proforma invoice attached. You can view and accept it here: ${this.publicUrl(row.publicToken)}`
        : '');
    const content = JSON.stringify({
      message,
      documents: [
        {
          url: this.storage.getPublicUrl(row.pdfKey!),
          key: row.pdfKey,
          fileName: this.fileName(row),
          caption,
        },
      ],
    });
    const sent = await this.inbox.sendMessage(
      organizationId,
      scope.userId,
      conversationId,
      content,
      { ...(audit || {}), proforma: { id: row.id, number: row.number } },
      dto.providerInstanceId,
      scope,
    );
    if (row.status === 'approved') {
      await this.db.db
        .update(proformaInvoices)
        .set({ status: 'sent', sentAt: new Date(), updatedAt: new Date() })
        .where(eq(proformaInvoices.id, id));
      await this.progressLead(row, 'artifact_sent');
    }
    this.capiSignal(row, 'proforma_sent');
    // AI Agent (spec §3.9): quote_waiting starts counting for the member who sent it.
    if (this.events) {
      const evt: AssistantQuoteSentEvent = {
        organizationId,
        proformaId: id,
        leadId: row.leadId ?? null,
        conversationId,
        sentByUserId: scope?.userId ?? null,
        total: row.grandTotal != null ? Number(row.grandTotal) : null,
        currency: row.currency ?? null,
      };
      this.events.emit(ASSISTANT_QUOTE_SENT_EVENT, evt);
    }
    return { sent, proforma: await this.get(organizationId, id, scope) };
  }

  /** Agent shares the PDF/link outside the CRM (own WhatsApp, email): mark it sent. */
  async markSent(organizationId: string, id: string, scope: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    if (row.status !== 'approved') throw new BadRequestException('Only an approved PI can be marked sent');
    await this.db.db
      .update(proformaInvoices)
      .set({ status: 'sent', sentAt: new Date(), updatedAt: new Date() })
      .where(eq(proformaInvoices.id, id));
    await this.progressLead(row, 'artifact_sent');
    this.capiSignal(row, 'proforma_sent');
    return this.get(organizationId, id, scope);
  }

  private async byToken(token: string) {
    const t = clip(token, 64);
    if (t.length < 20) throw new NotFoundException('Link not found');
    const [row] = await this.db.db
      .select()
      .from(proformaInvoices)
      .where(and(eq(proformaInvoices.publicToken, t), isNull(proformaInvoices.deletedAt)));
    if (!row || !row.snapshot || ['draft', 'pending_approval', 'cancelled', 'revised'].includes(row.status)) {
      throw new NotFoundException('This document is not available');
    }
    return row;
  }

  async publicView(token: string) {
    const row = await this.byToken(token);
    if (row.status === 'sent') {
      await this.db.db
        .update(proformaInvoices)
        .set({ status: 'viewed', viewedAt: new Date(), updatedAt: new Date() })
        .where(eq(proformaInvoices.id, row.id));
      row.status = 'viewed';
    }
    const status = this.effectiveStatus(row.status, row.validUntil);
    return { row, status, html: await this.renderHtml(row) };
  }

  async publicPdf(token: string) {
    const row = await this.byToken(token);
    if (!row.pdfKey) throw new NotFoundException('PDF not found');
    return this.openPdf(row);
  }

  async publicAccept(token: string, dto: { name?: string; note?: string }) {
    const row = await this.byToken(token);
    const status = this.effectiveStatus(row.status, row.validUntil);
    if (row.kind !== 'proforma') throw new BadRequestException('Nothing to accept');
    if (status === 'accepted') return { ok: true, already: true };
    if (!OPEN_TO_BUYER.includes(status)) {
      throw new BadRequestException(status === 'expired' ? 'This proforma invoice has expired' : 'This proforma invoice cannot be accepted now');
    }
    const name = clip(dto.name, 255);
    if (!name) throw new BadRequestException('Please type your name');
    await this.markAccepted(row, { via: 'link', name, note: clip(dto.note, 1000), actorId: null });
    return { ok: true };
  }

  // ---------- accept / reject / cancel / revise ----------

  async accept(
    organizationId: string,
    id: string,
    scope: RequestScope,
    dto: { via?: 'agent' | 'po_upload'; name?: string; note?: string; poFileData?: string; poMimeType?: string; poFileName?: string },
  ) {
    const row = await this.load(organizationId, id, scope);
    if (row.kind !== 'proforma') throw new BadRequestException('Only a proforma invoice can be accepted');
    if (row.status === 'accepted') return this.get(organizationId, id, scope);
    if (!['approved', 'sent', 'viewed'].includes(row.status)) {
      throw new BadRequestException('Generate and send the PI before marking it accepted');
    }
    let poKey: string | null = null;
    if (dto.poFileData) {
      const b64 = String(dto.poFileData).split(';base64,').pop() || '';
      const buf = Buffer.from(b64, 'base64');
      if (!buf.length || buf.length > 15 * 1024 * 1024) throw new BadRequestException('PO file must be under 15 MB');
      const mime = clip(dto.poMimeType, 100) || 'application/pdf';
      const key = this.storage.buildObjectKey(
        'ops',
        organizationId,
        'proforma-po',
        this.storage.buildUniqueFileName(dto.poFileName || 'po.pdf', mime),
      );
      const up = await this.storage.uploadBuffer(key, buf, mime);
      poKey = up.key || key;
    }
    await this.markAccepted(row, {
      via: poKey ? 'po_upload' : dto.via || 'agent',
      name: clip(dto.name, 255) || null,
      note: clip(dto.note, 1000),
      actorId: scope.userId,
      poKey,
    });
    return this.get(organizationId, id, scope);
  }

  /** Meta Conversions API: an ad lead's PI was sent / accepted / paid, send the event within minutes. */
  private capiSignal(row: { organizationId: string; leadId: string | null; kind?: string | null }, reason: MetaCapiSignalReason) {
    if (!row.leadId || (row.kind && row.kind !== 'proforma')) return;
    const signal: MetaCapiSignalEvent = { organizationId: row.organizationId, leadId: row.leadId, reason };
    this.events?.emit(META_CAPI_SIGNAL_EVENT, signal);
  }

  private async markAccepted(
    row: ProformaRow,
    a: { via: string; name: string | null; note?: string; actorId: string | null; poKey?: string | null },
  ) {
    await this.db.db
      .update(proformaInvoices)
      .set({
        status: 'accepted',
        acceptedAt: new Date(),
        acceptedVia: a.via,
        acceptedByName: a.name,
        ...(a.poKey ? { poKey: a.poKey } : {}),
        statusNote: a.note || null,
        updatedAt: new Date(),
      })
      .where(eq(proformaInvoices.id, row.id));
    const fresh = { ...row, status: 'accepted' as const };
    this.capiSignal(row, 'proforma_accepted');
    void this.domainEvents?.proformaAccepted({ organizationId: row.organizationId, proformaId: row.id, leadId: row.leadId, via: a.via, actorId: a.actorId });
    await this.leadNote(row, `PI ${row.number} accepted${a.name ? ` by ${a.name}` : ''} (${a.via === 'link' ? 'buyer link' : a.via === 'po_upload' ? 'PO uploaded' : 'marked by agent'}).`, a.actorId);
    const chainNote = await this.startChain(fresh).catch((e: Error) => {
      this.logger.warn(`PI ${row.id} chain start failed: ${e.message}`);
      return `Chain not started: ${e.message.split('\n')[0].slice(0, 200)}`;
    });
    if (chainNote) {
      await this.db.db
        .update(proformaInvoices)
        .set({ statusNote: [a.note, chainNote].filter(Boolean).join(' · ') })
        .where(eq(proformaInvoices.id, row.id));
    }
    // The template's own "on accept" stage wins; without one the org's stage rules decide.
    const onAcceptStageId = row.snapshot?.template?.onAcceptStageId;
    if (onAcceptStageId) await this.moveLeadStage(fresh, onAcceptStageId, `PI ${row.number} accepted`, a.actorId);
    else await this.progressLead(row, 'artifact_accepted');
    const notify = new Set([row.createdBy].filter((x): x is string => !!x));
    if (row.leadId) {
      const [l] = await this.db.db.select({ a: leads.assignedUserId }).from(leads).where(eq(leads.id, row.leadId));
      if (l?.a) notify.add(l.a);
    }
    for (const u of notify) {
      if (u === a.actorId) continue;
      await this.notifications
        .createNotification(row.organizationId, u, 'PI accepted', `${row.data.buyer?.name || 'Buyer'} accepted PI ${row.number}.`, 'workflow_alert', { proformaId: row.id, leadId: row.leadId })
        .catch(() => undefined);
    }
  }

  private async leadNote(row: ProformaRow, content: string, userId: string | null) {
    if (!row.leadId) return;
    try {
      await this.db.db.insert(leadNotes).values({
        organizationId: row.organizationId,
        leadId: row.leadId,
        content,
        createdById: userId,
      });
    } catch (e: any) {
      this.logger.warn(`PI lead note failed: ${e.message}`);
    }
  }

  /**
   * Start the template's FMS chain by submitting its start form with PI values.
   * Returns a note when it could not start (missing fields, chain off), null when started.
   */
  private async startChain(row: ProformaRow): Promise<string | null> {
    const cfg = row.snapshot?.template;
    const chainId = cfg?.acceptanceChainId;
    if (!chainId) return null;
    const [chain] = await this.db.db
      .select({
        active: processTemplates.active,
        startFormId: processTemplates.startFormId,
        subjectKeyField: processTemplates.subjectKeyField,
      })
      .from(processTemplates)
      .where(and(eq(processTemplates.organizationId, row.organizationId), eq(processTemplates.id, chainId), isNull(processTemplates.deletedAt)));
    if (!chain || !chain.active || !chain.startFormId) return 'Chain not started: chain is off or has no start form';
    const [form] = await this.db.db
      .select({ fields: opsForms.fields })
      .from(opsForms)
      .where(eq(opsForms.id, chain.startFormId));
    if (!form) return 'Chain not started: start form missing';
    const lead = row.leadId
      ? (await this.db.db.select().from(leads).where(eq(leads.id, row.leadId)))[0]
      : undefined;
    const totals = row.totals as ProformaTotals | null;
    const values: ChainValues = {
      number: row.number,
      buyerName: row.data.buyer?.name || null,
      buyerPhone: row.data.buyer?.phone || lead?.phone || null,
      buyerGstin: row.data.buyer?.gstin || null,
      grandTotal: num(row.grandTotal),
      advanceAmount: this.advanceAmount(row),
      currency: row.currency,
      itemsSummary: row.data.items.map((i) => `${i.description} – ${i.qty} ${i.unit} @ ${i.rate}`).join('\n'),
      totalQty: totals?.totalQty ?? null,
      poRef: row.data.poRef || null,
      leadName: lead?.name || null,
    };
    const { payload, missing } = buildChainPayload(form.fields || [], cfg.chainFieldMap, values, chain.subjectKeyField);
    if (missing.length) return `Chain not started: start form needs ${missing.join(', ')} (map them in the PI template)`;
    // The submitter is whoever made the PI (must be in the form's audience); else the lead owner.
    const actor = row.createdBy || lead?.assignedUserId;
    if (!actor) return 'Chain not started: no user to submit the start form';
    const sub: any = await this.opsForms.submitForm(row.organizationId, actor, chain.startFormId, {
      payload,
      clientSubmissionId: `pi-${row.id.replace(/-/g, '')}`.slice(0, 64),
    } as any);
    if (sub?.id) {
      await this.db.db
        .update(proformaInvoices)
        .set({ chainSubmissionId: sub.id })
        .where(eq(proformaInvoices.id, row.id));
    }
    return null;
  }

  async reject(organizationId: string, id: string, scope: RequestScope, reason?: string) {
    const row = await this.load(organizationId, id, scope);
    if (!['sent', 'viewed', 'approved'].includes(row.status)) throw new BadRequestException('Only a sent PI can be marked rejected');
    await this.db.db
      .update(proformaInvoices)
      .set({ status: 'rejected', statusNote: clip(reason, 1000) || null, updatedAt: new Date() })
      .where(eq(proformaInvoices.id, id));
    await this.progressLead(row, 'artifact_rejected');
    return this.get(organizationId, id, scope);
  }

  async cancel(organizationId: string, id: string, scope: RequestScope, reason?: string) {
    if (!this.isAdmin(scope)) throw new ForbiddenException('Only owner or admin can cancel a PI');
    const row = await this.load(organizationId, id, scope);
    if (['cancelled', 'revised'].includes(row.status)) return this.get(organizationId, id, scope);
    await this.db.db
      .update(proformaInvoices)
      .set({ status: 'cancelled', statusNote: clip(reason, 1000) || null, updatedAt: new Date() })
      .where(eq(proformaInvoices.id, id));
    return this.get(organizationId, id, scope);
  }

  /** New editable version; the old one is kept as "revised". Number becomes <base>-R<n>. */
  async revise(organizationId: string, id: string, scope: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    if (EDITABLE.includes(row.status)) throw new BadRequestException('This PI is still editable; change it directly');
    if (row.status === 'revised') throw new BadRequestException('A newer version already exists');
    const [next] = await this.db.db.transaction(async (tx) => {
      await tx
        .update(proformaInvoices)
        .set({ status: 'revised', updatedAt: new Date() })
        .where(eq(proformaInvoices.id, id));
      return tx
        .insert(proformaInvoices)
        .values({
          organizationId,
          leadId: row.leadId,
          templateId: row.templateId,
          kind: row.kind,
          sourceProformaId: row.sourceProformaId,
          status: 'draft',
          version: row.version + 1,
          parentId: row.id,
          currency: row.currency,
          data: row.data,
          totals: row.totals,
          grandTotal: row.grandTotal,
          receivedTotal: row.receivedTotal,
          createdBy: scope.userId,
        })
        .returning();
    });
    // Payments follow the newest version.
    await this.db.db
      .update(proformaPayments)
      .set({ proformaId: next.id })
      .where(and(eq(proformaPayments.proformaId, row.id), isNull(proformaPayments.deletedAt)));
    return this.get(organizationId, next.id, scope);
  }

  // ---------- payments ----------

  async addPayment(
    organizationId: string,
    id: string,
    scope: RequestScope,
    dto: { amount: number; receivedOn?: string; mode?: string; reference?: string; note?: string },
  ) {
    const row = await this.load(organizationId, id, scope);
    if (row.kind !== 'proforma') throw new BadRequestException('Payments go on the proforma invoice');
    if (['draft', 'pending_approval', 'cancelled', 'revised'].includes(row.status)) {
      throw new BadRequestException('Payments can be added once the PI is generated');
    }
    const amount = round2(num(dto.amount));
    if (!(amount > 0)) throw new BadRequestException('Amount must be more than 0');
    const receivedOn = /^\d{4}-\d{2}-\d{2}$/.test(dto.receivedOn || '') ? dto.receivedOn! : todayIst();
    const mode = ['bank', 'upi', 'cash', 'cheque', 'tt', 'other'].includes(String(dto.mode)) ? String(dto.mode) : 'bank';
    await this.db.db.insert(proformaPayments).values({
      organizationId,
      proformaId: id,
      amount: String(amount),
      receivedOn,
      mode,
      reference: clip(dto.reference, 255) || null,
      note: clip(dto.note, 1000) || null,
      createdBy: scope.userId,
    });
    await this.afterPayment(row, scope.userId, true);
    await this.leadNote(row, `Payment ${formatMoney(amount, row.currency)} received against PI ${row.number} (${mode}${dto.reference ? `, ${clip(dto.reference, 80)}` : ''}).`, scope.userId);
    return this.get(organizationId, id, scope);
  }

  async deletePayment(organizationId: string, id: string, paymentId: string, scope: RequestScope) {
    if (!this.isAdmin(scope)) throw new ForbiddenException('Only owner or admin can delete a payment');
    await this.load(organizationId, id, scope);
    const [p] = await this.db.db
      .update(proformaPayments)
      .set({ deletedAt: new Date() })
      .where(and(eq(proformaPayments.id, paymentId), eq(proformaPayments.proformaId, id), isNull(proformaPayments.deletedAt)))
      .returning({ id: proformaPayments.id });
    if (!p) throw new NotFoundException('Payment not found');
    await this.recomputeReceived(id);
    return this.get(organizationId, id, scope);
  }

  private async recomputeReceived(id: string) {
    await this.db.db.execute(sql`
      UPDATE proforma_invoices SET received_total = COALESCE((
        SELECT SUM(amount) FROM proforma_payments WHERE proforma_id = ${id} AND deleted_at IS NULL
      ), 0), updated_at = now() WHERE id = ${id}`);
  }

  /**
   * After money comes in: update received, and when the PI just became fully paid move the lead
   * (onPaidStageId) and, if set, fill the linked FMS payment form for this order.
   */
  private async afterPayment(before: ProformaRow, actorId: string | null, fillForm: boolean) {
    const wasPaid = num(before.receivedTotal) >= num(before.grandTotal) && num(before.grandTotal) > 0;
    await this.recomputeReceived(before.id);
    const [now] = await this.db.db.select().from(proformaInvoices).where(eq(proformaInvoices.id, before.id));
    this.capiSignal(before, 'payment_added');
    if (!now || wasPaid || num(now.grandTotal) <= 0 || num(now.receivedTotal) < num(now.grandTotal)) return;
    const cfg = now.snapshot?.template;
    await this.moveLeadStage(now, cfg?.onPaidStageId, `PI ${now.number} fully paid`, actorId);
    const sync = cfg?.paymentSync;
    if (!fillForm || !sync?.formId || !sync.orderField || !actorId) return;
    const [last] = await this.db.db
      .select({ reference: proformaPayments.reference })
      .from(proformaPayments)
      .where(and(eq(proformaPayments.proformaId, now.id), isNull(proformaPayments.deletedAt)))
      .orderBy(desc(proformaPayments.createdAt))
      .limit(1);
    const payload: Record<string, unknown> = { [sync.orderField]: now.number };
    if (sync.statusField && sync.paidValue) payload[sync.statusField] = sync.paidValue;
    if (sync.amountField) payload[sync.amountField] = num(now.receivedTotal);
    if (sync.utrField && last?.reference) payload[sync.utrField] = last.reference;
    try {
      await this.opsForms.submitForm(now.organizationId, actorId, sync.formId, {
        payload,
        clientSubmissionId: `pipay-${now.id.replace(/-/g, '')}`.slice(0, 64),
      } as any);
    } catch (e: any) {
      this.logger.warn(`PI ${now.id} payment form fill failed: ${e.message}`);
      await this.db.db
        .update(proformaInvoices)
        .set({ statusNote: `Payment form not filled: ${String(e.message).split('\n')[0].slice(0, 200)}` })
        .where(eq(proformaInvoices.id, now.id));
    }
  }

  /** Money typed into a template's linked payment form is added to that order's PI. */
  @OnEvent(OPS_SUBMISSION_CREATED_EVENT, { async: true })
  async onPaymentFormSubmitted(e: OpsSubmissionEvent) {
    try {
      const tpls = await this.db.db
        .select({ config: documentTemplates.config })
        .from(documentTemplates)
        .where(
          and(
            eq(documentTemplates.organizationId, e.organizationId),
            sql`${documentTemplates.config}->'paymentSync'->>'formId' = ${e.formId}`,
          ),
        );
      const sync = tpls[0]?.config.paymentSync;
      if (!sync?.amountField) return;
      const [sub] = await this.db.db
        .select({ payload: opsFormSubmissions.payload, clientSubmissionId: opsFormSubmissions.clientSubmissionId })
        .from(opsFormSubmissions)
        .where(eq(opsFormSubmissions.id, e.submissionId));
      if (!sub || String(sub.clientSubmissionId || '').startsWith('pipay-')) return;
      const order = clip(this.answer(sub.payload, sync.orderField), 80);
      const amount = round2(num(this.answer(sub.payload, sync.amountField)));
      if (!order || !(amount > 0)) return;
      const [pi] = await this.db.db
        .select()
        .from(proformaInvoices)
        .where(
          and(
            eq(proformaInvoices.organizationId, e.organizationId),
            eq(proformaInvoices.number, order),
            eq(proformaInvoices.kind, 'proforma'),
            isNull(proformaInvoices.deletedAt),
            inArray(proformaInvoices.status, ['approved', 'sent', 'viewed', 'accepted', 'expired'] as any),
          ),
        )
        .limit(1);
      if (!pi) return;
      const utr = sync.utrField ? clip(this.answer(sub.payload, sync.utrField), 255) : '';
      await this.db.db.insert(proformaPayments).values({
        organizationId: e.organizationId,
        proformaId: pi.id,
        amount: String(amount),
        receivedOn: todayIst(),
        mode: 'bank',
        reference: utr || null,
        note: 'From FMS payment form',
        createdBy: e.actorId,
      });
      await this.afterPayment(pi, e.actorId, false);
      await this.leadNote(pi, `Payment ${formatMoney(amount, pi.currency)} against PI ${pi.number} entered in the FMS payment form.`, e.actorId);
    } catch (err: any) {
      this.logger.warn(`PI payment form sync failed: ${err.message}`);
    }
  }

  /**
   * A packing-list source form got an entry (WhatsApp group photo, app, web): when its packing
   * template says autoCreate, make that PI's packing list draft with the entry's rows.
   */
  @OnEvent(OPS_SUBMISSION_CREATED_EVENT, { async: true })
  async onPackingSourceSubmitted(e: OpsSubmissionEvent) {
    try {
      const tpls = await this.db.db
        .select({ id: documentTemplates.id, config: documentTemplates.config })
        .from(documentTemplates)
        .where(
          and(
            eq(documentTemplates.organizationId, e.organizationId),
            eq(documentTemplates.kind, 'packing_list'),
            eq(documentTemplates.isActive, true),
            sql`${documentTemplates.config}->'packing'->'source'->>'formId' = ${e.formId}`,
            sql`(${documentTemplates.config}->'packing'->'source'->>'autoCreate')::boolean IS TRUE`,
          ),
        );
      const tpl = tpls[0];
      const src = tpl?.config.packing?.source;
      if (!tpl || !src?.piField) return;
      const [sub] = await this.db.db
        .select({ payload: opsFormSubmissions.payload })
        .from(opsFormSubmissions)
        .where(eq(opsFormSubmissions.id, e.submissionId));
      const piNumber = clip(this.answer(sub?.payload, src.piField), 80);
      if (!piNumber) return;
      const pi = await this.findProformaByNumber(e.organizationId, piNumber);
      const notifyTo = new Set([pi?.createdBy, e.actorId].filter((x): x is string => !!x));
      if (!pi) {
        for (const u of notifyTo) {
          await this.notifications
            .createNotification(e.organizationId, u, 'Packing list not made', `No PI found with number "${piNumber}" for the packing entry. Check the PI number.`, 'workflow_alert', { kind: 'packing_auto_failed', submissionId: e.submissionId })
            .catch(() => undefined);
        }
        return;
      }
      // Runs as the org's automation (the entry's sender may not own the lead).
      const actor: RequestScope = { userId: e.actorId || pi.createdBy || '', role: 'admin' };
      const draft = await this.createPackingList(e.organizationId, actor, { proformaId: pi.id, templateId: tpl.id });
      const done = await this.importPackingRows(e.organizationId, draft.id, actor, [e.submissionId]);
      const pcs = (done.totals as PackingTotals | null)?.pieces ?? 0;
      await this.leadNote(pi, `Packing list draft made for PI ${pi.number} from a production entry (${pcs} pcs).`, e.actorId);
      for (const u of notifyTo) {
        await this.notifications
          .createNotification(e.organizationId, u, 'Packing list ready', `Packing list draft for PI ${pi.number}: ${pcs} pcs. Check and generate it.`, 'workflow_alert', { kind: 'packing_auto', proformaId: draft.id, leadId: pi.leadId })
          .catch(() => undefined);
      }
    } catch (err: any) {
      this.logger.warn(`Packing list auto-create failed: ${err.message}`);
    }
  }

  /** The PI a typed number points to: the full number, or its last part ("0012"). Newest version wins. */
  async findProformaByNumber(organizationId: string, value: string) {
    const v = clip(value, 80);
    if (!v) return null;
    const [pi] = await this.db.db
      .select()
      .from(proformaInvoices)
      .where(
        and(
          eq(proformaInvoices.organizationId, organizationId),
          eq(proformaInvoices.kind, 'proforma'),
          isNull(proformaInvoices.deletedAt),
          ne(proformaInvoices.status, 'revised'),
          sql`${proformaInvoices.number} IS NOT NULL`,
          sql`(${proformaInvoices.number} = ${v} OR ${proformaInvoices.number} ILIKE ${'%' + v} OR ${proformaInvoices.number} ILIKE ${'%' + v + '-R%'})`,
        ),
      )
      .orderBy(desc(proformaInvoices.createdAt))
      .limit(1);
    return pi || null;
  }

  /**
   * The packing list format a WhatsApp group fills (null = the org's first active one): its units and
   * extra columns, so the AI reads rows the way that format measures them.
   */
  async packingFormatFor(organizationId: string, templateId: string | null | undefined) {
    const rows = await this.db.db
      .select({ id: documentTemplates.id, name: documentTemplates.name, config: documentTemplates.config })
      .from(documentTemplates)
      .where(
        and(
          eq(documentTemplates.organizationId, organizationId),
          eq(documentTemplates.kind, 'packing_list'),
          eq(documentTemplates.isActive, true),
          ...(templateId ? [eq(documentTemplates.id, templateId)] : []),
        ),
      )
      .orderBy(asc(documentTemplates.createdAt))
      .limit(1);
    const t = rows[0];
    if (!t) return null;
    const units = packingUnitsFor({}, t.config.packing);
    return { id: t.id, name: t.name, units, columns: t.config.packing?.columns || [] };
  }

  /**
   * Rows read from a WhatsApp group photo / text. With a PI number: a packing list of that PI; without
   * one: a packing list of its own (no PI, no lead). appendToId adds the rows to that open draft
   * (several photos of one list). makePdf gives it its number and PDF right away.
   */
  async packingFromGroup(
    organizationId: string,
    input: {
      templateId: string;
      piNumber?: string | null;
      rows: Array<Omit<PackingRow, 'id'>>;
      header?: Record<string, string>;
      buyerName?: string;
      /** Customer phone read from the sheet / caption: links the list to that lead. */
      customerPhone?: string | null;
      /** Length unit the sheet is written in (inch / cm / mm …): a new list measures in it; rows added to an open list are converted to that list's units. */
      sheetUnit?: string | null;
      senderUserId: string | null;
      appendToId?: string | null;
      makePdf?: boolean;
    },
  ) {
    const pi = input.piNumber ? await this.findProformaByNumber(organizationId, input.piNumber) : null;
    if (input.piNumber && !pi) return { error: 'pi_not_found' as const };
    const actorId = input.senderUserId || pi?.createdBy || (await this.ownerId(organizationId));
    if (!actorId) throw new BadRequestException('No owner found for this organization');
    const actor: RequestScope = { userId: actorId, role: 'admin' };
    let target: ProformaRow | null = null;
    if (input.appendToId) {
      const [row] = await this.db.db
        .select()
        .from(proformaInvoices)
        .where(
          and(
            eq(proformaInvoices.organizationId, organizationId),
            eq(proformaInvoices.id, input.appendToId),
            pi ? eq(proformaInvoices.sourceProformaId, pi.id) : isNull(proformaInvoices.sourceProformaId),
            isNull(proformaInvoices.deletedAt),
          ),
        );
      if (row && EDITABLE.includes(row.status)) target = row;
    }
    const created = !target;
    const phone = input.customerPhone ? normalizePhoneNumber(input.customerPhone) : '';
    const lead = !pi && phone ? await this.findLeadByPhone(organizationId, phone) : null;
    // A new list measures in the unit the sheet is written in (cm sheet → cm → SQM), not the format's.
    const fmt = await this.packingFormatFor(organizationId, input.templateId);
    const sheetUnits = input.sheetUnit ? unitsForLength(input.sheetUnit, fmt?.units) : null;
    if (!target) {
      target = await this.createPackingList(organizationId, actor, {
        ...(pi ? { proformaId: pi.id } : lead ? { leadId: lead.id } : {}),
        templateId: input.templateId,
        data: {
          ...(!pi && (input.buyerName || lead || phone)
            ? {
                buyer: {
                  name: (lead ? lead.company || lead.name : '') || input.buyerName || '',
                  ...(phone ? { phone: lead?.phone || phone } : lead?.phone ? { phone: lead.phone } : {}),
                },
              }
            : {}),
          ...(input.header && Object.keys(input.header).length ? { packingHeader: input.header } : {}),
          ...(sheetUnits ? { packingUnits: sheetUnits } : {}),
        },
      });
    }
    const listUnits = packingUnitsFor(target.data, fmt?.units);
    const rows: PackingRow[] = convertPackingRows(input.rows, input.sheetUnit || listUnits.lengthUnit, listUnits.lengthUnit).map((r) => ({
      ...r,
      id: randomUUID(),
    }));
    let done = await this.update(organizationId, target.id, actor, {
      data: {
        ...target.data,
        packingHeader: { ...(input.header || {}), ...(target.data.packingHeader || {}) },
        packingRows: [...(target.data.packingRows || []), ...rows],
      },
    });
    let pdfError: string | null = null;
    if (input.makePdf) {
      try {
        done = await this.generate(organizationId, done.id, actor);
      } catch (err: any) {
        const r = err?.response;
        pdfError = Array.isArray(r?.errors) ? r.errors.slice(0, 3).join('; ') : String(r?.message || err?.message || 'error');
      }
    }
    const totals = done.totals as PackingTotals | null;
    const pcs = totals?.pieces ?? 0;
    const label = pi ? `for PI ${pi.number}` : `(no PI)`;
    if (created && pi) await this.leadNote(pi, `Packing list draft made for PI ${pi.number} from a WhatsApp group message (${pcs} pcs).`, input.senderUserId);
    if (created && lead) await this.leadNote(done as ProformaRow, `Packing list ${done.number || 'draft'} made from a WhatsApp group photo (${pcs} pcs).`, input.senderUserId);
    if (!done.pdfKey) {
      const to = new Set([pi?.createdBy, input.senderUserId].filter((x): x is string => !!x));
      for (const u of to) {
        await this.notifications
          .createNotification(organizationId, u, 'Packing list ready', `Packing list draft ${label}: ${pcs} pcs. Check and generate it.`, 'workflow_alert', { kind: 'packing_auto', proformaId: done.id, leadId: pi?.leadId ?? null })
          .catch(() => undefined);
      }
    }
    return {
      id: done.id,
      number: done.number as string | null,
      piNumber: (pi?.number as string | undefined) ?? null,
      created,
      added: rows.length,
      rows: (done.data.packingRows || []).length,
      pieces: pcs,
      net: totals?.net ?? 0,
      areaUnit: packingUnitsFor(done.data, fmt?.units).areaUnit,
      lengthUnit: packingUnitsFor(done.data, fmt?.units).lengthUnit,
      pdfKey: done.pdfKey || null,
      pdfFileName: done.pdfKey ? this.fileName(done as ProformaRow) : null,
      pdfError,
      customerName: lead ? lead.company || lead.name : null,
      customerPhone: phone || null,
    };
  }

  /** Newest lead (any stage, won ones too) whose phone ends with the same 10 digits. */
  private async findLeadByPhone(organizationId: string, phone: string) {
    const last10 = normalizePhoneNumber(phone).slice(-10);
    if (last10.length < 10) return null;
    const [lead] = await this.db.db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`,
        ),
      )
      .orderBy(desc(leads.updatedAt))
      .limit(1);
    return lead || null;
  }

  /**
   * Connect a packing list to its customer by phone: the lead with that number, or — when create is
   * true and none has it — a new lead. The buyer on the list becomes the lead's name, and
   * a list that already has its PDF gets a fresh PDF (same number) showing the customer.
   * found=false (nothing changed) = no lead has this number; ask before creating one.
   */
  async linkPackingCustomer(
    organizationId: string,
    id: string,
    scope: RequestScope,
    dto: { phone?: string; leadId?: string; name?: string; create?: boolean },
  ) {
    const row = await this.load(organizationId, id, scope);
    if (row.kind !== 'packing_list') throw new BadRequestException('Only packing lists can be linked to a customer');
    // From a chat: the chat's lead itself; else the lead with this phone.
    const chosen = dto.leadId ? await this.leadFor(organizationId, dto.leadId, scope) : null;
    const phone = chosen ? normalizePhoneNumber(chosen.phone || '') : normalizePhoneNumber(clip(dto.phone, 30) || '');
    if (!chosen && phone.replace(/\D/g, '').length < 10) throw new BadRequestException('Enter the customer phone number (10 digits or more)');
    let lead = chosen || (await this.findLeadByPhone(organizationId, phone));
    let createdLead = false;
    if (!lead) {
      if (!dto.create) return { found: false as const, phone };
      const name = clip(dto.name, 120) || row.data.buyer?.name || phone;
      const made = await this.leadsService.create(organizationId, scope.userId, { name, phone, source: 'manual' }, scope);
      lead = (await this.findLeadByPhone(organizationId, phone)) || (made as any);
      createdLead = true;
    }
    if (!lead) throw new BadRequestException('Could not create the lead');
    // By phone it links to anyone's lead (only its name is shown back); a chat's lead was checked above.
    const buyer = {
      ...(row.data.buyer || { name: '' }),
      name: lead.company || lead.name || row.data.buyer?.name || '',
      phone: lead.phone || phone,
    };
    await this.db.db
      .update(proformaInvoices)
      .set({ leadId: lead.id, data: { ...row.data, buyer }, updatedAt: new Date() })
      .where(eq(proformaInvoices.id, id));
    await this.leadNote({ ...row, leadId: lead.id } as ProformaRow, `Packing list ${row.number || 'draft'} linked to this lead.`, scope.userId);
    if (row.pdfKey && EDITABLE.includes(row.status)) {
      await this.generate(organizationId, id, scope).catch((err) => this.logger.warn(`packing PDF refresh failed: ${err?.message || err}`));
    }
    return { found: true as const, createdLead, leadId: lead.id, leadName: lead.company || lead.name, proforma: await this.get(organizationId, id, scope) };
  }

  private async ownerId(organizationId: string): Promise<string | null> {
    const res = await this.db.db.execute(sql`
      SELECT user_id FROM organization_memberships
      WHERE organization_id = ${organizationId} AND role IN ('owner', 'admin')
      ORDER BY (role = 'owner') DESC, created_at ASC LIMIT 1`);
    const r = ((res as any).rows ?? res)[0];
    return r?.user_id ?? null;
  }

  /** PIs out with the buyer whose validity ends within the template's reminder window. */
  async remindExpiring() {
    const today = todayIst();
    const rows = await this.db.db
      .select()
      .from(proformaInvoices)
      .where(
        and(
          isNull(proformaInvoices.deletedAt),
          eq(proformaInvoices.kind, 'proforma'),
          inArray(proformaInvoices.status, ['sent', 'viewed']),
          sql`${proformaInvoices.validUntil} >= ${today}`,
          sql`${proformaInvoices.validUntil} <= (${today}::date + 30)`,
        ),
      )
      .limit(500);
    let sent = 0;
    for (const r of rows) {
      const days = num(r.snapshot?.template?.reminderDaysBefore ?? 1);
      if (days <= 0 || !r.validUntil || r.validUntil > addDaysIso(today, days)) continue;
      const [already] = await this.db.db
        .select({ id: notificationsTable.id })
        .from(notificationsTable)
        .where(
          and(
            eq(notificationsTable.organizationId, r.organizationId),
            sql`${notificationsTable.metadata}->>'kind' = 'proforma_expiring'`,
            sql`${notificationsTable.metadata}->>'proformaId' = ${r.id}`,
          ),
        )
        .limit(1);
      if (already) continue;
      const to = new Set([r.createdBy].filter((x): x is string => !!x));
      if (r.leadId) {
        const [l] = await this.db.db.select({ a: leads.assignedUserId }).from(leads).where(eq(leads.id, r.leadId));
        if (l?.a) to.add(l.a);
      }
      for (const u of to) {
        await this.notifications
          .createNotification(
            r.organizationId,
            u,
            'PI validity ending',
            `PI ${r.number} for ${r.data.buyer?.name || 'the buyer'} is valid till ${r.validUntil}. Follow up or make a new version.`,
            'task_due',
            { proformaId: r.id, leadId: r.leadId, kind: 'proforma_expiring' },
          )
          .catch(() => undefined);
      }
      sent++;
    }
    return { checked: rows.length, reminded: sent };
  }

  /** Counts and money for a date range (agents: their own leads), for the report tab and MCP. */
  async report(organizationId: string, scope: RequestScope, from?: string, to?: string) {
    const start = /^\d{4}-\d{2}-\d{2}$/.test(from || '') ? from! : `${todayIst().slice(0, 8)}01`;
    const end = /^\d{4}-\d{2}-\d{2}$/.test(to || '') ? to! : todayIst();
    const team = await resolveTeamDataScope(this.db.db, organizationId, scope);
    const scoped = team.unrestricted
      ? sql``
      : sql`AND (p.lead_id IN (SELECT id FROM leads WHERE organization_id = ${organizationId} ${assignedUserSqlAnd(sql`assigned_user_id`, team)}) OR p.created_by = ${scope.userId})`;
    const res = await this.db.db.execute(sql`
      SELECT p.status, p.created_by AS "userId", COALESCE(u.name, u.email, '') AS name,
             p.snapshot->'seller'->>'companyName' AS "firmName",
             p.grand_total::float AS total, p.received_total::float AS received,
             (p.sent_at IS NOT NULL OR p.status IN ('sent', 'viewed', 'accepted', 'rejected', 'expired')) AS sent
        FROM proforma_invoices p LEFT JOIN users u ON u.id = p.created_by
       WHERE p.organization_id = ${organizationId} AND p.deleted_at IS NULL AND p.kind = 'proforma'
         AND p.status <> 'revised'
         AND (p.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${start}::date AND ${end}::date
         ${scoped}`);
    const rows = ((res as any).rows ?? res) as {
      status: string; userId: string | null; name: string; firmName: string | null; total: number; received: number; sent: boolean;
    }[];
    const t = { count: 0, sent: 0, accepted: 0, rejected: 0, pendingApproval: 0, value: 0, acceptedValue: 0, received: 0, balance: 0, conversionPct: 0 };
    const byStatus = new Map<string, { status: string; count: number; value: number }>();
    const byAgent = new Map<string, { userId: string | null; name: string; count: number; sent: number; accepted: number; value: number; acceptedValue: number; received: number }>();
    const byFirm = new Map<string, { firmName: string; count: number; value: number; acceptedValue: number }>();
    for (const r of rows) {
      const acc = r.status === 'accepted';
      t.count++;
      if (r.sent) t.sent++;
      if (acc) t.accepted++;
      if (r.status === 'rejected') t.rejected++;
      if (r.status === 'pending_approval') t.pendingApproval++;
      t.value += num(r.total);
      if (acc) t.acceptedValue += num(r.total);
      t.received += num(r.received);
      if (acc) t.balance += Math.max(0, num(r.total) - num(r.received));
      const st = byStatus.get(r.status) || { status: r.status, count: 0, value: 0 };
      st.count++;
      st.value += num(r.total);
      byStatus.set(r.status, st);
      const ak = r.userId || '-';
      const ag = byAgent.get(ak) || { userId: r.userId, name: r.name || '-', count: 0, sent: 0, accepted: 0, value: 0, acceptedValue: 0, received: 0 };
      ag.count++;
      if (r.sent) ag.sent++;
      if (acc) {
        ag.accepted++;
        ag.acceptedValue += num(r.total);
      }
      ag.value += num(r.total);
      ag.received += num(r.received);
      byAgent.set(ak, ag);
      const fk = r.firmName || '-';
      const f = byFirm.get(fk) || { firmName: fk, count: 0, value: 0, acceptedValue: 0 };
      f.count++;
      f.value += num(r.total);
      if (acc) f.acceptedValue += num(r.total);
      byFirm.set(fk, f);
    }
    t.conversionPct = t.sent ? round2((t.accepted / t.sent) * 100) : 0;
    const money = <T extends Record<string, any>>(o: T) =>
      Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? round2(v) : v])) as T;
    return {
      from: start,
      to: end,
      totals: money(t),
      byStatus: [...byStatus.values()].map(money).sort((a, b) => b.count - a.count),
      byAgent: [...byAgent.values()].map(money).sort((a, b) => b.value - a.value),
      byFirm: [...byFirm.values()].map(money).sort((a, b) => b.value - a.value),
    };
  }

  // ---------- packing list ----------

  /** Value of a form answer: lookups store {value}, numbers may carry a unit sibling. */
  private answer(obj: any, key?: string | null): unknown {
    if (!key || !obj || typeof obj !== 'object') return undefined;
    const v = obj[key];
    if (v && typeof v === 'object' && !Array.isArray(v)) return (v as any).value ?? (v as any).label ?? undefined;
    return v;
  }

  /** Rows a production entry gives (one, or one per repeat-group item). */
  private sourceRows(payload: any, src: NonNullable<NonNullable<DocumentTemplateConfig['packing']>['source']>) {
    const group = src.rowsKey ? payload?.[src.rowsKey] : null;
    // Subform rows are saved as {submissionId, payload}; repeat groups as plain objects.
    const items: any[] = Array.isArray(group) && group.length
      ? group.map((g: any) => (g && typeof g === 'object' && g.payload && typeof g.payload === 'object' ? g.payload : g))
      : [payload];
    return items.map((item, i) => {
      const pick = (k?: string | null) => this.answer(item, k) ?? this.answer(payload, k);
      const extra: Record<string, string> = {};
      for (const [col, field] of Object.entries(src.columnMap || {})) {
        const v = pick(field);
        if (v !== undefined && v !== null && v !== '') extra[col] = textOf(v);
      }
      return {
        rowIndex: i,
        lot: clip(pick(src.lotField), 60),
        length: num(pick(src.lengthField)),
        width: num(pick(src.widthField)),
        pieces: Math.max(1, Math.round(num(pick(src.piecesField)) || 1)),
        less:
          num(pick(src.lessLengthField)) > 0 && num(pick(src.lessWidthField)) > 0
            ? [{ length: num(pick(src.lessLengthField)), width: num(pick(src.lessWidthField)) }]
            : [],
        extra,
        /** Unit the entry was measured in ('' = not asked / unknown). */
        unit: lengthUnitOf(pick(src.unitField)),
      };
    });
  }

  private async packingContext(organizationId: string, id: string, scope?: RequestScope) {
    const row = await this.load(organizationId, id, scope);
    if (row.kind !== 'packing_list') throw new BadRequestException('Open a packing list');
    const template = await this.resolveTemplate(organizationId, row.templateId || undefined, 'packing_list');
    const src = template.config.packing?.source;
    return { row, template, src };
  }

  /** Production entries a packing list can pull rows from (newest first; q = lot / text). */
  async packingSource(organizationId: string, id: string, scope: RequestScope, q?: string) {
    const { row, src } = await this.packingContext(organizationId, id, scope);
    const mode = src?.mode || 'manual';
    if (mode === 'manual' || !src?.formId) return { mode, formName: null, items: [] };
    const [form] = await this.db.db
      .select({ name: opsForms.name })
      .from(opsForms)
      .where(and(eq(opsForms.organizationId, organizationId), eq(opsForms.id, src.formId)));
    const term = clip(q, 80);
    const subs = await this.db.db
      .select({ id: opsFormSubmissions.id, payload: opsFormSubmissions.payload, createdAt: opsFormSubmissions.createdAt })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, organizationId),
          eq(opsFormSubmissions.formId, src.formId),
          isNull(opsFormSubmissions.deletedAt),
          term ? sql`${opsFormSubmissions.payload}::text ILIKE ${'%' + term + '%'}` : undefined,
        ),
      )
      .orderBy(desc(opsFormSubmissions.createdAt))
      .limit(200);
    const used = new Set((row.data.packingRows || []).map((r) => r.sourceSubmissionId).filter(Boolean));
    const items = subs.flatMap((sub) =>
      this.sourceRows(sub.payload, src).map((r) => ({
        submissionId: sub.id,
        ...r,
        date: sub.createdAt,
        used: used.has(sub.id),
      })),
    );
    return { mode, formName: form?.name || null, items };
  }

  /** Add the rows of these production entries to a packing list (then edit as usual). */
  async importPackingRows(organizationId: string, id: string, scope: RequestScope, submissionIds: string[]) {
    const { row, src, template } = await this.packingContext(organizationId, id, scope);
    if (!src?.formId || src.mode === 'manual') throw new BadRequestException('This packing list format takes rows by hand only');
    if (!EDITABLE.includes(row.status)) throw new BadRequestException('This packing list was already sent. Make a new version to change it.');
    const ids = [...new Set((submissionIds || []).filter((x) => typeof x === 'string'))].slice(0, 200);
    if (!ids.length) throw new BadRequestException('Pick at least one entry');
    const subs = await this.db.db
      .select({ id: opsFormSubmissions.id, payload: opsFormSubmissions.payload })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, organizationId),
          eq(opsFormSubmissions.formId, src.formId),
          inArray(opsFormSubmissions.id, ids),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    const read = subs.flatMap((sub) => this.sourceRows(sub.payload, src).map((r) => ({ ...r, sourceSubmissionId: sub.id })));
    // Units come from the entry (its unit question): an empty list takes the first entry's unit,
    // rows in another unit are converted to the list's.
    const firstUnit = read.find((r) => r.unit)?.unit;
    const newUnits = !(row.data.packingRows || []).length && firstUnit ? unitsForLength(firstUnit, template.config.packing) : null;
    const listUnits = newUnits || packingUnitsFor(row.data, template.config.packing);
    const rows: PackingRow[] = read.map((r) => {
      const [m] = convertPackingRows([r], r.unit || listUnits.lengthUnit, listUnits.lengthUnit);
      return {
        id: randomUUID(),
        lot: r.lot,
        length: m.length,
        width: m.width,
        pieces: r.pieces,
        less: m.less || [],
        extra: r.extra,
        sourceSubmissionId: r.sourceSubmissionId,
      };
    });
    return this.update(organizationId, id, scope, {
      data: {
        ...row.data,
        ...(newUnits ? { packingUnits: newUnits } : {}),
        packingRows: [...(row.data.packingRows || []), ...rows],
      },
    });
  }

  async createPackingList(
    organizationId: string,
    scope: RequestScope,
    dto: { proformaId?: string; leadId?: string; templateId?: string; data?: Partial<ProformaData> },
  ) {
    let leadId = dto.leadId || null;
    let base: ProformaRow | null = null;
    if (dto.proformaId) {
      base = await this.load(organizationId, dto.proformaId, scope);
      if (base.kind !== 'proforma') throw new BadRequestException('Pick a proforma invoice');
      leadId = base.leadId;
    }
    // No lead and no PI = a packing list of its own.
    const lead = leadId ? await this.leadFor(organizationId, leadId, scope) : null;
    const template = await this.resolveTemplate(organizationId, dto.templateId, 'packing_list');
    const consignee = base?.data.blocks?.shipTo;
    const data = this.sanitizeData(
      {
        buyer: base
          ? {
              ...base.data.buyer,
              ...(consignee?.name ? { name: consignee.name } : {}),
              ...(consignee?.address ? { address: consignee.address } : {}),
            }
          : lead
            ? { name: lead.company || lead.name, phone: lead.phone || undefined }
            : { name: '' },
        firmId: base?.data.firmId || null,
        packingRows: [],
        packingHeader: {},
        ...(dto.data || {}),
      },
      template.config,
      'packing_list',
    );
    const totals = computePackingTotals(data.packingRows || [], packingUnitsFor(data, template.config.packing));
    const [row] = await this.db.db
      .insert(proformaInvoices)
      .values({
        organizationId,
        leadId,
        templateId: template.id,
        kind: 'packing_list',
        sourceProformaId: base?.id || null,
        status: 'draft',
        currency: template.config.currency,
        data,
        totals: totals as PackingTotals,
        createdBy: scope.userId,
      })
      .returning();
    return this.get(organizationId, row.id, scope);
  }
}
