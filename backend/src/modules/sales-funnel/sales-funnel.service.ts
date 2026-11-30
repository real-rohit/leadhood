import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { leads, organizationMemberships, organizations, platformSettings, tasks, users } from '../../core/database/schema/index.js';
import { LeadsService } from '../leads/leads.service.js';
import { EmailSenderService } from '../email/services/email-sender.service.js';
import { mailServerConfig } from '../email/utils/mail-server-config.util.js';
import { cleanSignupAnswers, signupAnswersText } from '../onboarding/signup-brief.util.js';
import { isPhoneLoginEmail } from '../../shared/auth/phone-login.util.js';
import { cleanFeatureAnswers } from '../onboarding/signup-features.util.js';

/** tasks.source of the "wants marketing help" task on a sign-up lead (one per sign-up). */
export const SIGNUP_MARKETING_TASK_SOURCE = 'signup_marketing';
import { parseSignupWatch, signupWatchPatch, type SignupWatchSettings } from './signup-onboarding.util.js';

/** platform_settings key: which workspace gets Leadhood's own sales leads (sign-ups). */
const SETTINGS_KEY = 'sales_funnel';

export type SignupEvent = {
  organizationId: string;
  organizationName: string;
  userId: string;
  name: string;
  email: string;
  /** Null only for sign-ups from app builds without the phone field. */
  whatsappNumber: string | null;
  plan: string | null;
  /** How the owner signed up (WhatsApp code sign-ups may have only a placeholder login email). */
  signupVia?: 'email' | 'whatsapp_otp';
  /** Trial days given at sign-up (counted from the first WhatsApp connect). */
  trialDays?: number;
};

export type BillingActivatedEvent = { organizationId: string; plan: string; interval: string | null };

