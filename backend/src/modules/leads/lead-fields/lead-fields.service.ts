import { BadRequestException, Injectable } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { leadStages, leads, leadStates } from '../../../core/database/schema/leads.js';
import {
  buildLeadProfile,
  displayProfileValue,
  DECLINED,
  NOT_RELEVANT,
  resolvedLeadFields,
  type ResolvedLeadField,
} from '../utils/lead-profile.util.js';
import { segmentPlaybooks } from '../../../core/database/schema/business_rules.js';
import {
  isLeadSignalKey,
  LEAD_FIELD_ROLES,
  LEAD_SIGNALS,
  LeadFieldIndex,
  normalizeLeadFields,
  proposeLeadFields,
  type LeadFieldDef,
  type LeadFieldRole,
  type LeadFieldSettings,
} from '../utils/lead-fields.util.js';

/** A role field's value on one lead, ready to show (list chips: city, quantity, timeline, …). */
export interface LeadRoleValue {
  key: string;
  label: string;
  value: string;
}
export type LeadRoleValues = Partial<Record<LeadFieldRole, LeadRoleValue>>;

const CACHE_MS = 60_000;

/** A rate in a message: ₹ 120, Rs.120, INR 120, 120/sqft, per sq ft. */
export const PRICE_PATTERN =
  '(₹|\\mrs\\.? ?[0-9]|\\minr ?[0-9]|per ?sq\\.? ?ft|/ ?sq\\.? ?ft|/ ?sqft)';

export interface LeadFieldsView {
  /** false = nothing saved yet; `fields` is a proposal built from the org's current setup. */
  saved: boolean;
  fields: LeadFieldDef[];
  signals: typeof LEAD_SIGNALS;
  roles: readonly string[];
  savedAt?: string;
  savedBy?: string;
}

/** The org's Lead Fields dictionary (lead-fields.util.ts) — read, cached, saved. */
@Injectable()
export class LeadFieldsService {
  private readonly cache = new Map<string, { at: number; view: LeadFieldsView; index: LeadFieldIndex }>();

  constructor(private readonly db: DatabaseService) {}

  async get(organizationId: string): Promise<LeadFieldsView> {
    return (await this.load(organizationId)).view;
  }

  /** Dictionary lookups for this org (saved, or the proposal). Cached for a minute. */
  async index(organizationId: string): Promise<LeadFieldIndex> {
    return (await this.load(organizationId)).index;
  }

