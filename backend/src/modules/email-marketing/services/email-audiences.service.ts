import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailAudienceContacts,
  emailAudiences,
  emailContactPreferences,
  type EmailAudienceSource,
  type EmailConsentMode,
} from '../../../core/database/schema/email_marketing.js';
import { prospectLists, prospects } from '../../../core/database/schema/prospecting.js';
import { isTeamRef } from '../../prospecting/people.util.js';
import {
  leads,
  type FollowupCampaignFilterSpec,
  type FollowupCampaignLeadQuery,
} from '../../../core/database/schema/leads.js';
import { LeadsService } from '../../leads/leads.service.js';
import { campaignToLeadQueryDto } from '../../followups/utils/campaign-lead-query.util.js';
import { withNonSellSegmentsExcluded } from '../../ai/services/segment-playbooks/customer-type-mode.query.js';
import { normalizeEmailAddress } from '../../email/utils/email-address.util.js';
import {
  classifyRecipient,
  parseContactsCsv,
  type SkipReason,
} from '../utils/email-delivery.util.js';
import {
  EMAIL_SUPPRESSION_CHECK,
  type EmailSuppressionCheck,
} from './email-suppression.port.js';
import {
  EmailMarketingSettingsService,
  assertCanSend,
  type EmailMarketingActor,
} from './email-marketing-settings.service.js';

export const MAX_AUDIENCE = 50000;

export type AudienceSpec = {
  source: EmailAudienceSource;
  leadQuery?: FollowupCampaignLeadQuery | null;
  filterSpec?: FollowupCampaignFilterSpec | null;
  consentMode?: EmailConsentMode | null;
  /** csv audiences only. */
  audienceId?: string | null;
  /** prospect_list audiences: the Prospecting list. */
  prospectListId?: string | null;
};

export type AudiencePerson = {
  leadId: string | null;
  email: string | null;
  name: string | null;
  phone: string | null;
  company: string | null;
  fields: Record<string, string>;
  skip: SkipReason | null;
};