const plain = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
const digits = (v: unknown) => plain(v).replace(/\D/g, '');
const clip = (v: unknown, n: number) => plain(v).trim().slice(0, n);
const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Leadhood's own sales funnel: website sign-ups become leads in the
 * Leadhood workspace chosen in the System Console (never a customer's workspace), the
 * lead is marked paid on the first plan payment, and the owner gets welcome / live mails.
 */
@Injectable()
export class SalesFunnelService {
  private readonly logger = new Logger(SalesFunnelService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly leads: LeadsService,
    private readonly sender: EmailSenderService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async getSettings(): Promise<{
    organizationId: string | null;
    organizationName: string | null;
    signupWatch: SignupWatchSettings;
  }> {
    const [row] = await this.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, SETTINGS_KEY))
      .limit(1);
    const signupWatch = parseSignupWatch(row?.value?.signupWatch);
    const organizationId = typeof row?.value?.organizationId === 'string' ? row.value.organizationId : null;
    if (!organizationId) return { organizationId: null, organizationName: null, signupWatch };
    const rows = (await this.db.execute(sql`
      SELECT coalesce(nullif(trim(bp.company_name), ''), o.slug) AS name
      FROM organizations o
      LEFT JOIN business_profiles bp ON bp.organization_id = o.id
      WHERE o.id = ${organizationId}
      LIMIT 1`)) as unknown as Array<{ name: string }>;
    return { organizationId, organizationName: rows[0]?.name ?? null, signupWatch };
  }

  /** Super admin: set (or clear with null) the workspace that receives Leadhood's sales leads. */
  async setSettings(organizationId: string | null, updatedBy: string | null) {
    if (organizationId) {
      const [org] = await this.db
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      if (!org) throw new NotFoundException('Organization not found');
    }
    await this.mergeSettings({ organizationId }, updatedBy);
    return this.getSettings();
  }

  /**
   * Super admin: the sign-up onboarding watch (stuck-task rule, milestone notes). Only the
   * fields sent change; the rest stays as saved.
   */
  async setSignupWatch(input: unknown, updatedBy: string | null) {
    const patch = signupWatchPatch(input);
    if (!Object.keys(patch).length) throw new BadRequestException('Nothing to change');
    const { signupWatch: current, organizationId: salesOrg } = await this.getSettings();
    if (patch.defaultTelecallerUserId) {
      const [member] = salesOrg
        ? await this.db
            .select({ userId: organizationMemberships.userId })
            .from(organizationMemberships)
            .where(
              and(
                eq(organizationMemberships.organizationId, salesOrg),
                eq(organizationMemberships.userId, patch.defaultTelecallerUserId),
                isNull(organizationMemberships.blockedAt),
              ),
            )
            .limit(1)
        : [];
      if (!member) throw new BadRequestException('The default telecaller must be a member of the Leadhood workspace.');
    }
    await this.mergeSettings({ signupWatch: { ...current, ...patch } }, updatedBy);
    return this.getSettings();
  }

  /**
   * The step rules' cut-over time, set once (first watch run after this release): sign-ups
   * before it keep the older rules, so existing sign-ups see no change.
   */
  async ensureStepRulesFrom(now = new Date()): Promise<string> {
    const current = (await this.getSettings()).signupWatch;
    if (current.stepRulesFrom) return current.stepRulesFrom;
    const at = now.toISOString();
    await this.mergeSettings({ signupWatch: { ...current, stepRulesFrom: at } }, null);
    return at;
  }

  /** Top-level keys merge into the saved value (one setting never wipes another). */
  private async mergeSettings(patch: Record<string, unknown>, updatedBy: string | null) {
    await this.db
      .insert(platformSettings)
      .values({ key: SETTINGS_KEY, value: patch, updatedBy })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: {
          value: sql`COALESCE(${platformSettings.value}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
          updatedBy,
          updatedAt: new Date(),
        },
      });
  }

  private async salesOrgId(): Promise<string | null> {
    return (await this.getSettings()).organizationId;
  }

  /** Create the lead (or reuse the one with this phone) and merge funnel details into it. */
  private async upsertLead(
    salesOrgId: string,
    lead: { name: string; phone: string; email?: string | null; company?: string | null },
    data: Record<string, unknown>,
  ): Promise<string | null> {
    let leadId: string | null = null;
    try {
      const created = (await this.leads.create(salesOrgId, null, {
        name: lead.name,
        phone: lead.phone,
        ...(lead.email && { email: lead.email }),
        ...(lead.company && { company: lead.company }),
        source: 'website',
      })) as { id?: string } | null;
      leadId = created?.id ?? null;
    } catch (err: any) {
      // The phone already has a lead (an agent's): keep it and add the details there.
      if (err instanceof ConflictException) {
        const body = err.getResponse() as { existingLeadId?: string };
        leadId = body?.existingLeadId ?? null;
      } else {
        throw err;
      }
    }
    if (leadId) {
      await this.db
        .update(leads)
        .set({
          customerData: sql`COALESCE(${leads.customerData}, '{}'::jsonb) || ${JSON.stringify(data)}::jsonb`,
          updatedAt: new Date(),
        })
        .where(and(eq(leads.id, leadId), eq(leads.organizationId, salesOrgId)));
    }
    return leadId;
  }

  @OnEvent('auth.registered', { async: true, promisify: true })
  async onRegistered(e: SignupEvent) {
    try {
      const salesOrg = await this.salesOrgId();
      if (!salesOrg) {
        this.logger.warn(`Sign-up ${e.email}: no sales funnel workspace set (System Console), no lead made`);
      } else if (!e.whatsappNumber) {
        this.logger.warn(`Sign-up ${e.email} (${e.organizationName}) from an old app build: no WhatsApp number, no lead made`);
      } else if (salesOrg !== e.organizationId) {
        await this.upsertLead(
          salesOrg,
          {
            name: e.name,
            phone: e.whatsappNumber,
            email: isPhoneLoginEmail(e.email) ? null : e.email,
            company: e.organizationName,
          },
          {
            funnelStage: 'signed_up',
            signupVia: e.signupVia ?? 'email',
            signupOrgId: e.organizationId,
            signupBusiness: e.organizationName,
            signupPlan: e.plan,
            signedUpAt: new Date().toISOString(),
          },
        );
      }
    } catch (err: any) {
      this.logger.error(`Sign-up lead for ${e.email} failed: ${err.message}`);
    }
    // A WhatsApp-code sign-up without an email has nowhere to mail to.
    if (isPhoneLoginEmail(e.email)) return;
    const days = e.trialDays ?? 7;
    await this.mail(
      [e.email],
      'Welcome to Leadhood — your free trial starts when you connect WhatsApp or Instagram',
      [
        `Hi ${e.name},`,
        `Your Leadhood workspace "${e.organizationName}" is ready. Your ${days}-day free trial starts when you connect your WhatsApp number or Instagram account.`,
        `Finish your setup now: ${this.appUrl('/dashboard/onboarding')}`,
        'When the trial ends, choose a plan or press "Contact Leadhood" and our team will call you.',
        'You can cancel a plan any time; it keeps working until the end of the paid period. Payments are not refundable.',
        'Questions? Reply to this mail or WhatsApp us on +91 92570 46210.',
      ],
    );
  }

  /** The new owner filled the "Your Business" form: put the answers on their sign-up lead for the demo. */
  @OnEvent('signup.brief.submitted', { async: true, promisify: true })
  async onBriefSubmitted(e: { organizationId: string; brief: Record<string, unknown> }) {
    try {
      const salesOrg = await this.salesOrgId();
      if (!salesOrg || salesOrg === e.organizationId) return;
      const b = e.brief || {};
      const data = {
        signupBriefName: b.name ?? '',
        signupBriefCompany: b.companyName ?? '',
        signupBriefWebsite: b.website ?? '',
        signupBriefAbout: b.about ?? '',
        signupBriefCustomers: b.customers ?? '',
        signupBriefProblem: b.problem ?? '',
        signupBriefLogoUrl: b.logoUrl ?? '',
        signupBriefIndustry: b.industry ?? '',
        // The other questionnaire answers (products, prices, FAQ, lead questions …) as readable lines.
        signupBriefAnswers: signupAnswersText(cleanSignupAnswers(b.answers)),
        signupBriefAt: b.submittedAt ?? new Date().toISOString(),
        // What they want Leadhood to do (bot | leads | quotes | work | marketing), so sales sees it on the lead.
        signupBriefFeatures: cleanFeatureAnswers(b.features)?.chosen ?? [],
      };
      await this.db
        .update(leads)
        .set({
          customerData: sql`COALESCE(${leads.customerData}, '{}'::jsonb) || ${JSON.stringify(data)}::jsonb`,
          updatedAt: new Date(),
        })
        .where(and(eq(leads.organizationId, salesOrg), sql`${leads.customerData}->>'signupOrgId' = ${e.organizationId}`));
      if (data.signupBriefFeatures.includes('marketing')) await this.marketingTask(salesOrg, e.organizationId, typeof b.companyName === 'string' ? b.companyName : '');
    } catch (err: any) {
      this.logger.warn(`Sign-up brief for org ${e.organizationId} not added to the lead: ${err.message}`);
    }
  }

  /**
   * The new owner ticked Marketing (ads, broadcasts, landing pages): Leadhood's team sets that up with them,
   * so the sign-up lead gets one task for its agent (or the sales workspace owner). Never a second one.
   */
  private async marketingTask(salesOrg: string, signupOrgId: string, business: string) {
    const [lead] = await this.db
      .select({ id: leads.id, assignedUserId: leads.assignedUserId, name: leads.name })
      .from(leads)
      .where(and(eq(leads.organizationId, salesOrg), sql`${leads.customerData}->>'signupOrgId' = ${signupOrgId}`))
      .limit(1);
    if (!lead) return;
    const [open] = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.organizationId, salesOrg), eq(tasks.leadId, lead.id), eq(tasks.source, SIGNUP_MARKETING_TASK_SOURCE)))
      .limit(1);
    if (open) return;
    let assignee = lead.assignedUserId;
    if (!assignee) {
      const [owner] = await this.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(and(eq(organizationMemberships.organizationId, salesOrg), eq(organizationMemberships.role, 'owner')))
        .orderBy(organizationMemberships.createdAt)
        .limit(1);
      assignee = owner?.userId ?? null;
    }
    const who = business || lead.name || 'the new sign-up';
    await this.db.insert(tasks).values({
      organizationId: salesOrg,
      leadId: lead.id,
      assignedToId: assignee,
      title: `Marketing help: ${who}`.slice(0, 255),
      description: `${who} wants help with marketing (ads, WhatsApp broadcasts, landing pages). Call them, understand the goal, budget and area, then plan the first campaign with them.`,
      status: 'todo',
      priority: 'medium',
      taskType: 'follow_up',
      source: SIGNUP_MARKETING_TASK_SOURCE,
      dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      metadata: { signupOnboarding: true, reason: 'marketing_interest', signupOrgId },
    });
  }

  @OnEvent('billing.activated', { async: true, promisify: true })
  async onActivated(e: BillingActivatedEvent) {
    try {
      const salesOrg = await this.salesOrgId();
      if (salesOrg && salesOrg !== e.organizationId) {
        await this.db
          .update(leads)
          .set({
            customerData: sql`COALESCE(${leads.customerData}, '{}'::jsonb) || ${JSON.stringify({
              funnelStage: 'paid',
              paidPlan: e.plan,
              paidInterval: e.interval,
              paidAt: new Date().toISOString(),
            })}::jsonb`,
            updatedAt: new Date(),
          })
          .where(
            and(eq(leads.organizationId, salesOrg), sql`${leads.customerData}->>'signupOrgId' = ${e.organizationId}`),
          );
      }
    } catch (err: any) {
      this.logger.error(`Paid mark for org ${e.organizationId} failed: ${err.message}`);
    }
    const owners = await this.db
      .select({ email: users.email, name: users.name })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(and(eq(organizationMemberships.organizationId, e.organizationId), eq(organizationMemberships.role, 'owner')));
    if (!owners.length) return;
    await this.mail(
      owners.map((o) => o.email),
      'Your Leadhood plan is active — next steps',
      [
        `Hi ${owners[0].name},`,
        'Your plan is active. Three steps to get your first leads answered:',
        '1. Connect your WhatsApp number.',
        '2. Add your AI key (Settings → AI Settings) so the AI can reply.',
        '3. Invite your team.',
        `Open your setup checklist: ${this.appUrl('/dashboard/onboarding')}`,
        'Plan, invoices and cancellation: Settings → Plan & Billing.',
      ],
    );
  }

  /**
   * "Contact Leadhood" from a workspace whose trial or plan ended: the sign-up lead in the Leadhood
   * workspace moves to funnelStage contact_requested (made when missing). Returns the lead id.
   */
  async contactRequested(e: {
    organizationId: string;
    organizationName: string;
    name: string;
    email: string | null;
    phone: string | null;
    message: string;
  }): Promise<string | null> {
    const salesOrg = await this.salesOrgId();
    if (!salesOrg || salesOrg === e.organizationId) return null;
    const data = {
      funnelStage: 'contact_requested',
      signupOrgId: e.organizationId,
      signupBusiness: e.organizationName,
      contactRequestedAt: new Date().toISOString(),
      contactMessage: clip(e.message, 1000),
    };
    try {
      const [existing] = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.organizationId, salesOrg), sql`${leads.customerData}->>'signupOrgId' = ${e.organizationId}`))
        .limit(1);
      if (existing) {
        await this.db
          .update(leads)
          .set({
            customerData: sql`COALESCE(${leads.customerData}, '{}'::jsonb) || ${JSON.stringify(data)}::jsonb`,
            updatedAt: new Date(),
          })
          .where(eq(leads.id, existing.id));
        return existing.id;
      }
      let phone = digits(e.phone);
      if (phone.length === 10) phone = `91${phone}`;
      if (phone.length < 11) return null;
      return await this.upsertLead(
        salesOrg,
        { name: e.name, phone, email: e.email, company: e.organizationName },
        data,
      );
    } catch (err: any) {
      this.logger.error(`Contact request lead for org ${e.organizationId} failed: ${err.message}`);
      return null;
    }
  }

  private appUrl(path: string) {
    return `${(process.env.FRONTEND_URL || 'https://app.ventaiq.ai').replace(/\/+$/, '')}${path}`;
  }

  /** Plain system mail from the platform sender; failures are logged, never thrown. */
  private async mail(to: string[], subject: string, lines: string[]) {
    try {
      const cfg = mailServerConfig();
      const result = await this.sender.send({
        from: { address: cfg.systemFrom, name: cfg.systemFromName },
        to: to.map((address) => ({ address })),
        subject,
        text: lines.join('\n\n'),
        html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5">${lines
          .map((l) => `<p>${escapeHtml(l)}</p>`)
          .join('')}</div>`,
        headers: { 'Auto-Submitted': 'auto-generated', 'X-Leadhood-No-Forward': '1' },
      });
      const failed = result.results.filter((r) => !r.ok);
      if (failed.length) this.logger.warn(`"${subject}" failed for ${failed.map((f) => f.address).join(', ')}`);
    } catch (err: any) {
      this.logger.warn(`"${subject}" not sent: ${err.message}`);
    }
  }
}
