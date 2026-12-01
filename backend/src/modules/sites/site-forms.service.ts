import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, asc, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  siteFormSubmissions,
  siteForms,
  type SiteFormRow,
} from '../../core/database/schema/site_forms.js';
import {
  siteDailyStats,
  sitePages,
  sites,
} from '../../core/database/schema/sites.js';
import { leads, leadStages } from '../../core/database/schema/leads.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import {
  META_WEB_CLICK_EVENT,
  type MetaWebClickEvent,
} from '../../shared/events/meta-capi.event.js';
import { LeadsService } from '../leads/leads.service.js';
import { isSocialApprover } from '../social/social.util.js';
import { SitesService, normalizePath } from './sites.service.js';
import { pagePath } from './site-blocks.util.js';
import {
  MAX_FORMS_PER_SITE,
  checkAnswers,
  cleanUtm,
  conversionRate,
  fillReply,
  formFieldsError,
  formIdsInBlocks,
  leadInputFromAnswers,
  normalizeFormFields,
  normalizeFormRouting,
  normalizeFormSettings,
  starterFormFields,
} from './site-forms.util.js';

export interface SiteFormInput {
  name?: string;
  fields?: unknown;
  settings?: unknown;
  routing?: unknown;
  status?: 'active' | 'archived';
}

export interface SubmissionsQuery {
  formId?: string;
  pageId?: string;
  days?: number;
  limit?: number;
  offset?: number;
}

export interface FormSubmitInput {
  answers?: Record<string, unknown>;
  path?: string;
  /** Honeypot. */
  website?: string;
  utm?: Record<string, unknown>;
  click?: Record<string, unknown>;
}

export interface FormActor {
  userId: string | null;
  role: string;
}

const SUBMIT_RATE_PER_10_MIN = 5;
/** Roles that see every submission; other members see the ones of their own leads. */
const ALL_SUBMISSIONS_ROLES = new Set(['owner', 'admin', 'super_admin', 'manager']);