const SOURCES: EmailAudienceSource[] = ['filter', 'segment', 'tag', 'csv', 'prospect_list'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class EmailAudiencesService {
  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService: LeadsService,
    private readonly settings: EmailMarketingSettingsService,
    @Inject(EMAIL_SUPPRESSION_CHECK)
    private readonly suppression: EmailSuppressionCheck,
  ) {}

  private get db() {
    return this.database.db;
  }

  async list(organizationId: string) {
    const rows = await this.db
      .select()
      .from(emailAudiences)
      .where(and(eq(emailAudiences.organizationId, organizationId), isNull(emailAudiences.archivedAt)))
      .orderBy(desc(emailAudiences.updatedAt))
      .limit(200);
    const csvIds = rows.filter((r) => r.source === 'csv').map((r) => r.id);
    const counts = csvIds.length
      ? await this.db
          .select({ id: emailAudienceContacts.audienceId, n: sql<number>`count(*)::int` })
          .from(emailAudienceContacts)
          .where(inArray(emailAudienceContacts.audienceId, csvIds))
          .groupBy(emailAudienceContacts.audienceId)
      : [];
    const byId = new Map(counts.map((c) => [c.id, c.n]));
    return rows.map((r) => ({ ...r, contactCount: r.source === 'csv' ? byId.get(r.id) || 0 : null }));
  }

  async get(organizationId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(emailAudiences)
      .where(and(eq(emailAudiences.id, id), eq(emailAudiences.organizationId, organizationId)));
    if (!row) throw new NotFoundException('Audience not found');
    return row;
  }

  private cleanSpec(input: Record<string, any>) {
    const source = (input.source || 'filter') as EmailAudienceSource;
    if (!SOURCES.includes(source)) throw new BadRequestException('source must be filter, segment, tag, csv or prospect_list');
    const leadQuery: FollowupCampaignLeadQuery = {};
    for (const [k, v] of Object.entries(input.leadQuery || {})) {
      if (typeof v === 'string' && v.trim()) (leadQuery as any)[k] = v.trim().slice(0, 200);
    }
    if (source === 'segment' && !leadQuery.segmentId) throw new BadRequestException('Pick a segment (leadQuery.segmentId)');
    if (source === 'tag' && !leadQuery.tag) throw new BadRequestException('Pick a tag (leadQuery.tag)');
    const filterSpec =
      input.filterSpec && Array.isArray(input.filterSpec.filters)
        ? { filters: input.filterSpec.filters.slice(0, 30), logic: input.filterSpec.logic === 'OR' ? 'OR' : 'AND', explanation: input.filterSpec.explanation }
        : null;
    const consentMode =
      input.consentMode === 'opt_in_only' || input.consentMode === 'opt_out' ? input.consentMode : null;
    const prospectListId = source === 'prospect_list' ? String(input.prospectListId || '').trim() : null;
    if (source === 'prospect_list' && !UUID_RE.test(prospectListId || ''))
      throw new BadRequestException('Pick a prospect list (prospectListId).');
    return { source, leadQuery, filterSpec: filterSpec as FollowupCampaignFilterSpec | null, consentMode, prospectListId };
  }

  async create(actor: EmailMarketingActor, input: Record<string, any>) {
    assertCanSend(actor, 'create email audiences');
    const name = String(input.name || '').trim().slice(0, 255);
    if (!name) throw new BadRequestException('Audience name is required');
    const spec = this.cleanSpec(input);
    if (spec.prospectListId) await this.requireProspectList(actor.organizationId, spec.prospectListId);
    const [row] = await this.db
      .insert(emailAudiences)
      .values({
        organizationId: actor.organizationId,
        name,
        description: input.description ? String(input.description).slice(0, 1000) : null,
        ...spec,
        createdById: actor.userId,
      })
      .returning();
    if (spec.source === 'csv' && typeof input.csv === 'string' && input.csv.trim()) {
      const imported = await this.importCsv(actor, row.id, input.csv, !!input.consentConfirmed);
      return { ...row, imported };
    }
    return row;
  }

  async update(actor: EmailMarketingActor, id: string, input: Record<string, any>) {
    assertCanSend(actor, 'change email audiences');
    const current = await this.get(actor.organizationId, id);
    const spec = this.cleanSpec({ ...current, ...input, source: current.source });
    if (spec.prospectListId) await this.requireProspectList(actor.organizationId, spec.prospectListId);
    const set: Record<string, unknown> = { updatedAt: new Date(), ...spec };
    if (input.name !== undefined) {
      const name = String(input.name).trim().slice(0, 255);
      if (!name) throw new BadRequestException('Audience name is required');
      set.name = name;
    }
    if (input.description !== undefined) set.description = input.description ? String(input.description).slice(0, 1000) : null;
    const [row] = await this.db
      .update(emailAudiences)
      .set(set)
      .where(and(eq(emailAudiences.id, id), eq(emailAudiences.organizationId, actor.organizationId)))
      .returning();
    return row;
  }

  private async requireProspectList(organizationId: string, id: string) {
    const [row] = await this.db
      .select({ id: prospectLists.id })
      .from(prospectLists)
      .where(and(eq(prospectLists.id, id), eq(prospectLists.organizationId, organizationId)))
      .limit(1);
    if (!row) throw new NotFoundException('Prospect list not found');
  }

  async archive(actor: EmailMarketingActor, id: string) {
    assertCanSend(actor, 'delete email audiences');
    await this.get(actor.organizationId, id);
    await this.db
      .update(emailAudiences)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(emailAudiences.id, id), eq(emailAudiences.organizationId, actor.organizationId)));
    return { archived: true };
  }

  /**
   * Add CSV contacts to a csv audience. `consentConfirmed` = the owner says these people agreed
   * to get email: they are then recorded as `subscribed` (needed by opt-in-only audiences).
   */
  async importCsv(actor: EmailMarketingActor, audienceId: string, csv: string, consentConfirmed = false) {
    assertCanSend(actor, 'import email contacts');
    const audience = await this.get(actor.organizationId, audienceId);
    if (audience.source !== 'csv') throw new BadRequestException('Only a CSV audience takes imported contacts');
    const parsed = parseContactsCsv(csv);
    if (parsed.error === 'no_email_column') throw new BadRequestException('The CSV needs an "email" column in the first row');
    if (parsed.error === 'empty') throw new BadRequestException('The CSV is empty');
    // Link contacts to existing leads by email.
    const emails = parsed.contacts.map((c) => c.email);
    const leadByEmail = new Map<string, string>();
    for (let i = 0; i < emails.length; i += 1000) {
      const rows = await this.db
        .select({ id: leads.id, email: sql<string>`lower(${leads.email})` })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, actor.organizationId),
            isNull(leads.deletedAt),
            inArray(sql`lower(${leads.email})`, emails.slice(i, i + 1000)),
          ),
        );
      rows.forEach((r) => !leadByEmail.has(r.email) && leadByEmail.set(r.email, r.id));
    }
    let added = 0;
    for (let i = 0; i < parsed.contacts.length; i += 500) {
      const chunk = parsed.contacts.slice(i, i + 500);
      const res = await this.db
        .insert(emailAudienceContacts)
        .values(
          chunk.map((c) => ({
            audienceId,
            organizationId: actor.organizationId,
            email: c.email,
            name: c.name,
            fields: c.fields,
            leadId: leadByEmail.get(c.email) || null,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: emailAudienceContacts.id });
      added += res.length;
      if (consentConfirmed) {
        await this.db
          .insert(emailContactPreferences)
          .values(chunk.map((c) => ({ organizationId: actor.organizationId, email: c.email, status: 'subscribed' as const, source: 'csv_import' })))
          // Never turn an unsubscribe back into a subscribe.
          .onConflictDoNothing();
      }
    }
    await this.db.update(emailAudiences).set({ updatedAt: new Date() }).where(eq(emailAudiences.id, audienceId));
    return {
      added,
      alreadyThere: parsed.contacts.length - added,
      invalid: parsed.invalid,
      duplicatesInFile: parsed.duplicates,
      linkedToLeads: leadByEmail.size,
    };
  }

  /** Everyone the audience reaches, each with a skip reason when they will not get the mail. */
  async resolve(organizationId: string, spec: AudienceSpec): Promise<{ matched: number; people: AudiencePerson[] }> {
    const settings = await this.settings.get(organizationId);
    const consentMode = spec.consentMode || settings.consentMode;
    const raw: Omit<AudiencePerson, 'skip'>[] = [];
    let matched = 0;
    if (spec.source === 'prospect_list') {
      // Only people whose work email was found and judged usable (Prospecting stage "verified").
      if (!spec.prospectListId) return { matched: 0, people: [] };
      const rows = await this.db
        .select({
          email: prospects.email,
          name: prospects.name,
          ref: prospects.providerRef,
          opener: prospects.opener,
          company: prospects.company,
          title: prospects.title,
          city: prospects.city,
          website: prospects.companyDomain,
        })
        .from(prospects)
        .where(
          and(
            eq(prospects.listId, spec.prospectListId),
            eq(prospects.organizationId, organizationId),
            eq(prospects.stage, 'verified'),
            // Leadhood: a contact with an opener status goes out only once a person (or the
            // automatic mode, within its daily cap) approved it.
            or(isNull(prospects.outreachStatus), eq(prospects.outreachStatus, 'approved')),
          ),
        )
        .limit(MAX_AUDIENCE);
      matched = rows.length;
      rows.forEach((r) =>
        raw.push({
          leadId: null,
          email: r.email,
          // A company's purchase team is not a person: "Hello there," rather than "Hello Purchase,".
          name: isTeamRef(r.ref) ? null : r.name,
          phone: null,
          company: r.company,
          fields: Object.fromEntries(
            Object.entries({ title: r.title, city: r.city, website: r.website, opener: r.opener }).filter(([, v]) => !!v),
          ) as Record<string, string>,
        }),
      );
    } else if (spec.source === 'csv') {
      if (!spec.audienceId) return { matched: 0, people: [] };
      const rows = await this.db
        .select({
          email: emailAudienceContacts.email,
          name: emailAudienceContacts.name,
          leadId: emailAudienceContacts.leadId,
          fields: emailAudienceContacts.fields,
        })
        .from(emailAudienceContacts)
        .where(and(eq(emailAudienceContacts.audienceId, spec.audienceId), eq(emailAudienceContacts.organizationId, organizationId)))
        .limit(MAX_AUDIENCE);
      matched = rows.length;
      rows.forEach((r) => raw.push({ leadId: r.leadId, email: r.email, name: r.name, phone: null, company: null, fields: r.fields || {} }));
    } else {
      const query = campaignToLeadQueryDto(spec.leadQuery || {}, spec.filterSpec || null);
      // Vendors / suppliers never get sales mail (same rule as WhatsApp broadcasts).
      query.excludeSegmentId = await withNonSellSegmentsExcluded(this.database, organizationId, query.excludeSegmentId);
      const { ids, total } = await this.leadsService.listIds(organizationId, query, { max: null });
      matched = total;
      const unique = [...new Set(ids)].slice(0, MAX_AUDIENCE);
      for (let i = 0; i < unique.length; i += 1000) {
        const rows = await this.db
          .select({ id: leads.id, email: leads.email, name: leads.name, phone: leads.phone, company: leads.company })
          .from(leads)
          .where(and(eq(leads.organizationId, organizationId), inArray(leads.id, unique.slice(i, i + 1000))));
        rows.forEach((r) => raw.push({ leadId: r.id, email: r.email, name: r.name, phone: r.phone, company: r.company, fields: {} }));
      }
    }
    const emails = [...new Set(raw.map((r) => normalizeEmailAddress(r.email)).filter((e): e is string => !!e))];
    const { unsubscribed, subscribed } = await this.preferences(organizationId, emails);
    const suppressed = await this.suppression.suppressed(organizationId, emails);
    const seen = new Set<string>();
    const people = raw.map((r) => {
      const c = classifyRecipient({ rawEmail: r.email, seen, unsubscribed, suppressed, subscribed, consentMode });
      return { ...r, email: c.email, skip: c.skip };
    });
    return { matched, people };
  }

  async specOf(organizationId: string, audienceId: string): Promise<AudienceSpec> {
    const a = await this.get(organizationId, audienceId);
    return { source: a.source, leadQuery: a.leadQuery, filterSpec: a.filterSpec, consentMode: a.consentMode, audienceId: a.id, prospectListId: a.prospectListId };
  }

  /** Live count for the audience builder (saved audience, or an unsaved spec). */
  async count(organizationId: string, input: { audienceId?: string } & Record<string, any>) {
    const spec = input.audienceId
      ? await this.specOf(organizationId, input.audienceId)
      : { ...this.cleanSpec({ ...input, source: input.source === 'csv' ? 'filter' : input.source }) };
    const { matched, people } = await this.resolve(organizationId, spec);
    const skipReasons: Record<string, number> = {};
    let sendable = 0;
    for (const p of people) {
      if (p.skip) skipReasons[p.skip] = (skipReasons[p.skip] || 0) + 1;
      else sendable++;
    }
    return {
      matched,
      sendable,
      skipReasons,
      sample: people
        .filter((p) => !p.skip)
        .slice(0, 8)
        .map((p) => ({ leadId: p.leadId, name: p.name, email: p.email })),
    };
  }

  async preferences(organizationId: string, emails: string[]) {
    const unsubscribed = new Set<string>();
    const subscribed = new Set<string>();
    for (let i = 0; i < emails.length; i += 1000) {
      const rows = await this.db
        .select({ email: emailContactPreferences.email, status: emailContactPreferences.status })
        .from(emailContactPreferences)
        .where(and(eq(emailContactPreferences.organizationId, organizationId), inArray(emailContactPreferences.email, emails.slice(i, i + 1000))));
      rows.forEach((r) => (r.status === 'unsubscribed' ? unsubscribed : subscribed).add(r.email));
    }
    return { unsubscribed, subscribed };
  }

  /** Opt-outs list (most recent first) for the settings page / MCP. */
  async listUnsubscribes(organizationId: string, limit = 200) {
    return this.db
      .select()
      .from(emailContactPreferences)
      .where(and(eq(emailContactPreferences.organizationId, organizationId), eq(emailContactPreferences.status, 'unsubscribed')))
      .orderBy(desc(emailContactPreferences.updatedAt))
      .limit(Math.min(1000, Math.max(1, limit)));
  }

  /** Mark an address unsubscribed / subscribed by hand. Re-subscribing needs the person's say-so. */
  async setPreference(
    actor: EmailMarketingActor,
    rawEmail: string,
    status: 'subscribed' | 'unsubscribed',
    source = 'manual',
    extra: { campaignId?: string | null; reason?: string | null } = {},
  ) {
    const email = normalizeEmailAddress(rawEmail);
    if (!email) throw new BadRequestException('Not a valid email address');
    const values = {
      organizationId: actor.organizationId,
      email,
      status,
      source,
      campaignId: extra.campaignId || null,
      reason: extra.reason ? String(extra.reason).slice(0, 500) : null,
      updatedAt: new Date(),
    };
    await this.db
      .insert(emailContactPreferences)
      .values(values)
      .onConflictDoUpdate({
        target: [emailContactPreferences.organizationId, emailContactPreferences.email],
        set: { status, source, campaignId: values.campaignId, reason: values.reason, updatedAt: values.updatedAt },
      });
    return { email, status };
  }
}
