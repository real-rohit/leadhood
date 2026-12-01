/**
 * Group action "Add vendor products" (vendor_intake), the save / undo / reply-edit side
 * (docs/vendors/contracts.md §4.7). GroupActionService runs the draft (collect → read → confirm) and
 * calls this service to write: the vendor (found by phone, last 10 digits, or created as a lead +
 * vendor with source 'group'), its offerings (confirmed: a team member posted them), the photos to the
 * vendor library and PDFs / links to the catalogue intake. Every bot line here is English.
 */
import { BadRequestException, Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { leads } from '../../core/database/schema/leads.js';
import {
  vendorOfferings,
  vendorProfiles,
  type VendorMediaRef,
  type VendorOfferingEvidence,
} from '../../core/database/schema/vendors.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { VendorsService } from '../vendors/vendors.service.js';
import { VendorMediaService } from '../vendors/vendor-media.service.js';
import { VendorCatalogueService } from '../vendors/vendor-catalogue.service.js';
import { VendorCatalogPublishService } from '../vendors/vendor-catalog-publish.service.js';
import { normalizeOfferingName } from '../vendors/vendor-offering-name.util.js';
import {
  VENDOR_CATALOGUE_RECEIVED_EVENT,
  VENDOR_MEDIA_ADDED_EVENT,
  VENDOR_PROFILE_REQUESTED_EVENT,
  type VendorCatalogueKind,
  type VendorCatalogueReceivedEvent,
  type VendorMediaAddedEvent,
  type VendorProfileRequestedEvent,
} from '../vendors/vendor-suite.types.js';
import {
  normalizeOfferings,
  offeringLine,
  vendorDisplayName,
  vendorSavedText,
  type VendorIntakeOffering,
  type VendorIntakePayload,
} from './group-vendor-intake.util.js';
import type { FieldDiff } from './group-entry-change.util.js';

/** A draft attachment (stored under group-actions/<org>/…, private bucket). */
export interface VendorIntakeMedia {
  key: string;
  mimeType: string;
  fileName: string;
  messageId: string;
}

/** group_action_runs.result of a saved vendor_intake run (plus botMessageIds added by the caller). */
export interface VendorIntakeResult {
  vendorId: string;
  leadId: string;
  created: boolean;
  vendorName: string;
  payload: VendorIntakePayload;
  /** Every offering written by this post. */
  offeringIds: string[];
  /** Offerings this post created (undo / delete removes only these; older ones stay). */
  newOfferingIds: string[];
  mediaIds: string[];
  catalogueIds: string[];
}

const isImage = (m: VendorIntakeMedia) => m.mimeType.startsWith('image/');
const isPdf = (m: VendorIntakeMedia) => m.mimeType === 'application/pdf' || /\.pdf$/i.test(m.fileName);

@Injectable()
export class GroupVendorIntakeService {
  private readonly logger = new Logger(GroupVendorIntakeService.name);

  constructor(
    private readonly dbService: DatabaseService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => VendorsService))
    private readonly vendors: VendorsService,
    @Inject(forwardRef(() => VendorMediaService))
    private readonly vendorMedia: VendorMediaService,
    @Inject(forwardRef(() => VendorCatalogueService))
    private readonly catalogues: VendorCatalogueService,
    private readonly events: EventEmitter2,
    @Inject(forwardRef(() => VendorCatalogPublishService))
    private readonly catalogPublish: VendorCatalogPublishService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** Counts for the summary / question. */
  mediaCounts(media: VendorIntakeMedia[]): { photos: number; pdfs: number } {
    return { photos: media.filter(isImage).length, pdfs: media.filter(isPdf).length };
  }

  // ── Save ──────────────────────────────────────────────────────────────────────────────────────

  async save(
    organizationId: string,
    input: {
      runId: string;
      userId: string | null;
      payload: VendorIntakePayload;
      media: VendorIntakeMedia[];
      /** First words of the post, kept as offering evidence. */
      excerpt: string;
    },
  ): Promise<{ text: string; result: VendorIntakeResult }> {
    const p = input.payload;
    if (!p.vendorPhone) throw new BadRequestException("The vendor's phone number is missing.");
    const ensured = await this.vendors.ensureVendorForPhone(organizationId, {
      phone: p.vendorPhone,
      company: p.company,
      contactName: p.contactName,
      city: p.city,
      source: 'group',
      userId: input.userId,
    });
    const { vendorId, leadId } = ensured;
    // An existing vendor gets its empty company / contact / city filled (never overwritten here).
    await this.vendors
      .ensureProfileForLead(organizationId, leadId, {
        company: p.company,
        contactName: p.contactName,
        city: p.city,
      })
      .catch((err: unknown) => this.logger.warn(`vendor intake profile fill failed: ${String(err)}`));

    const { offeringIds, newOfferingIds } = await this.writeOfferings(
      organizationId,
      vendorId,
      p.offerings,
      input.userId,
      { kind: 'group', ref: input.runId, excerpt: input.excerpt.slice(0, 300) || null },
    );

    // Photos → vendor library (deduped by content hash, described + embedded by the media worker).
    const images = input.media.filter(isImage);
    let mediaIds: string[] = [];
    let photos = 0;
    if (images.length) {
      const refs: VendorMediaRef[] = images.map((m) => ({
        storageKey: m.key,
        mediaType: 'image',
        messageId: m.messageId,
      }));
      const single = p.offerings.length === 1 ? p.offerings[0] : null;
      try {
        const added = await this.vendorMedia.addFromRefs(organizationId, vendorId, refs, {
          source: 'group',
          sourceRef: input.runId,
          offeringId: single && offeringIds.length === 1 ? offeringIds[0] : null,
          productName: single?.name ?? null,
          userId: input.userId,
        });
        mediaIds = added.mediaIds;
        photos = added.added;
      } catch (err) {
        // The library listener picks the photos up from the event instead.
        this.logger.warn(`vendor intake addFromRefs failed, emitting ${VENDOR_MEDIA_ADDED_EVENT}: ${String(err)}`);
        this.events.emit(VENDOR_MEDIA_ADDED_EVENT, {
          organizationId,
          vendorId,
          refs,
          source: 'group',
          sourceRef: input.runId,
        } satisfies VendorMediaAddedEvent);
        photos = images.length;
      }
    }

    // PDFs and website links → catalogue intake.
    const catalogueIds: string[] = [];
    for (const m of input.media.filter(isPdf)) {
      try {
        const cat = await this.catalogues.createFromRef(
          organizationId,
          vendorId,
          { storageKey: m.key, mediaType: 'document', messageId: m.messageId, fileName: m.fileName, mimeType: m.mimeType },
          { source: 'group', sourceRef: `group:${m.messageId}`, userId: input.userId },
        );
        if (cat) catalogueIds.push(cat.id);
      } catch (err) {
        this.logger.warn(`vendor intake PDF ${m.key} not queued: ${String(err)}`);
      }
    }
    for (const url of p.links) {
      try {
        const cat = await this.catalogues.createFromLink(organizationId, vendorId, url, {
          source: 'group',
          sourceRef: `group:${input.runId}:${url}`.slice(0, 900),
          userId: input.userId,
        });
        catalogueIds.push(cat.id);
      } catch (err) {
        this.logger.warn(`vendor intake link ${url} not queued: ${String(err)}`);
      }
    }

    const kind: VendorCatalogueKind | null = input.media.some(isPdf)
      ? 'pdf'
      : photos
        ? 'images'
        : p.links.length
          ? 'website'
          : null;
    if (kind) {
      this.events.emit(VENDOR_CATALOGUE_RECEIVED_EVENT, {
        organizationId,
        vendorId,
        kind,
      } satisfies VendorCatalogueReceivedEvent);
    }
    this.events.emit(VENDOR_PROFILE_REQUESTED_EVENT, {
      organizationId,
      vendorId,
      reason: 'group',
    } satisfies VendorProfileRequestedEvent);

    const catalog = await this.autoCatalog(organizationId, input.userId, offeringIds);

    const vendorName = await this.vendorName(organizationId, vendorId, p);
    const result: VendorIntakeResult = {
      vendorId,
      leadId,
      created: ensured.created,
      vendorName,
      payload: p,
      offeringIds,
      newOfferingIds,
      mediaIds,
      catalogueIds,
    };
    const text = vendorSavedText(vendorName, {
      products: offeringIds.length,
      photos,
      catalogues: catalogueIds.length,
      created: ensured.created,
      skippedExisting: !!ensured.skippedExistingLeadId,
    });
    return { text: catalog ? `${text}\n${catalog}` : text, result };
  }

  /**
   * Org setting groupAutoCatalog: the post's products go to our catalog at the default margin (new
   * products are made, published ones get the new price). Products without a rate or already matched
   * to stock are left out. Returns the bot line, or null when the setting is off / nothing changed.
   */
  private async autoCatalog(organizationId: string, userId: string | null, offeringIds: string[]): Promise<string | null> {
    if (!offeringIds.length) return null;
    try {
      const settings = await this.vendors.getSuiteSettings(organizationId);
      if (!settings.groupAutoCatalog) return null;
      const res = await this.catalogPublish.publish(organizationId, userId, {
        items: offeringIds.slice(0, 50).map((offeringId) => ({ offeringId })),
      });
      const done = res.created + res.updated;
      const noRate = res.results.filter((r) => r.outcome === 'skipped' && /rate/i.test(r.reason || '')).length;
      const parts: string[] = [];
      if (done) parts.push(`🛒 Added ${done} to our catalog at the default margin.`);
      if (noRate) parts.push(`${noRate} without a rate not added to the catalog.`);
      return parts.length ? parts.join(' ') : null;
    } catch (err) {
      this.logger.warn(`vendor intake auto catalog failed: ${String(err)}`);
      return null;
    }
  }

  /**
   * addOffering per item (confirmed, upsert on the normalized name), then source 'group' and a group
   * evidence line. Returns the written ids and those this post created.
   */
  private async writeOfferings(
    organizationId: string,
    vendorId: string,
    items: VendorIntakeOffering[],
    userId: string | null,
    evidence: VendorOfferingEvidence,
  ): Promise<{ offeringIds: string[]; newOfferingIds: string[] }> {
    const offeringIds: string[] = [];
    const newOfferingIds: string[] = [];
    if (!items.length) return { offeringIds, newOfferingIds };
    const existing = await this.db
      .select({ normalizedKey: vendorOfferings.normalizedKey })
      .from(vendorOfferings)
      .where(eq(vendorOfferings.vendorId, vendorId));
    const known = new Set(existing.map((r) => r.normalizedKey));
    const quotedAt = new Date().toISOString();
    for (const o of items) {
      const key = normalizeOfferingName(o.name)?.normalizedKey;
      if (!key) continue;
      try {
        const saved = await this.vendors.addOffering(
          organizationId,
          vendorId,
          {
            rawName: o.name,
            grade: o.grade ?? undefined,
            sizes: o.sizes ?? undefined,
            thickness: o.thickness ?? undefined,
            quantity: o.quantity ?? undefined,
            rate: o.rate ?? undefined,
            rateUnit: o.rateUnit ?? undefined,
            currency: o.currency ?? undefined,
            notes: o.notes ?? undefined,
            quotedAt: o.rate ? quotedAt : undefined,
          },
          userId,
        );
        offeringIds.push(saved.id);
        if (!known.has(key)) newOfferingIds.push(saved.id);
        known.add(key);
        const prior = (Array.isArray(saved.evidence) ? saved.evidence : []) as VendorOfferingEvidence[];
        const nextEvidence = [
          ...prior.filter((e) => !(e?.kind === evidence.kind && (e?.ref ?? null) === (evidence.ref ?? null))),
          evidence,
        ].slice(-10);
        await this.db
          .update(vendorOfferings)
          .set({
            evidence: nextEvidence,
            ...(saved.source && saved.source !== 'manual' ? {} : { source: 'group' as const }),
            updatedAt: new Date(),
          })
          .where(eq(vendorOfferings.id, saved.id));
      } catch (err) {
        this.logger.warn(`vendor intake offering "${o.name}" not saved: ${String(err)}`);
      }
    }
    return { offeringIds, newOfferingIds };
  }

  private async vendorName(organizationId: string, vendorId: string, p: VendorIntakePayload): Promise<string> {
    const [row] = await this.db
      .select({ company: vendorProfiles.company, contactName: vendorProfiles.contactName, leadName: leads.name })
      .from(vendorProfiles)
      .leftJoin(leads, eq(leads.id, vendorProfiles.leadId))
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, vendorId)))
      .limit(1);
    return row?.company || p.company || row?.contactName || p.contactName || row?.leadName || vendorDisplayName(p);
  }

  // ── Undo / delete ─────────────────────────────────────────────────────────────────────────────

  /** Removes what the post added: offerings it created and its photos. The vendor and its lead stay. */
  async removeSaved(organizationId: string, result: Partial<VendorIntakeResult>): Promise<string> {
    let products = 0;
    for (const id of result.newOfferingIds || []) {
      try {
        await this.vendors.deleteOffering(organizationId, id);
        products++;
      } catch {
        // already gone
      }
    }
    let photos = 0;
    for (const id of result.mediaIds || []) {
      try {
        const r = await this.vendorMedia.remove(organizationId, id);
        if (r?.deleted) photos++;
      } catch {
        // already gone
      }
    }
    const name = result.vendorName || 'this vendor';
    return `↩️ Removed ${products} product${products === 1 ? '' : 's'} and ${photos} photo${photos === 1 ? '' : 's'} saved for ${name}.`;
  }

  // ── Reply-to-edit ─────────────────────────────────────────────────────────────────────────────

  /** AI: the saved post + a correction → the full new payload and what changes (null = unclear). */
  async readEdit(
    organizationId: string,
    result: Partial<VendorIntakeResult>,
    instruction: string,
  ): Promise<{ payload: VendorIntakePayload; diff: FieldDiff[] } | null> {
    const before = result.payload;
    if (!before) return null;
    const res = await this.aiCore.generateStructured<Record<string, string>>(
      organizationId,
      'group_action_extract',
      [
        `Saved vendor post:`,
        `- company: ${before.company || '(empty)'}`,
        `- contactName: ${before.contactName || '(empty)'}`,
        `- city: ${before.city || '(empty)'}`,
        `- offerings: ${JSON.stringify(before.offerings)}`,
        `Change asked for: ${instruction}`,
      ].join('\n'),
      {
        type: 'object',
        properties: {
          company: { type: 'string', description: 'New company name, or empty when unchanged.' },
          contactName: { type: 'string', description: 'New contact person, or empty when unchanged.' },
          city: { type: 'string', description: 'New city, or empty when unchanged.' },
          offeringsJson: {
            type: 'string',
            description:
              'When the change touches the products: the FULL updated list as a JSON array of {name, grade, sizes, thickness, quantity, rate, rateUnit, currency, notes} (unchanged items copied, removed items left out). Otherwise an empty string.',
          },
        },
        required: ['company', 'contactName', 'city', 'offeringsJson'],
      },
      'You apply a short correction from a company team (Hindi / Hinglish / English) to a saved vendor post. Change only what is asked.',
      'low',
    );
    if (!res) return null;
    const pick = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 255) : null);
    const after: VendorIntakePayload = {
      ...before,
      company: pick(res.company) ?? before.company,
      contactName: pick(res.contactName) ?? before.contactName,
      city: pick(res.city) ?? before.city,
      offerings: typeof res.offeringsJson === 'string' && res.offeringsJson.trim()
        ? normalizeOfferings(res.offeringsJson)
        : before.offerings,
    };
    const diff: FieldDiff[] = [];
    for (const [label, k] of [['Company', 'company'], ['Contact', 'contactName'], ['City', 'city']] as const) {
      if ((after[k] || '') !== (before[k] || '')) diff.push({ label, from: before[k] || '—', to: after[k] || '—' });
    }
    const lines = (list: VendorIntakeOffering[]) => new Map(list.map((o) => [normalizeOfferingName(o.name)?.normalizedKey || o.name, offeringLine(o)]));
    const was = lines(before.offerings);
    const now = lines(after.offerings);
    for (const [k, line] of now) {
      if (!was.has(k)) diff.push({ label: 'Add', from: '—', to: line.replace(/^•\s*/, '') });
      else if (was.get(k) !== line) diff.push({ label: 'Change', from: was.get(k)!.replace(/^•\s*/, ''), to: line.replace(/^•\s*/, '') });
    }
    for (const [k, line] of was) if (!now.has(k)) diff.push({ label: 'Remove', from: line.replace(/^•\s*/, ''), to: '—' });
    return diff.length ? { payload: after, diff } : null;
  }

  /** Apply a confirmed edit; returns the reply and the run result patch. */
  async applyEdit(
    organizationId: string,
    result: Partial<VendorIntakeResult>,
    payload: VendorIntakePayload,
    userId: string | null,
    runId: string,
  ): Promise<{ text: string; patch: Partial<VendorIntakeResult> }> {
    const vendorId = result.vendorId;
    const before = result.payload;
    if (!vendorId || !before) throw new BadRequestException('This vendor entry cannot be changed here; edit it on the Vendors page.');
    const profilePatch: { company?: string | null; contactName?: string | null; city?: string | null } = {};
    if ((payload.company || '') !== (before.company || '')) profilePatch.company = payload.company;
    if ((payload.contactName || '') !== (before.contactName || '')) profilePatch.contactName = payload.contactName;
    if ((payload.city || '') !== (before.city || '')) profilePatch.city = payload.city;
    if (Object.keys(profilePatch).length) await this.vendors.updateProfile(organizationId, vendorId, profilePatch, userId);

    const written = await this.writeOfferings(organizationId, vendorId, payload.offerings, userId, {
      kind: 'group',
      ref: runId,
      excerpt: 'Edited in the group',
    });
    // Offerings dropped from the list: delete only those this post created.
    const keep = new Set(payload.offerings.map((o) => normalizeOfferingName(o.name)?.normalizedKey).filter(Boolean));
    const created = new Set([...(result.newOfferingIds || []), ...written.newOfferingIds]);
    const createdRows = created.size
      ? await this.db
          .select({ id: vendorOfferings.id, key: vendorOfferings.normalizedKey })
          .from(vendorOfferings)
          .where(and(eq(vendorOfferings.organizationId, organizationId), inArray(vendorOfferings.id, [...created])))
      : [];
    for (const row of createdRows) {
      if (keep.has(row.key)) continue;
      await this.vendors.deleteOffering(organizationId, row.id).catch(() => undefined);
      created.delete(row.id);
    }
    this.events.emit(VENDOR_PROFILE_REQUESTED_EVENT, {
      organizationId,
      vendorId,
      reason: 'group',
    } satisfies VendorProfileRequestedEvent);
    const vendorName = await this.vendorName(organizationId, vendorId, payload);
    return {
      text: `✅ Updated ${vendorName}.`,
      patch: {
        payload,
        vendorName,
        offeringIds: written.offeringIds,
        newOfferingIds: [...created],
      },
    };
  }

  /** Facts of a saved post for "what was the rate?" questions. */
  async facts(organizationId: string, result: Partial<VendorIntakeResult>): Promise<{ title: string; facts: string[] }> {
    const p = result.payload;
    const facts: string[] = [];
    if (p) {
      facts.push(`Vendor: ${result.vendorName || vendorDisplayName(p)}`);
      if (p.city) facts.push(`City: ${p.city}`);
      if (p.contactName) facts.push(`Contact: ${p.contactName}`);
      for (const o of p.offerings) facts.push(offeringLine(o).replace(/^•\s*/, 'Product: '));
    }
    if (result.offeringIds?.length) {
      const rows = await this.db
        .select({ rawName: vendorOfferings.rawName, rate: vendorOfferings.rate, rateUnit: vendorOfferings.rateUnit, status: vendorOfferings.status })
        .from(vendorOfferings)
        .innerJoin(vendorProfiles, eq(vendorProfiles.id, vendorOfferings.vendorId))
        .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
        .where(and(eq(vendorOfferings.organizationId, organizationId), inArray(vendorOfferings.id, result.offeringIds)));
      for (const r of rows) facts.push(`Now saved: ${r.rawName}${r.rate ? ` — ${r.rate}${r.rateUnit ? ` / ${r.rateUnit}` : ''}` : ''} (${r.status})`);
    }
    return { title: result.vendorName || (p ? vendorDisplayName(p) : 'Vendor'), facts };
  }
}