/** Workstream D: website forms — builder, public submissions → leads, routing, auto replies. */
@Injectable()
export class SiteFormsService {
  private readonly logger = new Logger(SiteFormsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly sites: SitesService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService: LeadsService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async siteOf(organizationId: string) {
    const site = await this.sites.findSite(organizationId);
    if (!site) throw new NotFoundException('No website yet — create one first');
    return site;
  }

  private async load(organizationId: string, id: string): Promise<SiteFormRow> {
    const [form] = await this.db
      .select()
      .from(siteForms)
      .where(and(eq(siteForms.id, id), eq(siteForms.organizationId, organizationId)));
    if (!form) throw new NotFoundException('Form not found');
    return form;
  }

  /** Stage and agent must belong to this org (a form never routes leads elsewhere). */
  private async checkRouting(organizationId: string, routing: ReturnType<typeof normalizeFormRouting>) {
    if (routing.stageId) {
      const [stage] = await this.db
        .select({ id: leadStages.id })
        .from(leadStages)
        .where(and(eq(leadStages.id, routing.stageId), eq(leadStages.organizationId, organizationId)));
      if (!stage) throw new BadRequestException('That lead stage is not in this workspace');
    }
    if (routing.assign === 'agent' && routing.agentId) {
      const [member] = await this.db
        .select({ id: organizationMemberships.id })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.userId, routing.agentId),
            eq(organizationMemberships.organizationId, organizationId),
          ),
        );
      if (!member) throw new BadRequestException('That agent is not in this workspace');
    }
  }

  // ------------------------------------------------------------ builder

  async list(organizationId: string, days = 30) {
    const site = await this.siteOf(organizationId);
    const forms = await this.db
      .select()
      .from(siteForms)
      .where(eq(siteForms.siteId, site.id))
      .orderBy(asc(siteForms.status), desc(siteForms.updatedAt));
    const conv = await this.conversion(organizationId, days);
    const byForm = new Map(conv.forms.map((f) => [f.formId, f]));
    return {
      forms: forms.map((f) => ({
        ...f,
        stats: byForm.get(f.id) ?? { submissions: 0, views: 0, rate: 0, pages: [] },
      })),
      days: conv.days,
    };
  }

  async get(organizationId: string, id: string) {
    const form = await this.load(organizationId, id);
    const pages = await this.db
      .select({ id: sitePages.id, title: sitePages.title, slug: sitePages.slug, blocks: sitePages.blocks, kind: sitePages.kind })
      .from(sitePages)
      .where(eq(sitePages.siteId, form.siteId));
    return {
      form,
      placedOn: pages
        .filter((p) => formIdsInBlocks(p.blocks).includes(id))
        .map((p) => ({ id: p.id, title: p.title, path: pagePath(p.slug), kind: p.kind })),
    };
  }

  async create(organizationId: string, userId: string | null, input: SiteFormInput) {
    const site = await this.siteOf(organizationId);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(siteForms)
      .where(eq(siteForms.siteId, site.id));
    if (n >= MAX_FORMS_PER_SITE)
      throw new BadRequestException(`A site can have up to ${MAX_FORMS_PER_SITE} forms`);
    const name = (input.name || '').trim().slice(0, 120);
    if (!name) throw new BadRequestException('Give the form a name');
    const fields =
      input.fields === undefined ? starterFormFields() : normalizeFormFields(input.fields);
    const error = formFieldsError(fields);
    if (error) throw new BadRequestException(error);
    const routing = normalizeFormRouting(input.routing);
    await this.checkRouting(organizationId, routing);
    const [form] = await this.db
      .insert(siteForms)
      .values({
        organizationId,
        siteId: site.id,
        name,
        fields,
        settings: normalizeFormSettings(input.settings),
        routing,
        createdById: userId,
      })
      .returning();
    return form;
  }

  async update(organizationId: string, id: string, input: SiteFormInput) {
    const form = await this.load(organizationId, id);
    const patch: Partial<typeof siteForms.$inferInsert> = { updatedAt: new Date() };
    if (input.name !== undefined) {
      const name = input.name.trim().slice(0, 120);
      if (!name) throw new BadRequestException('Give the form a name');
      patch.name = name;
    }
    if (input.fields !== undefined) {
      const fields = normalizeFormFields(input.fields);
      const error = formFieldsError(fields);
      if (error) throw new BadRequestException(error);
      patch.fields = fields;
    }
    if (input.settings !== undefined) patch.settings = normalizeFormSettings(input.settings);
    if (input.routing !== undefined) {
      const routing = normalizeFormRouting(input.routing);
      await this.checkRouting(organizationId, routing);
      patch.routing = routing;
    }
    if (input.status === 'active' || input.status === 'archived') patch.status = input.status;
    const [row] = await this.db.update(siteForms).set(patch).where(eq(siteForms.id, form.id)).returning();
    await this.sites.invalidateSite(organizationId);
    return row;
  }

  /** Delete a form (owner/admin). Past submissions stay, without their form. */
  async remove(organizationId: string, id: string, role: string) {
    if (!isSocialApprover(role))
      throw new ForbiddenException('Only the owner or an admin can delete a form');
    const form = await this.load(organizationId, id);
    await this.db.delete(siteForms).where(eq(siteForms.id, form.id));
    await this.sites.invalidateSite(organizationId);
    return { ok: true, id };
  }

  // ------------------------------------------------------------ submissions & conversion

  async submissions(organizationId: string, actor: FormActor, q: SubmissionsQuery = {}) {
    const site = await this.siteOf(organizationId);
    const days = Math.min(365, Math.max(1, q.days || 30));
    const since = new Date(Date.now() - days * 86_400_000);
    const limit = Math.min(200, Math.max(1, q.limit || 50));
    const offset = Math.max(0, q.offset || 0);
    const seeAll = ALL_SUBMISSIONS_ROLES.has(actor.role);
    if (!seeAll && !actor.userId) return { rows: [], total: 0, seeAll };
    const where = and(
      eq(siteFormSubmissions.siteId, site.id),
      gte(siteFormSubmissions.createdAt, since),
      q.formId ? eq(siteFormSubmissions.formId, q.formId) : undefined,
      q.pageId ? eq(siteFormSubmissions.pageId, q.pageId) : undefined,
      seeAll ? undefined : eq(leads.assignedUserId, actor.userId!),
    );
    const rows = await this.db
      .select({
        id: siteFormSubmissions.id,
        createdAt: siteFormSubmissions.createdAt,
        formId: siteFormSubmissions.formId,
        formName: siteForms.name,
        path: siteFormSubmissions.path,
        pageId: siteFormSubmissions.pageId,
        outcome: siteFormSubmissions.outcome,
        answers: siteFormSubmissions.answers,
        utm: siteFormSubmissions.utm,
        replies: siteFormSubmissions.replies,
        host: siteFormSubmissions.host,
        leadId: siteFormSubmissions.leadId,
        leadName: leads.name,
        leadAssignedUserId: leads.assignedUserId,
      })
      .from(siteFormSubmissions)
      .leftJoin(siteForms, eq(siteForms.id, siteFormSubmissions.formId))
      .leftJoin(leads, eq(leads.id, siteFormSubmissions.leadId))
      .where(where)
      .orderBy(desc(siteFormSubmissions.createdAt))
      .limit(limit)
      .offset(offset);
    const [{ total }] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(siteFormSubmissions)
      .leftJoin(leads, eq(leads.id, siteFormSubmissions.leadId))
      .where(where);
    return { rows, total, seeAll, days };
  }

  /**
   * Conversion per form (submissions ÷ views of the pages it is on) and per page
   * (form submissions ÷ views), over the last `days`.
   */
  async conversion(organizationId: string, days = 30) {
    const site = await this.siteOf(organizationId);
    days = Math.min(365, Math.max(1, days));
    const since = new Date(Date.now() - days * 86_400_000);
    const sinceDay = since.toISOString().slice(0, 10);
    const pages = await this.db
      .select({ id: sitePages.id, title: sitePages.title, slug: sitePages.slug, kind: sitePages.kind, blocks: sitePages.blocks, hidden: sitePages.hidden })
      .from(sitePages)
      .where(eq(sitePages.siteId, site.id));
    const views = await this.db
      .select({ path: siteDailyStats.path, n: sql<number>`sum(${siteDailyStats.count})::int` })
      .from(siteDailyStats)
      .where(and(eq(siteDailyStats.siteId, site.id), gte(siteDailyStats.day, sinceDay), eq(siteDailyStats.kind, 'view')))
      .groupBy(siteDailyStats.path);
    const viewsOf = new Map(views.map((v) => [v.path, Number(v.n)]));
    const subs = await this.db
      .select({ formId: siteFormSubmissions.formId, path: siteFormSubmissions.path, n: sql<number>`count(*)::int` })
      .from(siteFormSubmissions)
      .where(and(eq(siteFormSubmissions.siteId, site.id), gte(siteFormSubmissions.createdAt, since)))
      .groupBy(siteFormSubmissions.formId, siteFormSubmissions.path);
    const forms = await this.db
      .select({ id: siteForms.id, name: siteForms.name })
      .from(siteForms)
      .where(eq(siteForms.siteId, site.id));

    const formRows = forms.map((f) => {
      const on = pages.filter((p) => formIdsInBlocks(p.blocks).includes(f.id));
      const v = on.reduce((sum, p) => sum + (viewsOf.get(pagePath(p.slug)) ?? 0), 0);
      const s = subs.filter((r) => r.formId === f.id).reduce((sum, r) => sum + Number(r.n), 0);
      return {
        formId: f.id,
        name: f.name,
        submissions: s,
        views: v,
        rate: conversionRate(s, v),
        pages: on.map((p) => pagePath(p.slug)),
      };
    });
    const pageRows = pages
      .map((p) => {
        const path = pagePath(p.slug);
        const s = subs.filter((r) => r.path === path).reduce((sum, r) => sum + Number(r.n), 0);
        const v = viewsOf.get(path) ?? 0;
        return { pageId: p.id, title: p.title, path, kind: p.kind, live: !p.hidden, views: v, submissions: s, rate: conversionRate(s, v) };
      })
      .sort((a, b) => b.submissions - a.submissions || b.views - a.views);
    const total = subs.reduce((sum, r) => sum + Number(r.n), 0);
    const totalViews = [...viewsOf.values()].reduce((a, b) => a + b, 0);
    return {
      days,
      totals: { submissions: total, views: totalViews, rate: conversionRate(total, totalViews) },
      forms: formRows,
      pages: pageRows,
    };
  }

  // ------------------------------------------------------------ public

  private async rateLimited(key: string, limit: number, windowSeconds: number) {
    try {
      const client = this.redis.getClient();
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, windowSeconds);
      return n > limit;
    } catch {
      return false; // never block visitors because Redis hiccuped
    }
  }

  /** A visitor sends a website form → a lead (routing applied) + a submission + auto replies. */
  async submit(
    subdomain: string,
    formId: string,
    body: FormSubmitInput,
    ctx: { ip: string; userAgent?: string; host?: string },
  ) {
    // Honeypot: real visitors never fill the hidden field. Pretend success, store nothing.
    if (typeof body.website === 'string' && body.website.trim()) return { ok: true };
    const payload = await this.sites.publicPayload(subdomain);
    if (!payload) throw new NotFoundException('Site not found');
    const { siteId, organizationId } = payload._ids;
    const [form] = await this.db
      .select()
      .from(siteForms)
      .where(and(eq(siteForms.id, formId), eq(siteForms.siteId, siteId), eq(siteForms.status, 'active')));
    if (!form) throw new NotFoundException('This form is no longer open');
    if (
      (await this.rateLimited(`site:rl:form:${form.id}:${ctx.ip}`, SUBMIT_RATE_PER_10_MIN, 600)) ||
      (await this.rateLimited(`site:rl:lead:${siteId}:${ctx.ip}`, SUBMIT_RATE_PER_10_MIN * 2, 600))
    ) {
      throw new BadRequestException('Too many messages — please try again in a few minutes');
    }
    const check = checkAnswers(form.fields, body.answers);
    if (!check.ok)
      throw new BadRequestException({ message: Object.values(check.errors)[0], errors: check.errors });
    const answers = check.answers;
    const path = normalizePath(body.path || '/');
    const landing = payload._landing?.[path];
    const utm = cleanUtm(body.utm ?? body.click, landing?.campaign);
    const input = leadInputFromAnswers(form, answers, { path, utm, landingPage: landing ? path : null });

    let leadId: string | null = null;
    let outcome: 'new' | 'existing' = 'new';
    try {
      const lead = await this.leadsService.create(organizationId, null, input as never);
      leadId = (lead as { id?: string } | null)?.id ?? null;
    } catch (err) {
      // The phone already belongs to an agent's lead: the enquiry still reached the team.
      if (!(err instanceof ConflictException)) throw err;
      outcome = 'existing';
      leadId = await this.existingLeadId(organizationId, input.phone, input.email);
    }
    const [submission] = await this.db
      .insert(siteFormSubmissions)
      .values({
        organizationId,
        siteId,
        formId: form.id,
        pageId: payload._pageIds?.[path] ?? null,
        path,
        leadId,
        outcome,
        answers,
        utm,
        host: ctx.host ? ctx.host.slice(0, 255) : null,
      })
      .returning({ id: siteFormSubmissions.id });

    if (body.click && this.events && input.phone) {
      const click: MetaWebClickEvent = {
        organizationId,
        leadId,
        phone: input.phone,
        click: body.click,
        userAgent: ctx.userAgent ?? null,
        ip: ctx.ip,
        origin: 'site_form',
      };
      this.events.emit(META_WEB_CLICK_EVENT, click);
    }
    await this.sites.recordEvent(subdomain, path, 'form_submit', ctx.ip);
    if (leadId && outcome === 'new')
      void this.autoReply(organizationId, form, leadId, submission.id).catch((err) =>
        this.logger.warn(`Form auto reply failed: ${(err as Error).message}`),
      );
    return {
      ok: true,
      thankYouMessage: form.settings.thankYouMessage || null,
      redirectUrl: form.settings.redirectUrl || null,
    };
  }

  private async existingLeadId(organizationId: string, phone?: string, email?: string) {
    if (!phone && !email) return null;
    const [row] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          or(
            phone ? sql`right(regexp_replace(coalesce(${leads.phone}, ''), '\\D', '', 'g'), 10) = ${phone.slice(-10)}` : undefined,
            email ? eq(leads.email, email) : undefined,
          ),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  }

  /** The form's auto WhatsApp / email reply to a new lead. Never blocks or fails the submission. */
  async autoReply(organizationId: string, form: SiteFormRow, leadId: string, submissionId: string) {
    const wa = form.routing.autoWhatsapp;
    const em = form.routing.autoEmail;
    if (!wa?.enabled && !em?.enabled) return {};
    const [lead] = await this.db
      .select({ id: leads.id, name: leads.name, email: leads.email, conversationId: leads.conversationId, assignedUserId: leads.assignedUserId })
      .from(leads)
      .where(eq(leads.id, leadId));
    if (!lead) return {};
    const [profile] = await this.db
      .select({ companyName: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const vars = { name: lead.name?.split(' ')[0], form: form.name, business: profile?.companyName ?? '' };
    const replies: Record<string, string> = {};
    if (wa?.enabled && wa.text) {
      replies.whatsapp = await this.sendWhatsapp(organizationId, lead.conversationId, fillReply(wa.text, vars));
    }
    if (em?.enabled && em.subject && em.text) {
      replies.email = await this.sendEmail(organizationId, lead, fillReply(em.subject, vars), fillReply(em.text, vars));
    }
    await this.db.update(siteFormSubmissions).set({ replies }).where(eq(siteFormSubmissions.id, submissionId));
    return replies;
  }

  /** Swapped in tests. */
  sendWhatsapp = async (organizationId: string, conversationId: string | null, text: string): Promise<string> => {
    if (!conversationId) return 'skipped: no WhatsApp chat for this number';
    if (!this.moduleRef) return 'skipped: not available';
    const { InboxService } = await import('../inbox/inbox.service.js');
    const inbox = this.moduleRef.get(InboxService, { strict: false });
    try {
      await inbox.sendMessage(organizationId, 'system', conversationId, text, { isFormAutoReply: true });
      return 'sent';
    } catch (err) {
      return `skipped: ${(err as Error).message}`.slice(0, 200);
    }
  };

  /** Swapped in tests. */
  sendEmail = async (
    organizationId: string,
    lead: { id: string; email: string | null; assignedUserId: string | null },
    subject: string,
    text: string,
  ): Promise<string> => {
    if (!lead.email) return 'skipped: no email address';
    if (!this.moduleRef) return 'skipped: not available';
    const senderId = lead.assignedUserId ?? (await this.ownerId(organizationId));
    if (!senderId) return 'skipped: no sender';
    const { EmailComposeService } = await import('../email/services/email-compose.service.js');
    const compose = this.moduleRef.get(EmailComposeService, { strict: false });
    try {
      await compose.composeToLead({ userId: senderId, organizationId, role: 'owner' }, { leadId: lead.id, subject, text });
      return 'sent';
    } catch (err) {
      return `skipped: ${(err as Error).message}`.slice(0, 200);
    }
  };

  private async ownerId(organizationId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, organizationId), inArray(organizationMemberships.role, ['owner'])))
      .limit(1);
    return row?.userId ?? null;
  }

  /** Is the site published (live pages need it). */
  async sitePublished(organizationId: string) {
    const [row] = await this.db.select({ status: sites.status }).from(sites).where(eq(sites.organizationId, organizationId));
    return row?.status === 'published';
  }
}