  private async load(organizationId: string) {
    const hit = this.cache.get(organizationId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit;
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const stored = (org?.settings as Record<string, unknown> | undefined)?.leadFields as
      | LeadFieldSettings
      | undefined;
    let view: LeadFieldsView;
    if (stored && Array.isArray(stored.fields) && stored.fields.length) {
      let fields: LeadFieldDef[];
      try {
        fields = normalizeLeadFields(stored.fields);
      } catch {
        fields = stored.fields;
      }
      view = {
        saved: true,
        fields,
        signals: LEAD_SIGNALS,
        roles: LEAD_FIELD_ROLES,
        savedAt: stored.savedAt,
        savedBy: stored.savedBy,
      };
    } else {
      view = {
        saved: false,
        fields: await this.propose(organizationId),
        signals: LEAD_SIGNALS,
        roles: LEAD_FIELD_ROLES,
      };
    }
    const entry = { at: Date.now(), view, index: new LeadFieldIndex(view.fields) };
    if (this.cache.size > 2000) this.cache.clear();
    this.cache.set(organizationId, entry);
    return entry;
  }

  private async propose(organizationId: string): Promise<LeadFieldDef[]> {
    const [stages, playbooks] = await Promise.all([
      this.db.db
        .select({ exitCriteria: leadStages.exitCriteria })
        .from(leadStages)
        .where(eq(leadStages.organizationId, organizationId)),
      this.db.db
        .select({ requiredFields: segmentPlaybooks.requiredFields })
        .from(segmentPlaybooks)
        .where(eq(segmentPlaybooks.organizationId, organizationId)),
    ]);
    return proposeLeadFields({
      exitCriteria: stages.flatMap((s) => (Array.isArray(s.exitCriteria) ? s.exitCriteria : [])),
      segmentFields: playbooks.flatMap((p) => (Array.isArray(p.requiredFields) ? p.requiredFields : [])),
    });
  }

  async save(organizationId: string, rawFields: unknown, userId?: string): Promise<LeadFieldsView> {
    let fields: LeadFieldDef[];
    try {
      fields = normalizeLeadFields(rawFields);
    } catch (err: any) {
      throw new BadRequestException(err?.message || 'Invalid lead fields');
    }
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = { ...((org?.settings as Record<string, unknown>) || {}) };
    settings.leadFields = {
      fields,
      savedAt: new Date().toISOString(),
      ...(userId ? { savedBy: userId } : {}),
    } satisfies LeadFieldSettings;
    await this.db.db
      .update(organizations)
      .set({ settings, updatedAt: new Date() })
      .where(eq(organizations.id, organizationId));
    this.cache.delete(organizationId);
    return this.get(organizationId);
  }

  /**
   * Keys an exit criterion / customer-type field may not use: once an org saved its dictionary,
   * every key must be a field, an alias or a signal (so no new spelling of an old fact appears).
   * Before that nothing is enforced.
   */
  async unknownKeys(organizationId: string, keys: string[]): Promise<string[]> {
    const view = await this.get(organizationId);
    if (!view.saved) return [];
    const index = await this.index(organizationId);
    return [...new Set(keys.filter((k) => k && !isLeadSignalKey(k) && !index.field(k)))];
  }

  /**
   * Signals for one lead (LEAD_SIGNALS), detected from its chat since the lead was created and its
   * quotes. Outbound messages are sender 'user' (agents and AI alike) or 'ai', not internal notes.
   */
  async signals(leadId: string): Promise<Record<string, boolean>> {
    const rows = await this.db.db.execute(sql`
      WITH l AS (SELECT id, conversation_id, created_at FROM leads WHERE id = ${leadId}),
      out AS (
        SELECT m.content, m.metadata FROM messages m, l
        WHERE m.conversation_id = l.conversation_id
          AND m.created_at >= l.created_at
          AND m.deleted_at IS NULL
          AND m.is_internal = false
          AND m.sender_type IN ('user', 'ai')
      )
      SELECT
        EXISTS (SELECT 1 FROM out) AS first_reply_sent,
        EXISTS (SELECT 1 FROM out WHERE out.metadata->>'mediaType' IN ('image', 'video')) AS product_shared,
        EXISTS (SELECT 1 FROM out WHERE out.content ~* ${PRICE_PATTERN}) AS price_shared,
        EXISTS (
          SELECT 1 FROM proforma_invoices p, l
          WHERE p.lead_id = l.id AND p.deleted_at IS NULL
            AND p.status IN ('sent', 'viewed', 'accepted', 'rejected')
        ) AS quote_sent
    `);
    const row = ((rows as any).rows ?? rows)[0] || {};
    return {
      first_reply_sent: !!row.first_reply_sent,
      product_shared: !!row.product_shared,
      price_shared: !!row.price_shared,
      quote_sent: !!row.quote_sent,
    };
  }

  /** Every field with a value on one lead (detail screens: mobile profile, inbox side panel). */
  async resolvedFieldsForLead(organizationId: string, leadId: string): Promise<ResolvedLeadField[]> {
    const [row] = await this.db.db
      .select({
        name: leads.name,
        email: leads.email,
        phone: leads.phone,
        company: leads.company,
        customerData: leads.customerData,
        aiMemory: leads.aiMemory,
        facts: leadStates.facts,
        extractedData: leadStates.extractedData,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(eq(leads.id, leadId))
      .limit(1);
    if (!row) return [];
    return resolvedLeadFields({
      facts: row.facts as Record<string, unknown>,
      extractedData: row.extractedData as Record<string, unknown>,
      customerData: row.customerData as Record<string, unknown>,
      aiMemory: row.aiMemory as Record<string, unknown>,
      record: row,
      index: await this.index(organizationId),
    });
  }

  /**
   * For lists (inbox, leads): each lead's role fields (city, material, quantity, budget, timeline, …)
   * resolved through the org's Lead Fields — one query for the whole page.
   */
  async roleValuesForLeads(
    organizationId: string,
    leadIds: string[],
  ): Promise<Map<string, LeadRoleValues>> {
    const out = new Map<string, LeadRoleValues>();
    const ids = [...new Set(leadIds.filter(Boolean))];
    if (!ids.length) return out;
    const index = await this.index(organizationId);
    const roleFields = LEAD_FIELD_ROLES.map((r) => [r, index.forRole(r)] as const).filter(
      (x): x is readonly [LeadFieldRole, LeadFieldDef] => !!x[1],
    );
    if (!roleFields.length) return out;
    const rows = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        email: leads.email,
        phone: leads.phone,
        company: leads.company,
        customerData: leads.customerData,
        aiMemory: leads.aiMemory,
        facts: leadStates.facts,
        extractedData: leadStates.extractedData,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(inArray(leads.id, ids));
    for (const row of rows) {
      const profile = buildLeadProfile({
        facts: row.facts as Record<string, unknown>,
        extractedData: row.extractedData as Record<string, unknown>,
        customerData: row.customerData as Record<string, unknown>,
        aiMemory: row.aiMemory as Record<string, unknown>,
        record: row,
        index,
      });
      const values: LeadRoleValues = {};
      for (const [role, field] of roleFields) {
        const e = profile.get(field.key);
        if (!e || e.value === DECLINED || e.value === NOT_RELEVANT || e.value === false) continue;
        values[role] = { key: field.key, label: field.label, value: displayProfileValue(e.value) };
      }
      out.set(row.id, values);
    }
    return out;
  }

  async assertKnownKeys(organizationId: string, keys: string[]): Promise<void> {
    const unknown = await this.unknownKeys(organizationId, keys);
    if (unknown.length)
      throw new BadRequestException(
        `Not in Lead Fields: ${unknown.join(', ')}. Add them in AI Orchestration → Lead Fields first, or use an existing field.`,
      );
  }
}
