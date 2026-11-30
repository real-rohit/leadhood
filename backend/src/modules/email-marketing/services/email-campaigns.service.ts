import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailAudiences,
  emailCampaignEvents,
  emailCampaignRecipients,
  emailCampaigns,
  type EmailBlock,
  type EmailFollowupStep,
} from '../../../core/database/schema/email_marketing.js';
import { leads } from '../../../core/database/schema/leads.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { normalizeEmailAddress } from '../../email/utils/email-address.util.js';
import { normalizeEmailBlocks } from '../utils/email-blocks.util.js';
import { collectLinks, readinessProblems } from '../utils/email-render.util.js';
import { mergeDataFor, sampleMergeData } from '../utils/merge-fields.util.js';
import { MAX_TEST_RECIPIENTS, newRecipientToken, publicAppBase } from '../utils/email-delivery.util.js';
import { aiDraftToContent, EMAIL_DRAFT_SCHEMA, EMAIL_DRAFT_SYSTEM, emailDraftPrompt, type AiEmailDraft } from '../utils/email-ai.util.js';
import { EMAIL_AI_OPERATION, EMAIL_CAMPAIGNS_QUEUE, type EmailCampaignJob } from '../email-marketing.constants.js';
import { EmailAudiencesService } from './email-audiences.service.js';
import { EmailTemplatesService } from './email-templates.service.js';
import { EmailCampaignSenderService } from './email-campaign-sender.service.js';
import { ColdEmailService } from './cold-email.service.js';
import { cleanSteps, coldContentProblems, coldSendingOn } from '../utils/cold-email.util.js';
import {
  EmailMarketingSettingsService,
  assertCanSend,
  canSendEmailMarketing,
  type EmailMarketingActor,
} from './email-marketing-settings.service.js';

export type CampaignInput = {
  name?: string;
  goal?: string | null;
  templateId?: string | null;
  audienceId?: string | null;
  fromAddressId?: string | null;
  fromName?: string | null;
  replyTo?: string | null;
  subject?: string;
  preheader?: string;
  blocks?: unknown;
  /** Create only: 'cold' = to a Prospecting list, with the cold rules. */
  kind?: string;
  /** Cold campaigns: up to 2 follow-ups ({ afterDays, subject, blocks }). */
  steps?: unknown;
};

const EDITABLE = ['draft', 'scheduled', 'paused'];

/** Click redirects only go to links in the sent mails: the first one and every follow-up. */
function linksOf(blocks: EmailBlock[], steps: EmailFollowupStep[]): string[] {
  return collectLinks([...blocks, ...steps.flatMap((st) => st.blocks)]);
}

