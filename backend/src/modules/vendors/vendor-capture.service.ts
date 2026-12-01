import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, ilike, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { vendorProfiles } from '../../core/database/schema/vendors.js';
import { leads } from '../../core/database/schema/leads.js';
import { segmentPlaybooks } from '../../core/database/schema/business_rules.js';
import { nurtureSegments } from '../../core/database/schema/nurture.js';
import { isVendorCustomerType } from './vendor-guard.js';
import type { RequestScope } from '../../core/auth/rbac/scope.util.js';
import { LeadsService } from '../leads/leads.service.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { VendorsService } from './vendors.service.js';
import { phoneKey } from './vendor-offering-name.util.js';
import {
  captureTags,
  capturedOfferingNotes,
  capturedProfileNotes,
  normalizeCapturedPhone,
  type CapturedOffering,
} from './vendor-capture.util.js';

/** One supplier as the Leadhood Capture extension read it from a directory page. */
export interface CapturedVendor {
  company: string;
  contactName?: string | null;
  title?: string | null;
  phone?: string | null;
  country?: string | null;
  city?: string | null;
  address?: string | null;
  website?: string | null;
  established?: string | null;
  mainProducts?: string | null;
  /** The supplier's page on the site. */
  profileUrl?: string | null;
  offerings?: CapturedOffering[];
}

export type CaptureImportAs = 'vendor' | 'lead';

export type CaptureStatus = 'created' | 'updated' | 'existing_lead' | 'skipped';

export interface CaptureResult {
  company: string;
  status: CaptureStatus;
  vendorId?: string;
  leadId?: string;
  phone?: string | null;
  offeringsAdded?: number;
  taskId?: string;
  reason?: string;
}

export const MAX_CAPTURE_BATCH = 50;

const clean = (v: unknown, max = 255): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

/**
 * Saves suppliers captured from B2B directories (StoneContact first) as vendors: a lead with the
 * org's vendor customer type (collect mode — the AI never pitches, broadcasts skip it) and a
 * vendor profile whose offerings are drafts for the team to confirm in the review queue.
 * Never sends a message. A phone that already belongs to a non-vendor lead is left alone.
 */
