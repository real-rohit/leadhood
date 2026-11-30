import { definedOnly } from '../../shared/utils/defined-only.util.js';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  documentTemplates,
  hsnMaster,
  orgDocumentSettings,
  orgHsnRates,
  proformaInvoices,
} from '../../core/database/schema/documents.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { processTemplates } from '../../core/database/schema/task_engine.js';
import { opsForms } from '../../core/database/schema/operations.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import type {
  DocumentKind,
  DocumentSettingsValue,
  DocumentTemplateConfig,
  OrgDocumentSettings,
  SellerFirm,
} from './document.types.js';
import {
  LEGACY_FIRM_ID,
  TEMPLATE_PRESETS,
  emptySettings,
  normalizeFirm,
  readOrgSettings,
  normalizeTemplateConfig,
  presetConfig,
  type TemplatePreset,
} from './document-presets.util.js';
import { CHAIN_TOKENS } from './proforma-chain.util.js';
import { validateGstin } from './proforma-calc.util.js';
import { extractHsnRows, readCsvRows, readXlsxRows } from './xlsx-lite.util.js';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

/** The GST portal's own HSN/SAC directory (Search HSN → "Download HSN Directory in Excel"). */
export const GST_HSN_DIRECTORY_URL = 'https://tutorial.gst.gov.in/downloads/HSN_SAC.xlsx';
export const GST_HSN_SEARCH_PAGE = 'https://services.gst.gov.in/services/searchhsnsac';
const HSN_REFRESH_DAYS = 30;
const HSN_CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class DocumentSettingsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DocumentSettingsService.name);
  private hsnTimer?: NodeJS.Timeout;
  private hsnRefreshing = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  /** Keeps the shared HSN list fresh from the GST portal: on boot when empty, then monthly. */
  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    const tick = () => {
      void this.refreshHsnIfStale().catch((e: Error) => this.logger.warn(`HSN auto refresh failed: ${e.message}`));
    };
    setTimeout(tick, 60_000).unref?.();
    this.hsnTimer = setInterval(tick, HSN_CHECK_EVERY_MS);
    this.hsnTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.hsnTimer) clearInterval(this.hsnTimer);
  }

  // ---------- Seller firms ----------

  /** All firms of the org (older single-seller rows read as one firm). */
  async getOrgSettings(organizationId: string): Promise<OrgDocumentSettings> {
    const [row] = await this.db.db
      .select({ value: orgDocumentSettings.value })
      .from(orgDocumentSettings)
      .where(eq(orgDocumentSettings.organizationId, organizationId));
    const org = readOrgSettings(row?.value);
    if (org.firms.length) return org;
    const [profile] = await this.db.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    return { firms: [{ ...emptySettings(profile?.name || ''), id: LEGACY_FIRM_ID }], defaultFirmId: LEGACY_FIRM_ID };
  }

  /** The firm a document prints under: asked one, else the org default, else the first. */
  async getFirm(organizationId: string, firmId?: string | null): Promise<SellerFirm> {
    const org = await this.getOrgSettings(organizationId);
    return (
      (firmId && org.firms.find((f) => f.id === firmId)) ||
      org.firms.find((f) => f.id === org.defaultFirmId) ||
      org.firms[0]
    );
  }

  private firmView(f: SellerFirm) {
    return {
      ...f,
      logoUrl: f.logoKey ? this.storage.getPublicUrl(f.logoKey) : null,
      gstinCheck: f.gstin ? validateGstin(f.gstin) : null,
      configured: !!(f.companyName && f.address),
    };
  }

  async getSettings(organizationId: string) {
    const org = await this.getOrgSettings(organizationId);
    const firms = org.firms.map((f) => this.firmView(f));
    return { firms, defaultFirmId: org.defaultFirmId, configured: firms.some((f) => f.configured) };
  }

  private async saveOrgSettings(organizationId: string, userId: string | null, value: OrgDocumentSettings) {
    for (const f of value.firms) {
      if (f.gstin && !validateGstin(f.gstin).valid) {
        throw new BadRequestException(`GSTIN ${f.gstin} (${f.companyName || 'firm'}) is not valid (format or check digit)`);
      }
    }
    const codes = value.firms.map((f) => f.code).filter(Boolean);
    if (new Set(codes).size !== codes.length) throw new BadRequestException('Two firms have the same short code');
    await this.db.db
      .insert(orgDocumentSettings)
      .values({ organizationId, value: value as any, updatedBy: userId, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: orgDocumentSettings.organizationId,
        set: { value: value as any, updatedBy: userId, updatedAt: new Date() },
      });
  }

  /**
   * Save firms. `firms` replaces the whole list (ids kept = same firm; a missing id = removed).
   * Without `firms`, the other fields change one firm (`firmId`, default: the default firm).
   */
  async updateSettings(
    organizationId: string,
    userId: string | null,
    input: Partial<DocumentSettingsValue> & { firms?: any[]; defaultFirmId?: string | null; firmId?: string | null; code?: string },
  ) {
    const org = await this.getOrgSettings(organizationId);
    let firms: SellerFirm[];
    if (Array.isArray(input.firms)) {
      if (!input.firms.length) throw new BadRequestException('Keep at least one firm');
      if (input.firms.length > 20) throw new BadRequestException('At most 20 firms');
      firms = input.firms.map((f) => normalizeFirm(f, org.firms.find((c) => c.id === f?.id)));
    } else {
      const target = (input.firmId && org.firms.find((f) => f.id === input.firmId)) || org.firms.find((f) => f.id === org.defaultFirmId) || org.firms[0];
      if (input.firmId && target.id !== input.firmId) throw new NotFoundException('Firm not found');
      firms = org.firms.map((f) => (f.id === target.id ? normalizeFirm(input, f) : f));
    }
    const wantedDefault = input.defaultFirmId !== undefined ? input.defaultFirmId : org.defaultFirmId;
    const defaultFirmId = firms.some((f) => f.id === wantedDefault) ? wantedDefault! : firms[0].id;
    await this.saveOrgSettings(organizationId, userId, { firms, defaultFirmId });
    return this.getSettings(organizationId);
  }

  /** Logo or signature image of one firm, stored once and printed inline on every PDF. */
  async uploadImage(
    organizationId: string,
    userId: string | null,
    dto: { kind: 'logo' | 'signature'; fileData: string; mimeType: string; fileName?: string; firmId?: string },
  ) {
    if (!IMAGE_TYPES.has(dto.mimeType)) throw new BadRequestException('Use a PNG, JPG or WEBP image');
    const b64 = String(dto.fileData || '').split(';base64,').pop() || '';
    const buffer = Buffer.from(b64, 'base64');
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) {
      throw new BadRequestException('Image must be under 2 MB');
    }
    // Signatures stay out of the public bucket.
    const key = this.storage.buildObjectKey(
      dto.kind === 'logo' ? 'products' : 'ops',
      organizationId,
      'documents',
      this.storage.buildUniqueFileName(dto.fileName || `${dto.kind}.png`, dto.mimeType),
    );
    const uploaded = await this.storage.uploadBuffer(key, buffer, dto.mimeType);
    return this.updateSettings(organizationId, userId, {
      firmId: dto.firmId || null,
      [dto.kind === 'logo' ? 'logoKey' : 'signatureKey']: uploaded.key || key,
    });
  }

  /** Image as a data: URI so the PDF never depends on a reachable URL. */
  async imageDataUri(key?: string | null): Promise<string | null> {
    if (!key) return null;
    try {
      const obj = await this.storage.readObject(key);
      let buf = obj?.buffer;
      if (!buf && obj?.path) buf = await (await import('fs/promises')).readFile(obj.path);
      if (!buf) return null;
      return `data:${obj!.mimeType || 'image/png'};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  // ---------- Templates ----------

  presets() {
    return TEMPLATE_PRESETS.map((p) => ({ ...p, config: presetConfig(p.key) }));
  }

  async listTemplates(organizationId: string, opts: { kind?: DocumentKind; activeOnly?: boolean } = {}) {
    return this.db.db
      .select()
      .from(documentTemplates)
      .where(
        and(
          eq(documentTemplates.organizationId, organizationId),
          opts.kind ? eq(documentTemplates.kind, opts.kind) : undefined,
          opts.activeOnly ? eq(documentTemplates.isActive, true) : undefined,
        ),
      )
      .orderBy(desc(documentTemplates.isDefault), asc(documentTemplates.createdAt));
  }

  async getTemplate(organizationId: string, id: string) {
    const [row] = await this.db.db
      .select()
      .from(documentTemplates)
      .where(and(eq(documentTemplates.organizationId, organizationId), eq(documentTemplates.id, id)));
    if (!row) throw new NotFoundException('Template not found');
    return row;
  }

  /** Default active template of a kind (first one if none is marked default). */
  async defaultTemplate(organizationId: string, kind: DocumentKind) {
    const rows = await this.listTemplates(organizationId, { kind, activeOnly: true });
    return rows[0] || null;
  }

  async createTemplate(
    organizationId: string,
    userId: string | null,
    dto: { name: string; preset?: TemplatePreset; kind?: DocumentKind; config?: Partial<DocumentTemplateConfig>; isDefault?: boolean },
  ) {
    const name = String(dto.name || '').trim();
    if (!name) throw new BadRequestException('Name is required');
    const preset = TEMPLATE_PRESETS.find((p) => p.key === dto.preset) || TEMPLATE_PRESETS[0];
    const kind: DocumentKind = dto.kind === 'packing_list' || preset.kind === 'packing_list' ? 'packing_list' : 'proforma';
    const config = normalizeTemplateConfig(dto.config, presetConfig(preset.key));
    await this.assertChain(organizationId, config.acceptanceChainId);
    const existing = await this.listTemplates(organizationId, { kind });
    const isDefault = dto.isDefault ?? existing.length === 0;
    return this.db.db.transaction(async (tx) => {
      if (isDefault) {
        await tx
          .update(documentTemplates)
          .set({ isDefault: false })
          .where(and(eq(documentTemplates.organizationId, organizationId), eq(documentTemplates.kind, kind)));
      }
      const [row] = await tx
        .insert(documentTemplates)
        .values({ organizationId, kind, name, isDefault, config, createdBy: userId })
        .returning();
      return row;
    });
  }

  async updateTemplate(
    organizationId: string,
    id: string,
    dto: { name?: string; config?: Partial<DocumentTemplateConfig>; isDefault?: boolean; isActive?: boolean },
  ) {
    const current = await this.getTemplate(organizationId, id);
    const config = dto.config ? normalizeTemplateConfig({ ...current.config, ...definedOnly(dto.config) }, current.config) : current.config;
    if (dto.config) await this.assertChain(organizationId, config.acceptanceChainId);
    return this.db.db.transaction(async (tx) => {
      if (dto.isDefault) {
        await tx
          .update(documentTemplates)
          .set({ isDefault: false })
          .where(and(eq(documentTemplates.organizationId, organizationId), eq(documentTemplates.kind, current.kind)));
      }
      const [row] = await tx
        .update(documentTemplates)
        .set({
          ...(dto.name !== undefined && dto.name.trim() ? { name: dto.name.trim().slice(0, 120) } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.config ? { config, version: current.version + 1 } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(documentTemplates.organizationId, organizationId), eq(documentTemplates.id, id)))
        .returning();
      return row;
    });
  }

  /** Templates already used by a PI are switched off, not deleted (old PIs keep their snapshot). */
  async deleteTemplate(organizationId: string, id: string) {
    await this.getTemplate(organizationId, id);
    const [used] = await this.db.db
      .select({ n: sql<number>`count(*)::int` })
      .from(proformaInvoices)
      .where(and(eq(proformaInvoices.organizationId, organizationId), eq(proformaInvoices.templateId, id)));
    if (used?.n) {
      await this.updateTemplate(organizationId, id, { isActive: false, isDefault: false });
      return { success: true, id, archived: true };
    }
    await this.db.db
      .delete(documentTemplates)
      .where(and(eq(documentTemplates.organizationId, organizationId), eq(documentTemplates.id, id)));
    return { success: true, id, archived: false };
  }

  // ---------- FMS chains (for "start on accept") ----------

  private async assertChain(organizationId: string, chainId?: string | null) {
    if (!chainId) return;
    const [row] = await this.db.db
      .select({ id: processTemplates.id })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, organizationId),
          eq(processTemplates.id, chainId),
          isNull(processTemplates.deletedAt),
        ),
      );
    if (!row) throw new BadRequestException('That FMS chain was not found in this organization');
  }

  async listChains(organizationId: string) {
    const chains = await this.db.db
      .select({
        id: processTemplates.id,
        name: processTemplates.name,
        active: processTemplates.active,
        startFormId: processTemplates.startFormId,
        subjectKeyField: processTemplates.subjectKeyField,
      })
      .from(processTemplates)
      .where(and(eq(processTemplates.organizationId, organizationId), isNull(processTemplates.deletedAt)))
      .orderBy(asc(processTemplates.name));
    const formIds = chains.map((c) => c.startFormId).filter((x): x is string => !!x);
    const forms = formIds.length
      ? await this.db.db
          .select({ id: opsForms.id, name: opsForms.name, fields: opsForms.fields, status: opsForms.status })
          .from(opsForms)
          .where(and(eq(opsForms.organizationId, organizationId), inArray(opsForms.id, formIds)))
      : [];
    const byId = new Map(forms.map((f) => [f.id, f]));
    return {
      tokens: CHAIN_TOKENS,
      chains: chains.map((c) => {
        const f = c.startFormId ? byId.get(c.startFormId) : undefined;
        return {
          id: c.id,
          name: c.name,
          active: c.active,
          usable: !!(c.active && f && f.status === 'published'),
          startForm: f
            ? {
                id: f.id,
                name: f.name,
                fields: (f.fields || [])
                  .filter((x) => x.type !== 'subform')
                  .map((x) => ({ key: x.key, label: x.label, type: x.type, required: !!x.required })),
              }
            : null,
          subjectKeyField: c.subjectKeyField,
        };
      }),
    };
  }

  // ---------- HSN ----------

  /** The shared directory only (no org rates), for the System Console. */
  async searchHsnMaster(q: string, limit = 30) {
    const term = String(q || '').trim();
    if (!term) return [];
    const digits = term.replace(/\s/g, '');
    return this.db.db
      .select()
      .from(hsnMaster)
      .where(
        /^\d+$/.test(digits)
          ? ilike(hsnMaster.code, `${digits}%`)
          : or(...term.split(/\s+/).slice(0, 5).map((w) => ilike(hsnMaster.description, `%${w}%`))),
      )
      .orderBy(sql`length(${hsnMaster.code})`, asc(hsnMaster.code))
      .limit(Math.min(Math.max(limit, 1), 100));
  }

  async searchHsn(organizationId: string, q: string, limit = 20) {
    const term = String(q || '').trim();
    const lim = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const digits = term.replace(/\s/g, '');
    const where = !term
      ? undefined
      : /^\d+$/.test(digits)
        ? ilike(hsnMaster.code, `${digits}%`)
        : or(...term.split(/\s+/).slice(0, 5).map((w) => ilike(hsnMaster.description, `%${w}%`)));
    const rows = await this.db.db
      .select()
      .from(hsnMaster)
      .where(where)
      .orderBy(sql`length(${hsnMaster.code})`, asc(hsnMaster.code))
      .limit(lim);
    const rates = await this.listHsnRates(organizationId);
    const rateOf = (code: string) => rates.find((r) => code.startsWith(r.code) || r.code.startsWith(code));
    return rows.map((r) => {
      const own = rateOf(r.code);
      return { ...r, orgRatePct: own ? Number(own.taxRatePct) : null };
    });
  }

  async masterCount() {
    const [r] = await this.db.db.select({ n: sql<number>`count(*)::int` }).from(hsnMaster);
    return r?.n || 0;
  }

  async masterStatus() {
    const [r] = await this.db.db
      .select({ n: sql<number>`count(*)::int`, last: sql<string | null>`max(${hsnMaster.updatedAt})` })
      .from(hsnMaster);
    return {
      count: r?.n || 0,
      lastUpdatedAt: r?.last || null,
      sourceUrl: GST_HSN_DIRECTORY_URL,
      pageUrl: GST_HSN_SEARCH_PAGE,
      refreshDays: HSN_REFRESH_DAYS,
    };
  }

  private async refreshHsnIfStale() {
    const s = await this.masterStatus();
    const ageDays = s.lastUpdatedAt ? (Date.now() - new Date(s.lastUpdatedAt).getTime()) / 86_400_000 : Infinity;
    if (s.count > 0 && ageDays < HSN_REFRESH_DAYS) return;
    const r = await this.refreshHsnFromGstPortal();
    this.logger.log(`HSN list refreshed from GST portal: ${r.imported} codes`);
  }

  /** Download the GST portal's HSN directory and load it (super admin button + monthly job). */
  async refreshHsnFromGstPortal() {
    if (this.hsnRefreshing) throw new BadRequestException('HSN list is already updating, try again in a minute');
    this.hsnRefreshing = true;
    try {
      const res = await fetch(GST_HSN_DIRECTORY_URL, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Leadhood HSN sync)' },
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new BadRequestException(`GST portal answered ${res.status}. Try later or upload the Excel by hand.`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1000 || buf.length > 30 * 1024 * 1024) {
        throw new BadRequestException('GST portal file looks wrong. Upload the Excel by hand.');
      }
      return await this.loadHsnRows(extractHsnRows(readXlsxRows(buf)));
    } finally {
      this.hsnRefreshing = false;
    }
  }

  private async loadHsnRows(rows: { code: string; description: string; kind: 'hsn' | 'sac' }[]) {
    if (!rows.length) throw new BadRequestException('No HSN codes found in the file');
    for (let i = 0; i < rows.length; i += 1000) {
      const chunk = rows.slice(i, i + 1000).map((r) => ({ ...r, updatedAt: new Date() }));
      await this.db.db
        .insert(hsnMaster)
        .values(chunk)
        .onConflictDoUpdate({
          target: hsnMaster.code,
          set: { description: sql`excluded.description`, kind: sql`excluded.kind`, updatedAt: new Date() },
        });
    }
    return { imported: rows.length, total: await this.masterCount() };
  }

  /** Super admin: load the GST portal's HSN directory (xlsx / csv) into the shared master. */
  async importHsnMaster(dto: { fileData: string; fileName?: string; mimeType?: string }) {
    const b64 = String(dto.fileData || '').split(';base64,').pop() || '';
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length) throw new BadRequestException('Empty file');
    const isCsv = /\.csv$/i.test(dto.fileName || '') || /csv|text\/plain/.test(dto.mimeType || '');
    let rows;
    try {
      rows = extractHsnRows(isCsv ? [readCsvRows(buf.toString('utf8'))] : readXlsxRows(buf));
    } catch (e: any) {
      throw new BadRequestException(`Could not read the file: ${e.message}`);
    }
    return this.loadHsnRows(rows);
  }

  async listHsnRates(organizationId: string) {
    return this.db.db
      .select()
      .from(orgHsnRates)
      .where(eq(orgHsnRates.organizationId, organizationId))
      .orderBy(asc(orgHsnRates.code), desc(orgHsnRates.effectiveFrom));
  }

  async setHsnRate(
    organizationId: string,
    userId: string | null,
    dto: { code: string; taxRatePct: number; effectiveFrom?: string; description?: string; note?: string },
  ) {
    const code = String(dto.code || '').replace(/\s/g, '');
    if (!/^\d{2,8}$/.test(code)) throw new BadRequestException('HSN code must be 2–8 digits');
    const rate = Number(dto.taxRatePct);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new BadRequestException('GST % must be 0–100');
    const effectiveFrom = /^\d{4}-\d{2}-\d{2}$/.test(dto.effectiveFrom || '') ? dto.effectiveFrom! : '2017-07-01';
    let description = dto.description?.trim() || null;
    if (!description) {
      const [m] = await this.db.db.select().from(hsnMaster).where(eq(hsnMaster.code, code));
      description = m?.description || null;
    }
    const [row] = await this.db.db
      .insert(orgHsnRates)
      .values({
        organizationId,
        code,
        description,
        taxRatePct: String(rate),
        effectiveFrom,
        note: dto.note?.trim() || null,
        updatedBy: userId,
      })
      .onConflictDoUpdate({
        target: [orgHsnRates.organizationId, orgHsnRates.code, orgHsnRates.effectiveFrom],
        set: { taxRatePct: String(rate), description, note: dto.note?.trim() || null, updatedBy: userId, updatedAt: new Date() },
      })
      .returning();
    return row;
  }

  async deleteHsnRate(organizationId: string, id: string) {
    const [row] = await this.db.db
      .delete(orgHsnRates)
      .where(and(eq(orgHsnRates.organizationId, organizationId), eq(orgHsnRates.id, id)))
      .returning({ id: orgHsnRates.id });
    if (!row) throw new NotFoundException('Rate not found');
    return { success: true, id };
  }

  /** The org's rate for a code on a date: longest matching code prefix, latest effective date. */
  async resolveHsnRates(organizationId: string, codes: string[], onDate: string) {
    const out = new Map<string, number>();
    const clean = [...new Set(codes.map((c) => String(c || '').replace(/\s/g, '')).filter(Boolean))];
    if (!clean.length) return out;
    const rows = await this.db.db
      .select()
      .from(orgHsnRates)
      .where(and(eq(orgHsnRates.organizationId, organizationId), lte(orgHsnRates.effectiveFrom, onDate)))
      .orderBy(desc(orgHsnRates.effectiveFrom));
    for (const code of clean) {
      const hit = rows
        .filter((r) => code.startsWith(r.code))
        .sort((a, b) => b.code.length - a.code.length || String(b.effectiveFrom).localeCompare(String(a.effectiveFrom)))[0];
      if (hit) out.set(code, Number(hit.taxRatePct));
    }
    return out;
  }
}