@Injectable()
export class EmailCampaignsService {
  private readonly logger = new Logger(EmailCampaignsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: EmailMarketingSettingsService,
    private readonly audiences: EmailAudiencesService,
    private readonly templates: EmailTemplatesService,
    private readonly sender: EmailCampaignSenderService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    @InjectQueue(EMAIL_CAMPAIGNS_QUEUE)
    private readonly queue: Queue<EmailCampaignJob>,
    @Optional() private readonly cold?: ColdEmailService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ───────────── read ─────────────

  private async statsFor(ids: string[]) {
    if (!ids.length) return new Map<string, CampaignStats>();
    const rows = await this.db
      .select({
        campaignId: emailCampaignRecipients.campaignId,
        total: sql<number>`count(*)::int`,
        pending: sql<number>`count(*) filter (where ${emailCampaignRecipients.status} in ('pending','sending'))::int`,
        sent: sql<number>`count(*) filter (where ${emailCampaignRecipients.status} = 'sent')::int`,
        failed: sql<number>`count(*) filter (where ${emailCampaignRecipients.status} = 'failed')::int`,
        skipped: sql<number>`count(*) filter (where ${emailCampaignRecipients.status} = 'skipped')::int`,
        opened: sql<number>`count(*) filter (where ${emailCampaignRecipients.openedAt} is not null)::int`,
        clicked: sql<number>`count(*) filter (where ${emailCampaignRecipients.clickedAt} is not null)::int`,
        unsubscribed: sql<number>`count(*) filter (where ${emailCampaignRecipients.unsubscribedAt} is not null)::int`,
        bounced: sql<number>`count(*) filter (where ${emailCampaignRecipients.bouncedAt} is not null)::int`,
        replied: sql<number>`count(*) filter (where ${emailCampaignRecipients.repliedAt} is not null)::int`,
      })
      .from(emailCampaignRecipients)
      .where(inArray(emailCampaignRecipients.campaignId, ids))
      .groupBy(emailCampaignRecipients.campaignId);
    return new Map(rows.map((r) => [r.campaignId, r as CampaignStats]));
  }

  async list(organizationId: string, opts: { status?: string; limit?: number } = {}) {
    const where = opts.status
      ? and(eq(emailCampaigns.organizationId, organizationId), eq(emailCampaigns.status, opts.status as any))
      : eq(emailCampaigns.organizationId, organizationId);
    const rows = await this.db
      .select({
        id: emailCampaigns.id,
        name: emailCampaigns.name,
        status: emailCampaigns.status,
        kind: emailCampaigns.kind,
        subject: emailCampaigns.subject,
        audienceId: emailCampaigns.audienceId,
        audienceName: emailAudiences.name,
        scheduledAt: emailCampaigns.scheduledAt,
        startedAt: emailCampaigns.startedAt,
        completedAt: emailCampaigns.completedAt,
        createdById: emailCampaigns.createdById,
        createdAt: emailCampaigns.createdAt,
        updatedAt: emailCampaigns.updatedAt,
        lastError: emailCampaigns.lastError,
      })
      .from(emailCampaigns)
      .leftJoin(emailAudiences, eq(emailAudiences.id, emailCampaigns.audienceId))
      .where(where)
      .orderBy(desc(emailCampaigns.createdAt))
      .limit(Math.min(200, Math.max(1, opts.limit || 100)));
    const stats = await this.statsFor(rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, stats: stats.get(r.id) || emptyStats() }));
  }

  async getRow(organizationId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(emailCampaigns)
      .where(and(eq(emailCampaigns.id, id), eq(emailCampaigns.organizationId, organizationId)));
    if (!row) throw new NotFoundException('Email campaign not found');
    return row;
  }

  async get(organizationId: string, id: string) {
    const row = await this.getRow(organizationId, id);
    const stats = (await this.statsFor([id])).get(id) || emptyStats();
    return { ...row, stats, problems: await this.problems(organizationId, row) };
  }

  private async problems(
    organizationId: string,
    row: { subject: string; blocks: EmailBlock[]; audienceId: string | null; fromAddressId: string | null; kind?: string; steps?: EmailFollowupStep[] },
  ) {
    const s = await this.settings.get(organizationId);
    const fromOk = row.fromAddressId
      ? (await this.settings.listFromAddresses(organizationId)).some((a) => a.id === row.fromAddressId)
      : false;
    const out = readinessProblems({
      subject: row.subject,
      blocks: row.blocks,
      audienceId: row.audienceId,
      fromAddressId: fromOk ? row.fromAddressId : null,
      postalAddress: s.postalAddress,
      businessName: s.businessName,
    });
    const audience = row.audienceId ? await this.audiences.get(organizationId, row.audienceId).catch(() => null) : null;
    const prospectAudience = audience?.source === 'prospect_list';
    if (row.kind !== 'cold') {
      // People in a Prospecting list never asked for mail: only a cold campaign (with its rules) may mail them.
      if (prospectAudience) out.push('prospect_audience_cold_only');
      return out;
    }
    if (audience && !prospectAudience) out.push('cold_audience');
    if (!s.coldEnabled) out.push('cold_not_enabled');
    if (fromOk && !(await this.cold?.isColdAddress(organizationId, row.fromAddressId))) out.push('cold_domain');
    const content = [row.blocks, ...(row.steps || []).map((st) => st.blocks)].flatMap((b) => coldContentProblems(b));
    out.push(...new Set(content));
    if (!coldSendingOn()) out.push('cold_sending_off');
    return out;
  }

  // ───────────── write ─────────────

  private assertOwnDraft(actor: EmailMarketingActor, row: { createdById: string | null }) {
    if (!canSendEmailMarketing(actor.role) && row.createdById !== actor.userId) {
      throw new ForbiddenException('Agents can only change their own drafts');
    }
  }

  private async cleanInput(organizationId: string, input: CampaignInput) {
    const set: Record<string, unknown> = {};
    if (input.name !== undefined) {
      const name = String(input.name).trim().slice(0, 255);
      if (!name) throw new BadRequestException('Campaign name is required');
      set.name = name;
    }
    if (input.goal !== undefined) set.goal = input.goal ? String(input.goal).slice(0, 2000) : null;
    if (input.subject !== undefined) set.subject = String(input.subject).replace(/[\r\n]+/g, ' ').trim().slice(0, 255);
    if (input.preheader !== undefined) set.preheader = String(input.preheader).trim().slice(0, 255);
    if (input.blocks !== undefined) set.blocks = normalizeEmailBlocks(input.blocks);
    if (input.fromName !== undefined) set.fromName = input.fromName ? String(input.fromName).trim().slice(0, 255) : null;
    if (input.replyTo !== undefined) {
      const r = input.replyTo ? normalizeEmailAddress(input.replyTo) : null;
      if (input.replyTo && !r) throw new BadRequestException('Reply-to is not a valid email address');
      set.replyTo = r;
    }
    if (input.audienceId !== undefined) {
      if (input.audienceId) await this.audiences.get(organizationId, input.audienceId);
      set.audienceId = input.audienceId || null;
    }
    if (input.fromAddressId !== undefined) {
      if (input.fromAddressId) await this.settings.requireFromAddress(organizationId, input.fromAddressId);
      set.fromAddressId = input.fromAddressId || null;
    }
    if (input.templateId) {
      const t = await this.templates.get(organizationId, input.templateId);
      set.templateId = t.id;
      if (input.subject === undefined && t.subject) set.subject = t.subject;
      if (input.preheader === undefined) set.preheader = t.preheader;
      if (input.blocks === undefined) set.blocks = t.blocks;
    }
    if (input.steps !== undefined) set.steps = cleanSteps(input.steps);
    return set;
  }

  async create(actor: EmailMarketingActor, input: CampaignInput) {
    if (!input.name || !String(input.name).trim()) throw new BadRequestException('Campaign name is required');
    const set = await this.cleanInput(actor.organizationId, input);
    set.kind = input.kind === 'cold' ? 'cold' : 'standard';
    if (set.kind !== 'cold') delete set.steps;
    set.links = linksOf((set.blocks as EmailBlock[] | undefined) ?? [], (set.steps as EmailFollowupStep[] | undefined) ?? []);
    if (set.fromAddressId === undefined) {
      const s = await this.settings.get(actor.organizationId);
      const from = (await this.settings.listFromAddresses(actor.organizationId)).find((a) => a.id === s.defaultFromAddressId)
        || (await this.settings.listFromAddresses(actor.organizationId))[0];
      set.fromAddressId = from?.id || null;
    }
    const [row] = await this.db
      .insert(emailCampaigns)
      .values({
        organizationId: actor.organizationId,
        name: String(set.name),
        ...set,
        status: 'draft',
        createdById: actor.userId,
        createdByEmployeeId: actor.employeeId || null,
      } as any)
      .returning();
    return this.get(actor.organizationId, row.id);
  }

  async update(actor: EmailMarketingActor, id: string, input: CampaignInput) {
    const row = await this.getRow(actor.organizationId, id);
    this.assertOwnDraft(actor, row);
    if (!EDITABLE.includes(row.status)) throw new BadRequestException(`A ${row.status} campaign cannot be changed. Duplicate it instead.`);
    const set = await this.cleanInput(actor.organizationId, input);
    if (row.kind !== 'cold') delete set.steps;
    if (set.blocks || set.steps)
      set.links = linksOf((set.blocks as EmailBlock[] | undefined) ?? row.blocks, (set.steps as EmailFollowupStep[] | undefined) ?? row.steps);
    await this.db
      .update(emailCampaigns)
      .set({ ...set, updatedAt: new Date() } as any)
      .where(and(eq(emailCampaigns.id, id), eq(emailCampaigns.organizationId, actor.organizationId)));
    return this.get(actor.organizationId, id);
  }

  async duplicate(actor: EmailMarketingActor, id: string) {
    const r = await this.getRow(actor.organizationId, id);
    return this.create(actor, {
      name: `${r.name} (copy)`.slice(0, 255),
      goal: r.goal,
      audienceId: r.audienceId,
      fromAddressId: r.fromAddressId,
      fromName: r.fromName,
      replyTo: r.replyTo,
      subject: r.subject,
      preheader: r.preheader,
      blocks: r.blocks,
      kind: r.kind,
      steps: r.steps,
    });
  }

  async remove(actor: EmailMarketingActor, id: string) {
    assertCanSend(actor, 'delete email campaigns');
    const row = await this.getRow(actor.organizationId, id);
    if (!['draft', 'cancelled'].includes(row.status)) {
      throw new BadRequestException('Only drafts and cancelled campaigns can be deleted (sent ones keep their report).');
    }
    await this.db.delete(emailCampaigns).where(eq(emailCampaigns.id, id));
    return { deleted: true };
  }

  /** Save the campaign's content as a reusable template. */
  async saveAsTemplate(actor: EmailMarketingActor, id: string, name?: string) {
    const r = await this.getRow(actor.organizationId, id);
    return this.templates.create(actor, { name: (name || r.name).slice(0, 255), subject: r.subject, preheader: r.preheader, blocks: r.blocks });
  }

  // ───────────── preview / test ─────────────

  private async mergeForPreview(organizationId: string, leadId?: string | null, email?: string) {
    const s = await this.settings.get(organizationId);
    if (leadId) {
      const [lead] = await this.db
        .select({ name: leads.name, email: leads.email, phone: leads.phone, company: leads.company })
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));
      if (lead) return mergeDataFor({ ...lead, email: lead.email || email || 'you@example.com', businessName: s.businessName });
    }
    return sampleMergeData(s.businessName, email);
  }

  /** Rendered HTML + text as the recipient sees it (no tracking). Unsaved content may be passed. */
  async preview(
    organizationId: string,
    input: { campaignId?: string; templateId?: string; subject?: string; preheader?: string; blocks?: unknown; leadId?: string },
  ) {
    let content = { subject: input.subject ?? '', preheader: input.preheader ?? '', blocks: normalizeEmailBlocks(input.blocks) };
    if (input.campaignId && input.blocks === undefined) {
      const r = await this.getRow(organizationId, input.campaignId);
      content = { subject: input.subject ?? r.subject, preheader: input.preheader ?? r.preheader, blocks: r.blocks };
    } else if (input.templateId && input.blocks === undefined) {
      const t = await this.templates.get(organizationId, input.templateId);
      content = { subject: input.subject ?? t.subject, preheader: input.preheader ?? t.preheader, blocks: t.blocks };
    }
    const merge = await this.mergeForPreview(organizationId, input.leadId);
    merge.unsubscribe_url = `${publicAppBase()}/unsubscribe/preview`;
    const products = await this.sender.productsFor(organizationId, content.blocks);
    const { rendered } = await this.sender.render(
      { organizationId, content, from: { id: '', address: '', displayName: null }, to: { email: merge.email }, merge, test: true },
      products,
    );
    return rendered;
  }

  async testSend(actor: EmailMarketingActor, id: string, body: { to?: string[] | string; leadId?: string }) {
    const row = await this.getRow(actor.organizationId, id);
    this.assertOwnDraft(actor, row);
    const list = (Array.isArray(body.to) ? body.to : String(body.to || '').split(/[,;\s]+/))
      .map((e) => normalizeEmailAddress(e))
      .filter((e): e is string => !!e);
    const to = [...new Set(list)];
    if (!to.length) throw new BadRequestException('Give at least one email address for the test');
    if (to.length > MAX_TEST_RECIPIENTS) throw new BadRequestException(`A test goes to at most ${MAX_TEST_RECIPIENTS} addresses`);
    if (!row.subject.trim() || !row.blocks.length) throw new BadRequestException('Add a subject and some content first');
    if (!row.fromAddressId) throw new BadRequestException('Pick a sender address first');
    const from = await this.settings.requireFromAddress(actor.organizationId, row.fromAddressId);
    const products = await this.sender.productsFor(actor.organizationId, row.blocks);
    const results: Array<{ email: string; ok: boolean; error?: string }> = [];
    for (const email of to) {
      const merge = await this.mergeForPreview(actor.organizationId, body.leadId, email);
      merge.unsubscribe_url = `${publicAppBase()}/unsubscribe/preview`;
      const out = await this.sender.sendOne(
        { organizationId: actor.organizationId, content: row, from, fromName: row.fromName, replyTo: row.replyTo, to: { email }, merge, campaignId: row.id, test: true },
        products,
      );
      results.push({ email, ok: out.ok, error: out.error });
    }
    await this.db.update(emailCampaigns).set({ lastTestAt: new Date() }).where(eq(emailCampaigns.id, id));
    return { results };
  }

  // ───────────── lifecycle ─────────────

  private async assertReady(organizationId: string, row: Awaited<ReturnType<EmailCampaignsService['getRow']>>) {
    const problems = await this.problems(organizationId, row);
    if (problems.length) {
      throw new BadRequestException({ message: `The campaign is not ready: ${problems.join(', ')}`, problems });
    }
  }

  /** Snapshot the audience into recipient rows (once). Returns counts. */
  async prepareRecipients(organizationId: string, campaignId: string) {
    const row = await this.getRow(organizationId, campaignId);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(emailCampaignRecipients)
      .where(eq(emailCampaignRecipients.campaignId, campaignId));
    if (n > 0) return { prepared: false, total: n };
    if (!row.audienceId) throw new BadRequestException('Pick an audience first');
    const spec = await this.audiences.specOf(organizationId, row.audienceId);
    const { people } = await this.audiences.resolve(organizationId, spec);
    const [profile] = await this.db.select({ name: businessProfiles.companyName }).from(businessProfiles).where(eq(businessProfiles.organizationId, organizationId));
    const businessName = (await this.settings.get(organizationId)).businessName || profile?.name || '';
    const values = people
      // Rows without an email (or a duplicate) have no unique key: counted in the audience view only.
      .filter((p) => p.email && p.skip !== 'duplicate')
      .map((p) => ({
        campaignId,
        organizationId,
        leadId: p.leadId,
        email: p.email!,
        name: p.name,
        mergeData: mergeDataFor({ name: p.name, email: p.email!, phone: p.phone, company: p.company, businessName, fields: p.fields }),
        token: newRecipientToken(),
        status: (p.skip ? 'skipped' : 'pending') as 'skipped' | 'pending',
        skipReason: p.skip,
      }));
    for (let i = 0; i < values.length; i += 500) {
      await this.db.insert(emailCampaignRecipients).values(values.slice(i, i + 500)).onConflictDoNothing();
    }
    return { prepared: true, total: values.length, sendable: values.filter((v) => v.status === 'pending').length };
  }

  private async enqueue(organizationId: string, campaignId: string, delayMs = 0) {
    await this.queue.add(
      'batch',
      { organizationId, campaignId },
      { delay: Math.max(0, delayMs), jobId: `emc-${campaignId}-${Date.now()}`, removeOnComplete: true, removeOnFail: 100, attempts: 3, backoff: { type: 'exponential', delay: 30_000 } },
    );
  }

  /** Worker entry: a scheduled campaign whose time came, or the next batch. */
  async runBatch(organizationId: string, campaignId: string) {
    const row = await this.getRow(organizationId, campaignId).catch(() => null);
    if (!row) return { done: true };
    if (row.status === 'scheduled') {
      if (row.scheduledAt && row.scheduledAt.getTime() > Date.now() + 5_000) {
        // Rescheduled to later: this job is stale.
        return { done: true };
      }
      await this.beginSending(organizationId, row.id);
    } else if (row.status !== 'sending') {
      return { done: true };
    }
    const res = await this.sender.sendBatch(organizationId, campaignId);
    if (!res.stopped && res.remaining > 0) {
      const delay = res.waitMs ?? (res.allowance <= 0 ? 15_000 : res.sent >= res.allowance ? 5_000 : 1_000);
      await this.enqueue(organizationId, campaignId, delay);
    }
    return { done: res.stopped || res.remaining === 0, ...res };
  }

  private async beginSending(organizationId: string, campaignId: string) {
    try {
      const prep = await this.prepareRecipients(organizationId, campaignId);
      await this.db
        .update(emailCampaigns)
        .set({ status: 'sending', startedAt: new Date(), lastError: null, updatedAt: new Date() })
        .where(eq(emailCampaigns.id, campaignId));
      return prep;
    } catch (err: any) {
      await this.db
        .update(emailCampaigns)
        .set({ status: 'failed', lastError: String(err?.message || err).slice(0, 500), updatedAt: new Date() })
        .where(eq(emailCampaigns.id, campaignId));
      throw err;
    }
  }

  async sendNow(actor: EmailMarketingActor, id: string) {
    assertCanSend(actor);
    const row = await this.getRow(actor.organizationId, id);
    if (!['draft', 'scheduled'].includes(row.status)) throw new BadRequestException(`A ${row.status} campaign cannot be started`);
    await this.assertReady(actor.organizationId, row);
    const prep = await this.beginSending(actor.organizationId, id);
    await this.enqueue(actor.organizationId, id);
    return { ...(await this.get(actor.organizationId, id)), prepared: prep };
  }

  async schedule(actor: EmailMarketingActor, id: string, when: string | Date) {
    assertCanSend(actor, 'schedule email campaigns');
    const row = await this.getRow(actor.organizationId, id);
    if (!['draft', 'scheduled'].includes(row.status)) throw new BadRequestException(`A ${row.status} campaign cannot be scheduled`);
    const at = new Date(when);
    if (Number.isNaN(at.getTime())) throw new BadRequestException('scheduledAt is not a date');
    if (at.getTime() < Date.now() + 60_000) throw new BadRequestException('Pick a time at least a minute from now (or send now)');
    if (at.getTime() > Date.now() + 180 * 86400_000) throw new BadRequestException('Schedule within the next 180 days');
    await this.assertReady(actor.organizationId, row);
    await this.db
      .update(emailCampaigns)
      .set({ status: 'scheduled', scheduledAt: at, updatedAt: new Date() })
      .where(eq(emailCampaigns.id, id));
    await this.enqueue(actor.organizationId, id, at.getTime() - Date.now());
    return this.get(actor.organizationId, id);
  }

  /** Scheduled → back to draft. */
  async unschedule(actor: EmailMarketingActor, id: string) {
    assertCanSend(actor, 'change scheduled campaigns');
    const row = await this.getRow(actor.organizationId, id);
    if (row.status !== 'scheduled') throw new BadRequestException('The campaign is not scheduled');
    await this.db.update(emailCampaigns).set({ status: 'draft', scheduledAt: null, updatedAt: new Date() }).where(eq(emailCampaigns.id, id));
    return this.get(actor.organizationId, id);
  }

  async pause(actor: EmailMarketingActor, id: string) {
    assertCanSend(actor, 'pause email campaigns');
    const row = await this.getRow(actor.organizationId, id);
    if (row.status !== 'sending') throw new BadRequestException('Only a sending campaign can be paused');
    await this.db.update(emailCampaigns).set({ status: 'paused', updatedAt: new Date() }).where(eq(emailCampaigns.id, id));
    return this.get(actor.organizationId, id);
  }

  async resume(actor: EmailMarketingActor, id: string) {
    assertCanSend(actor, 'resume email campaigns');
    const row = await this.getRow(actor.organizationId, id);
    if (row.status !== 'paused') throw new BadRequestException('Only a paused campaign can be resumed');
    await this.assertReady(actor.organizationId, row);
    // Rows a crashed batch left half-claimed go back to the queue.
    await this.db
      .update(emailCampaignRecipients)
      .set({ status: 'pending' })
      .where(and(eq(emailCampaignRecipients.campaignId, id), eq(emailCampaignRecipients.status, 'sending')));
    await this.db.update(emailCampaigns).set({ status: 'sending', lastError: null, updatedAt: new Date() }).where(eq(emailCampaigns.id, id));
    await this.enqueue(actor.organizationId, id);
    return this.get(actor.organizationId, id);
  }

  async cancel(actor: EmailMarketingActor, id: string) {
    assertCanSend(actor, 'cancel email campaigns');
    const row = await this.getRow(actor.organizationId, id);
    if (!['scheduled', 'sending', 'paused'].includes(row.status)) throw new BadRequestException(`A ${row.status} campaign cannot be cancelled`);
    await this.db.update(emailCampaigns).set({ status: 'cancelled', completedAt: new Date(), updatedAt: new Date() }).where(eq(emailCampaigns.id, id));
    await this.db
      .update(emailCampaignRecipients)
      .set({ status: 'skipped', skipReason: 'cancelled' })
      .where(and(eq(emailCampaignRecipients.campaignId, id), inArray(emailCampaignRecipients.status, ['pending', 'sending'])));
    return this.get(actor.organizationId, id);
  }

  // ───────────── report ─────────────

  async report(organizationId: string, id: string) {
    const c = await this.get(organizationId, id);
    const s = c.stats;
    const delivered = s.sent;
    const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);
    const skipRows = await this.db
      .select({ reason: emailCampaignRecipients.skipReason, n: sql<number>`count(*)::int` })
      .from(emailCampaignRecipients)
      .where(and(eq(emailCampaignRecipients.campaignId, id), eq(emailCampaignRecipients.status, 'skipped')))
      .groupBy(emailCampaignRecipients.skipReason);
    const linkRows = await this.db
      .select({ url: emailCampaignEvents.url, clicks: sql<number>`count(*)::int`, people: sql<number>`count(distinct ${emailCampaignEvents.recipientId})::int` })
      .from(emailCampaignEvents)
      .where(and(eq(emailCampaignEvents.campaignId, id), eq(emailCampaignEvents.type, 'click')))
      .groupBy(emailCampaignEvents.url)
      .orderBy(desc(sql`count(*)`))
      .limit(20);
    const timeline = await this.db
      .select({
        hour: sql<string>`to_char(date_trunc('hour', ${emailCampaignEvents.createdAt}), 'YYYY-MM-DD"T"HH24:00:00"Z"')`,
        opens: sql<number>`count(*) filter (where ${emailCampaignEvents.type} = 'open' and not ${emailCampaignEvents.machine})::int`,
        clicks: sql<number>`count(*) filter (where ${emailCampaignEvents.type} = 'click')::int`,
      })
      .from(emailCampaignEvents)
      .where(eq(emailCampaignEvents.campaignId, id))
      .groupBy(sql`1`)
      .orderBy(sql`1`)
      .limit(24 * 14);
    return {
      campaign: { id: c.id, name: c.name, status: c.status, subject: c.subject, startedAt: c.startedAt, completedAt: c.completedAt, scheduledAt: c.scheduledAt },
      totals: s,
      rates: {
        openRate: pct(s.opened, delivered),
        clickRate: pct(s.clicked, delivered),
        clickToOpenRate: pct(s.clicked, s.opened),
        unsubscribeRate: pct(s.unsubscribed, delivered),
        bounceRate: pct(s.bounced, s.sent + s.failed),
      },
      skipReasons: Object.fromEntries(skipRows.map((r) => [r.reason || 'other', r.n])),
      links: linkRows,
      timeline,
      note: 'Opens are a lower bound: many mail apps block images, and Apple Mail opens are counted apart as machine opens.',
    };
  }

  async recipients(organizationId: string, id: string, opts: { status?: string; activity?: string; limit?: number; offset?: number } = {}) {
    await this.getRow(organizationId, id);
    const conds = [eq(emailCampaignRecipients.campaignId, id)];
    if (opts.status) conds.push(eq(emailCampaignRecipients.status, opts.status as any));
    if (opts.activity === 'opened') conds.push(sql`${emailCampaignRecipients.openedAt} is not null`);
    if (opts.activity === 'clicked') conds.push(sql`${emailCampaignRecipients.clickedAt} is not null`);
    if (opts.activity === 'unsubscribed') conds.push(sql`${emailCampaignRecipients.unsubscribedAt} is not null`);
    if (opts.activity === 'bounced') conds.push(sql`${emailCampaignRecipients.bouncedAt} is not null`);
    if (opts.activity === 'replied') conds.push(sql`${emailCampaignRecipients.repliedAt} is not null`);
    const rows = await this.db
      .select({
        id: emailCampaignRecipients.id,
        leadId: emailCampaignRecipients.leadId,
        email: emailCampaignRecipients.email,
        name: emailCampaignRecipients.name,
        status: emailCampaignRecipients.status,
        skipReason: emailCampaignRecipients.skipReason,
        error: emailCampaignRecipients.error,
        sentAt: emailCampaignRecipients.sentAt,
        openedAt: emailCampaignRecipients.openedAt,
        openCount: emailCampaignRecipients.openCount,
        clickedAt: emailCampaignRecipients.clickedAt,
        clickCount: emailCampaignRecipients.clickCount,
        unsubscribedAt: emailCampaignRecipients.unsubscribedAt,
        bouncedAt: emailCampaignRecipients.bouncedAt,
        repliedAt: emailCampaignRecipients.repliedAt,
      })
      .from(emailCampaignRecipients)
      .where(and(...conds))
      .orderBy(emailCampaignRecipients.email)
      .limit(Math.min(500, Math.max(1, opts.limit || 100)))
      .offset(Math.max(0, opts.offset || 0));
    return { recipients: rows };
  }

  // ───────────── AI ─────────────

  /** AI writes subject, preheader and blocks for a goal. Nothing is saved or sent. */
  async aiWrite(organizationId: string, input: { goal: string; tone?: string; language?: string; productIds?: string[]; userId?: string | null }) {
    const goal = String(input.goal || '').trim();
    if (goal.length < 5) throw new BadRequestException('Describe the goal of the email in a few words');
    const s = await this.settings.get(organizationId);
    const [profile] = await this.db
      .select({ industry: businessProfiles.industry, description: businessProfiles.description, audience: businessProfiles.targetAudience })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    let draft: AiEmailDraft;
    try {
      draft = await this.ai.generateStructured<AiEmailDraft>(
        organizationId,
        EMAIL_AI_OPERATION,
        emailDraftPrompt({ goal: goal.slice(0, 2000), businessName: s.businessName, industry: profile?.industry, description: profile?.description, audience: profile?.audience, tone: input.tone, language: input.language }),
        EMAIL_DRAFT_SCHEMA,
        EMAIL_DRAFT_SYSTEM,
      );
    } catch (err: any) {
      this.logger.warn(`AI email draft failed for ${organizationId}: ${err?.message || err}`);
      throw new BadRequestException('The AI could not write the email right now. Try again in a minute.');
    }
    return aiDraftToContent(draft, input.productIds);
  }

  /** "Draft a campaign from a goal": AI content + a draft campaign (never sent). */
  async aiDraftCampaign(actor: EmailMarketingActor, input: { goal: string; name?: string; audienceId?: string | null; tone?: string; language?: string; productIds?: string[] }) {
    const content = await this.aiWrite(actor.organizationId, { ...input, userId: actor.userId });
    const campaign = await this.create(actor, {
      name: (input.name || content.subject || 'AI draft').slice(0, 255),
      goal: input.goal,
      audienceId: input.audienceId || null,
      subject: content.subject,
      preheader: content.preheader,
      blocks: content.blocks,
    });
    return { campaign, fillIns: content.fillIns, nextStep: 'Review the draft, send a test, then schedule or send it.' };
  }
}

export type CampaignStats = {
  total: number;
  pending: number;
  sent: number;
  failed: number;
  skipped: number;
  opened: number;
  clicked: number;
  unsubscribed: number;
  bounced: number;
  replied: number;
};

function emptyStats(): CampaignStats {
  return { total: 0, pending: 0, sent: 0, failed: 0, skipped: 0, opened: 0, clicked: 0, unsubscribed: 0, bounced: 0, replied: 0 };
}