@Injectable()
export class VendorCaptureService {
  private readonly logger = new Logger(VendorCaptureService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly vendors: VendorsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /**
   * A lead created from a scraped / listed page has not opted in: the AI send guard (WS2) allows it
   * exactly one approved intro template and nothing else until the contact writes. Only a lead this
   * capture just created is marked; a value already set is never overwritten.
   */
  private async markListed(leadId: string) {
    await this.db
      .update(leads)
      .set({ optinStatus: 'none' })
      .where(and(eq(leads.id, leadId), isNull(leads.optinStatus)));
  }

  private leadsService(): LeadsService {
    return this.moduleRef.get(LeadsService, { strict: false });
  }

  async capture(
    organizationId: string,
    scope: RequestScope,
    input: {
      site?: string | null;
      vendors: CapturedVendor[];
      assignedUserId?: string | null;
      /** Also give the member a "Call" task for each new record. */
      callTask?: boolean;
      /** vendor (default) = vendor profile + draft offerings; lead = a normal buyer lead. */
      importAs?: CaptureImportAs | null;
      /** The person's own tags on every new lead ("Source: <site>" is always added). */
      tags?: string[] | null;
    },
  ): Promise<{
    results: CaptureResult[];
    created: number;
    updated: number;
    skipped: number;
  }> {
    const list = Array.isArray(input.vendors) ? input.vendors : [];
    if (!list.length) throw new BadRequestException('vendors is empty');
    if (list.length > MAX_CAPTURE_BATCH) {
      throw new BadRequestException(
        `Send at most ${MAX_CAPTURE_BATCH} vendors per call`,
      );
    }
    const site = clean(input.site, 80) || 'a supplier directory';
    const importAs: CaptureImportAs =
      input.importAs === 'lead' ? 'lead' : 'vendor';
    const vendorSegmentId =
      importAs === 'vendor' ? await this.vendorSegmentId(organizationId) : null;
    const tags = captureTags(input.tags);

    const results: CaptureResult[] = [];
    for (const v of list) {
      try {
        const r =
          importAs === 'lead'
            ? await this.captureLead(
                organizationId,
                scope,
                v,
                site,
                tags,
                input.assignedUserId ?? null,
              )
            : await this.captureOne(
                organizationId,
                scope,
                v,
                site,
                vendorSegmentId,
                tags,
                input.assignedUserId ?? null,
              );
        if (input.callTask && r.status === 'created' && r.leadId) {
          r.taskId = await this.createCallTask(
            organizationId,
            scope,
            r,
            importAs,
            input.assignedUserId ?? null,
          );
        }
        results.push(r);
      } catch (err: any) {
        results.push({
          company: clean(v?.company) || '(no name)',
          status: 'skipped',
          reason: err?.response?.message || err?.message || 'failed',
        });
      }
    }
    const count = (s: CaptureStatus) =>
      results.filter((r) => r.status === s).length;
    this.logger.log(
      `[vendor-capture] org=${organizationId} site=${site} created=${count('created')} updated=${count('updated')} other=${results.length - count('created') - count('updated')}`,
    );
    return {
      results,
      created: count('created'),
      updated: count('updated'),
      skipped: results.length - count('created') - count('updated'),
    };
  }

  private async captureOne(
    organizationId: string,
    scope: RequestScope,
    v: CapturedVendor,
    site: string,
    vendorSegmentId: string | null,
    tags: string[],
    assignedUserId: string | null,
  ): Promise<CaptureResult> {
    const company = clean(v?.company);
    if (!company)
      return {
        company: '(no name)',
        status: 'skipped',
        reason: 'company is required',
      };
    const phone = normalizeCapturedPhone(v.phone, v.country);
    const contactName = clean(v.contactName);

    // 1) Already a vendor (same phone, else same company with no phone given)?
    let vendorId = await this.findVendor(
      organizationId,
      phone,
      phone ? null : company,
    );
    let leadId: string | undefined;
    let status: CaptureStatus = 'updated';

    if (!vendorId) {
      // 2) A lead with this phone that is not a vendor: a buyer or a chat the team owns — leave it.
      if (phone) {
        const existing = await this.findLeadByPhone(organizationId, phone);
        if (existing) {
          return {
            company,
            status: 'existing_lead',
            leadId: existing,
            phone,
            reason: 'This phone already has a lead that is not a vendor',
          };
        }
      }
      const lead: any = await this.leadsService().create(
        organizationId,
        scope.userId,
        {
          name: contactName || company,
          company,
          phone: phone ?? undefined,
          source: 'web_capture',
          segmentId: vendorSegmentId ?? undefined,
          tags,
          assignedUserId: assignedUserId ?? undefined,
          customerData: {
            capture: {
              site,
              profileUrl: clean(v.profileUrl, 500),
              capturedAt: new Date().toISOString(),
            },
          },
        },
        scope,
      );
      leadId = lead?.id;
      if (!leadId)
        return {
          company,
          status: 'skipped',
          phone,
          reason: 'Lead was not created',
        };
      await this.addSystemTags(leadId, ['Type: Vendor', `Source: ${site}`]);
      await this.markListed(leadId);
      const profile = await this.vendors.ensureProfileForLead(
        organizationId,
        leadId,
        {
          company,
          contactName,
          city: clean(v.city),
          website: clean(v.website ?? v.profileUrl, 500),
          vendorKind: 'goods',
          source: 'capture',
        },
      );
      vendorId = profile.id;
      status = 'created';
    }

    await this.fillProfile(organizationId, vendorId, v, site);

    const offerings = (Array.isArray(v.offerings) ? v.offerings : []).filter(
      (o) => clean(o?.name),
    );
    let offeringsAdded = 0;
    if (offerings.length) {
      const [p] = await this.db
        .select({ leadId: vendorProfiles.leadId })
        .from(vendorProfiles)
        .where(eq(vendorProfiles.id, vendorId))
        .limit(1);
      leadId = leadId ?? p?.leadId;
      if (leadId) {
        const r = await this.vendors.recordOfferingsFromAi(
          organizationId,
          leadId,
          offerings.slice(0, 20).map((o) => ({
            name: String(o.name),
            rate: clean(o.price, 100),
            grade: clean(o.grade, 64),
            sizes: clean(o.sizes, 1000),
            quantity: null,
            notes: capturedOfferingNotes(o, site),
            evidence: o.url
              ? {
                  kind: 'website' as const,
                  ref: clean(o.url, 500),
                  excerpt: clean(o.name, 200),
                }
              : null,
          })),
          { source: 'capture', profileSource: 'capture' },
        );
        offeringsAdded = r.recorded.length;
      }
    }
    return { company, status, vendorId, leadId, phone, offeringsAdded };
  }

  /**
   * A normal (buyer) lead: no vendor type, no vendor profile. What the page showed — contact title,
   * address, main products, the products seen — goes into a lead note so the caller has it.
   */
  private async captureLead(
    organizationId: string,
    scope: RequestScope,
    v: CapturedVendor,
    site: string,
    tags: string[],
    assignedUserId: string | null,
  ): Promise<CaptureResult> {
    const company = clean(v?.company);
    if (!company)
      return {
        company: '(no name)',
        status: 'skipped',
        reason: 'company is required',
      };
    const phone = normalizeCapturedPhone(v.phone, v.country);
    if (phone) {
      const existing = await this.findLeadByPhone(organizationId, phone);
      if (existing) {
        return {
          company,
          status: 'existing_lead',
          leadId: existing,
          phone,
          reason: 'This phone already has a lead',
        };
      }
    } else if (await this.findLeadByCompany(organizationId, company)) {
      return {
        company,
        status: 'existing_lead',
        reason: 'A lead with this company already exists',
      };
    }
    const leadsService = this.leadsService();
    const lead: any = await leadsService.create(
      organizationId,
      scope.userId,
      {
        name: clean(v.contactName) || company,
        company,
        phone: phone ?? undefined,
        source: 'web_capture',
        tags,
        assignedUserId: assignedUserId ?? undefined,
        customerData: {
          capture: {
            site,
            profileUrl: clean(v.profileUrl, 500),
            capturedAt: new Date().toISOString(),
          },
        },
      },
      scope,
    );
    if (!lead?.id)
      return {
        company,
        status: 'skipped',
        phone,
        reason: 'Lead was not created',
      };
    await this.addSystemTags(lead.id, [`Source: ${site}`]);
    await this.markListed(lead.id);
    const offerings = (Array.isArray(v.offerings) ? v.offerings : [])
      .filter((o) => clean(o?.name))
      .slice(0, 20);
    const note = [
      capturedProfileNotes({
        site,
        title: clean(v.title),
        address: clean(v.address, 500),
        established: clean(v.established, 60),
        mainProducts: clean(v.mainProducts, 500),
        profileUrl: clean(v.profileUrl, 500),
      }),
      v.country ? `Country: ${clean(v.country, 100)}.` : null,
      offerings.length
        ? `Products seen: ${offerings.map((o) => [clean(o.name, 300), clean(o.price, 100)].filter(Boolean).join(' — ')).join('; ')}.`
        : null,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await leadsService.addNote(
        organizationId,
        scope.userId,
        lead.id,
        { content: note },
        scope,
      );
    } catch (err: any) {
      this.logger.warn(
        `[vendor-capture] note for lead ${lead.id} failed: ${err?.message || err}`,
      );
    }
    return { company, status: 'created', leadId: lead.id, phone };
  }

  private async findLeadByCompany(
    organizationId: string,
    company: string,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          ilike(leads.company, company),
        ),
      )
      .limit(1);
    return !!row;
  }

  /** A "Call supplier" / "Call lead" task due now for whoever got the lead (the capturer by default). */
  private async createCallTask(
    organizationId: string,
    scope: RequestScope,
    r: CaptureResult,
    importAs: CaptureImportAs,
    assignedUserId: string | null,
  ): Promise<string | undefined> {
    try {
      const [lead] = await this.db
        .select({ assignedUserId: leads.assignedUserId })
        .from(leads)
        .where(eq(leads.id, r.leadId!))
        .limit(1);
      const task: any = await this.moduleRef
        .get(EscalationTaskService, { strict: false })
        .createWorkplaceTask(organizationId, scope.userId, {
          title:
            `${importAs === 'lead' ? 'Call lead' : 'Call supplier'}: ${r.company}`.slice(
              0,
              255,
            ),
          description:
            importAs === 'lead'
              ? 'New lead from web capture. Call to introduce us and find out what they need.'
              : 'New supplier from web capture. Call to confirm what they sell, rates and minimum order.',
          assignedToId: lead?.assignedUserId || assignedUserId || scope.userId,
          leadId: r.leadId,
          dueAt: new Date().toISOString(),
          priority: 'medium',
          category: importAs === 'lead' ? 'Lead call' : 'Supplier call',
          via: 'ui',
        });
      return task?.id;
    } catch (err: any) {
      this.logger.warn(
        `[vendor-capture] call task for lead ${r.leadId} failed: ${err?.message || err}`,
      );
      return undefined;
    }
  }

  /** Active customer type in collect mode (the org's Vendor / Supplier type), if any. */
  private async vendorSegmentId(
    organizationId: string,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({ segmentId: segmentPlaybooks.segmentId })
      .from(segmentPlaybooks)
      .where(
        and(
          eq(segmentPlaybooks.organizationId, organizationId),
          eq(segmentPlaybooks.isActive, true),
          eq(segmentPlaybooks.mode, 'collect'),
        ),
      )
      .limit(1);
    if (row?.segmentId) return row.segmentId;
    // No collect-mode type yet: the org's type named Vendor / Supplier (same rule as the vendor guard).
    const segs = await this.db
      .select({
        id: nurtureSegments.id,
        label: nurtureSegments.label,
        slug: nurtureSegments.slug,
      })
      .from(nurtureSegments)
      .where(
        and(
          eq(nurtureSegments.organizationId, organizationId),
          eq(nurtureSegments.isActive, true),
        ),
      );
    return (
      segs.find((g) => isVendorCustomerType({ label: g.label, slug: g.slug }))
        ?.id ?? null
    );
  }

  /**
   * Tags the import itself sets ("Type: Vendor", "Source: <site>") — added after creation so tag
   * governance (agents may not invent tags) only applies to the tags a person chose.
   */
  private async addSystemTags(leadId: string, add: string[]) {
    const [row] = await this.db
      .select({ tags: leads.tags })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);
    const have = Array.isArray(row?.tags) ? row.tags : [];
    const lower = new Set(have.map((t) => String(t).toLowerCase()));
    const fresh = add.filter((t) => !lower.has(t.toLowerCase()));
    if (!fresh.length) return;
    await this.db
      .update(leads)
      .set({ tags: [...fresh, ...have], updatedAt: new Date() })
      .where(eq(leads.id, leadId));
  }

  private async findVendor(
    organizationId: string,
    phone: string | null,
    company: string | null,
  ): Promise<string | null> {
    const key = phoneKey(phone);
    if (key) {
      const [row] = await this.db
        .select({ id: vendorProfiles.id })
        .from(vendorProfiles)
        .where(
          and(
            eq(vendorProfiles.organizationId, organizationId),
            sql`right(regexp_replace(coalesce(${vendorProfiles.phone}, ''), '[^0-9]', '', 'g'), 10) = ${key}`,
          ),
        )
        .limit(1);
      return row?.id ?? null;
    }
    if (company) {
      const [row] = await this.db
        .select({ id: vendorProfiles.id })
        .from(vendorProfiles)
        .where(
          and(
            eq(vendorProfiles.organizationId, organizationId),
            ilike(vendorProfiles.company, company),
          ),
        )
        .limit(1);
      return row?.id ?? null;
    }
    return null;
  }

  private async findLeadByPhone(
    organizationId: string,
    phone: string,
  ): Promise<string | null> {
    const key = phoneKey(phone);
    if (!key) return null;
    const [row] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${key}`,
        ),
      )
      .limit(1);
    return row?.id ?? null;
  }

  /** Fill empty profile fields and add the capture notes once per site. */
  private async fillProfile(
    organizationId: string,
    vendorId: string,
    v: CapturedVendor,
    site: string,
  ) {
    const [p] = await this.db
      .select()
      .from(vendorProfiles)
      .where(
        and(
          eq(vendorProfiles.organizationId, organizationId),
          eq(vendorProfiles.id, vendorId),
        ),
      )
      .limit(1);
    if (!p) return;
    const patch: Partial<typeof vendorProfiles.$inferInsert> = {};
    if (!p.country && clean(v.country, 100))
      patch.country = clean(v.country, 100);
    if (!p.city && clean(v.city)) patch.city = clean(v.city);
    if (!p.contactName && clean(v.contactName))
      patch.contactName = clean(v.contactName);
    if (!p.website && clean(v.website ?? v.profileUrl, 500))
      patch.website = clean(v.website ?? v.profileUrl, 500);
    const marker = `Captured from ${site}.`;
    if (!String(p.notes ?? '').includes(marker)) {
      const block = capturedProfileNotes({
        site,
        title: clean(v.title),
        address: clean(v.address, 500),
        established: clean(v.established, 60),
        mainProducts: clean(v.mainProducts, 500),
        profileUrl: clean(v.profileUrl, 500),
      });
      patch.notes = p.notes ? `${p.notes}\n${block}` : block;
    }
    if (!Object.keys(patch).length) return;
    patch.updatedAt = new Date();
    await this.db
      .update(vendorProfiles)
      .set(patch)
      .where(eq(vendorProfiles.id, vendorId));
  }
}
