import { BadRequestException, ForbiddenException, Inject, Injectable, forwardRef } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { BillingService } from '../billing/billing.service.js';
import { SalesFunnelService } from '../sales-funnel/sales-funnel.service.js';
import { SignupWatchService } from '../sales-funnel/signup-watch.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { BillingRefundsService } from '../billing/billing-refunds.service.js';
import { BillingPlansService } from '../billing/billing-plans.service.js';
import { LandingProofService } from '../billing/landing-proof.service.js';
import { PlanLimitsService } from '../billing/plan-limits.service.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { SiteAnalyticsService } from '../site-analytics/site-analytics.service.js';
import { BillingInvoicesService } from '../billing-invoices/billing-invoices.service.js';
import { SignupTrialService } from '../onboarding/signup-trial.service.js';
import { MCP_BILLING_TOOLS } from './mcp-billing.tools.js';
import { SupportDeskService } from '../support-desk/support-desk.service.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_BILLING_TOOLS.map((t) => t.name));

/** Plan & Billing over MCP — same service and permission (manage_billing) as the web page. */
@Injectable()
export class McpBillingExecutor {
  constructor(
    private readonly billing: BillingService,
    private readonly database: DatabaseService,
    private readonly funnel: SalesFunnelService,
    private readonly refunds: BillingRefundsService,
    private readonly plans: BillingPlansService,
    private readonly planLimits: PlanLimitsService,
    private readonly tenants: TenantsService,
    private readonly landingProof: LandingProofService,
    private readonly signupWatch: SignupWatchService,
    private readonly leads: LeadsService,
    private readonly siteAnalytics: SiteAnalyticsService,
    private readonly invoices: BillingInvoicesService,
    private readonly signupTrial: SignupTrialService,
    @Inject(forwardRef(() => SupportDeskService))
    private readonly supportDesk: SupportDeskService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private async isSuperAdmin(userId: string): Promise<boolean> {
    const [u] = await this.database.db
      .select({ isSuperAdmin: users.isSuperAdmin })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return !!u?.isSuperAdmin;
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    switch (name) {
      case 'create_custom_plan_link':
      case 'set_billing_currency':
      case 'get_billing_plans':
      case 'update_billing_plans':
      case 'get_landing_proof':
      case 'update_landing_proof_settings':
      case 'get_razorpay_wallet':
      case 'set_razorpay_topup_account': {
        if (!(await this.isSuperAdmin(actor.userId))) {
          throw new ForbiddenException('Only Leadhood super admins can do this.');
        }
        if (name === 'set_billing_currency') return this.billing.setCurrency(actor.organizationId, args.currency);
        if (name === 'get_billing_plans') return this.plans.forSuperAdmin();
        if (name === 'update_billing_plans') {
          if (args.reset === true) return this.plans.reset();
          if (!args.plans || typeof args.plans !== 'object') return { error: 'plans is required (or reset=true)' };
          return this.plans.save({ plans: args.plans }, actor.userId || null);
        }
        if (name === 'get_landing_proof') return this.landingProof.forSuperAdmin();
        if (name === 'update_landing_proof_settings') {
          const { minAiMessages, minChats, maxShown, namedOrgIds, hiddenOrgIds } = args;
          return this.landingProof.save(
            Object.fromEntries(
              Object.entries({ minAiMessages, minChats, maxShown, namedOrgIds, hiddenOrgIds }).filter(([, v]) => v !== undefined),
            ),
            actor.userId || null,
          );
        }
        if (name === 'get_razorpay_wallet') return this.refunds.wallet();
        if (name === 'set_razorpay_topup_account') return this.refunds.setTopupAccount(args, actor.userId || null);
        return this.billing.createCustomPlanLink(actor.organizationId, args);
      }
      case 'get_signup_trial_settings':
      case 'update_signup_trial_settings': {
        if (!(await this.isSuperAdmin(actor.userId))) {
          throw new ForbiddenException('The free trial is managed by Leadhood super admins.');
        }
        if (name === 'get_signup_trial_settings') return this.signupTrial.getSettings();
        if (args.trialDays === undefined) throw new BadRequestException('Enter how many days of free trial to give.');
        return this.signupTrial.setSettings({ trialDays: args.trialDays, startAfterDays: args.startAfterDays }, actor.userId || null);
      }
      case 'get_sales_funnel_settings':
        if (!(await this.isSuperAdmin(actor.userId))) {
          throw new ForbiddenException('The sales funnel is managed by Leadhood super admins.');
        }
        return this.funnel.getSettings();
      case 'set_sales_funnel_workspace': {
        if (!(await this.isSuperAdmin(actor.userId))) {
          throw new ForbiddenException('The sales funnel is managed by Leadhood super admins.');
        }
        const id = typeof args.organizationId === 'string' && args.organizationId.trim() ? args.organizationId.trim() : null;
        return this.funnel.setSettings(id, actor.userId);
      }
    }
    // Leadhood support desk (owners/admins of the Leadhood workspace, or super admins).
    switch (name) {
      case 'get_support_desk':
      case 'list_support_escalations':
      case 'decide_support_escalation':
      case 'ask_support_escalation':
      case 'list_support_groups':
      case 'update_support_desk_settings':
      case 'update_bot_review_settings':
      case 'send_bot_review_test_card':
      case 'set_fixbot_control': {
        const desk = {
          userId: actor.userId,
          organizationId: actor.organizationId,
          role: actor.role,
          isSuperAdmin: actor.superAdmin === true || (await this.isSuperAdmin(actor.userId)),
        };
        const escalationId = typeof args.escalationId === 'string' ? args.escalationId.trim() : '';
        if (name === 'get_support_desk') {
          const [overview, settings] = await Promise.all([this.supportDesk.overview(desk), this.supportDesk.getSettings(desk)]);
          return { ...overview, ...settings };
        }
        if (name === 'list_support_escalations') {
          return escalationId ? this.supportDesk.detail(desk, escalationId) : this.supportDesk.list(desk, args);
        }
        if (name === 'list_support_groups') return this.supportDesk.groups(desk);
        if (name === 'update_support_desk_settings') return this.supportDesk.updateSettings(desk, args);
        if (name === 'update_bot_review_settings') return this.supportDesk.updateBotReviewWorkspace(desk, args);
        if (name === 'send_bot_review_test_card') {
          const { BotReviewFeedService } = await import('../support-desk/bot-review-feed.service.js');
          const feed = this.moduleRef.get(BotReviewFeedService, { strict: false });
          const gid = typeof args.groupId === 'string' ? args.groupId.trim() : '';
          // F3: a workspace's own Bot review group: its owner / admin.
          const info = await feed.reviewGroupInfo(gid);
          if (info?.own) {
            if (info.supportOrg !== actor.organizationId || !['owner', 'admin'].includes(String(actor.role).toLowerCase())) {
              throw new ForbiddenException('Only the owner or an admin of this workspace can send a test card to its bot review group.');
            }
            return feed.sendTestCard(gid);
          }
          if (!(await this.supportDesk.canSendTestCard(desk))) {
            throw new ForbiddenException('Only the owner of the Leadhood workspace or a super admin can send a test card.');
          }
          await this.supportDesk.assertDesk(desk);
          return feed.sendTestCard(gid);
        }
        if (name === 'set_fixbot_control') return this.supportDesk.setControl(desk, args);
        if (!escalationId) return { error: 'escalationId is required (from list_support_escalations)' };
        if (name === 'decide_support_escalation') return this.supportDesk.decide(desk, escalationId, args.decision, args.note, 'mcp');
        return this.supportDesk.ask(desk, escalationId, args.question, 'mcp');
      }
    }
    // Leadhood Tenants desk (owners/admins of the Leadhood workspace, or super admins).
    switch (name) {
      case 'get_site_analytics':
      case 'update_site_analytics_settings':
      case 'list_tenants':
      case 'list_tenant_requests':
      case 'extend_tenant_trial':
      case 'end_tenant_trial':
      case 'create_tenant_custom_plan':
      case 'close_tenant_request': {
        const desk = {
          userId: actor.userId,
          organizationId: actor.organizationId,
          role: actor.role,
          isSuperAdmin: actor.superAdmin === true || (await this.isSuperAdmin(actor.userId)),
        };
        if (name === 'get_site_analytics') return this.siteAnalytics.stats(desk, args.days);
        if (name === 'update_site_analytics_settings') return this.siteAnalytics.saveSettings(desk, { enabled: args.enabled });
        const id = typeof args.organizationId === 'string' ? args.organizationId.trim() : '';
        if (name === 'list_tenants') return this.tenants.list(desk);
        if (name === 'list_tenant_requests') return this.tenants.requests(desk, args.status);
        if (name === 'close_tenant_request') return this.tenants.closeRequest(desk, typeof args.requestId === 'string' ? args.requestId : '', args.note);
        if (!id) return { error: 'organizationId is required (from list_tenants)' };
        if (name === 'extend_tenant_trial') return this.tenants.extendTrial(desk, id, args.days, args.note);
        if (name === 'end_tenant_trial') return this.tenants.endTrial(desk, id, args.note);
        const plan = { ...args };
        delete plan.organizationId;
        return this.tenants.customPlan(desk, id, plan);
      }
      case 'contact_ventaiq':
        return this.tenants.raise(actor.organizationId, actor.userId, args.message);
    }
    // Any member (the web Team / WhatsApp pages read it to grey out Add).
    switch (name) {
      case 'get_plan_limits': {
        const [limits, usage] = await Promise.all([
          this.planLimits.limits(actor.organizationId),
          this.planLimits.usage(actor.organizationId),
        ]);
        const seats = usage.users + usage.pendingInvites;
        return {
          limits,
          usage,
          canAddUser: limits.users === null || seats < limits.users,
          canAddWhatsappNumber: limits.whatsappNumbers === null || usage.whatsappNumbers < limits.whatsappNumbers,
        };
      }
    }
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_BILLING)) {
      throw new ForbiddenException('Plan & Billing is for the workspace owner.');
    }
    const org = actor.organizationId;
    switch (name) {
      case 'get_billing_status':
        return this.billing.status(org);
      case 'list_billing_invoices':
        return { invoices: await this.invoices.list(org) };
      case 'get_billing_invoice_pdf':
        return this.invoices.pdfLink(org, typeof args.invoiceId === 'string' ? args.invoiceId : '');
      case 'resend_billing_invoice':
        return this.invoices.resend(org, typeof args.invoiceId === 'string' ? args.invoiceId : '');
      case 'get_billing_details':
        return this.invoices.getDetails(org);
      case 'update_billing_details': {
        const current = await this.invoices.getDetails(org);
        const next = { ...current };
        for (const k of ['legalName', 'gstin', 'address', 'stateCode', 'email'] as const) {
          if (typeof args[k] === 'string') next[k] = args[k];
        }
        return this.invoices.saveDetails(org, next);
      }
      case 'create_billing_payment_link': {
        const checkout = await this.billing.checkout(org, actor.userId || null, args.plan, args.interval);
        return {
          paymentLink: checkout.shortUrl,
          subscriptionId: checkout.subscriptionId,
          plan: checkout.description,
          currency: checkout.currency,
          amountWithGst: checkout.amountWithGst,
          change: checkout.kind,
          startsAt: checkout.startsAt,
          refundEstimate: checkout.refundEstimate,
          next: 'Open the payment link and pay; then call refresh_billing_status.',
        };
      }
      case 'update_signup_watch_settings': {
        if (!(await this.isSuperAdmin(actor.userId))) {
          throw new ForbiddenException('The sales funnel is managed by Leadhood super admins.');
        }
        // Only the editable fields (never stepRulesFrom); signupWatchPatch validates each one.
        const keys = [
          'stuckTaskEnabled',
          'stuckHours',
          'trialEndingHours',
          'milestoneNotes',
          'stepPopupHours',
          'stepWhatsappHours',
          'stepProductsHours',
          'stepTrialEndHours',
          'defaultTelecallerUserId',
          'dailySummaryEnabled',
          'dailySummaryHour',
        ] as const;
        const input: Record<string, unknown> = {};
        for (const k of keys) if (k in args) input[k] = args[k] === '' ? null : args[k];
        return this.funnel.setSignupWatch(input, actor.userId);
      }
      case 'get_signup_onboarding': {
        const leadId = typeof args.leadId === 'string' ? args.leadId.trim() : '';
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(leadId)) {
          throw new BadRequestException('leadId must be a lead id');
        }
        // Same access as the lead page (agents: their own leads).
        await this.leads.findOne(actor.organizationId, leadId, { userId: actor.userId, role: actor.role });
        const onboarding =
          args.refresh === true
            ? await this.signupWatch.refreshForLead(actor.organizationId, leadId)
            : await this.signupWatch.readSnapshot(actor.organizationId, leadId);
        return { leadId, onboarding: onboarding ?? null, ...(onboarding ? {} : { note: 'No onboarding progress on this lead yet (not a sign-up lead, or not checked yet: try refresh=true).' }) };
      }
      case 'refresh_billing_status':
        return this.billing.refresh(org);
      case 'cancel_billing_subscription':
        requireConfirm(args, name);
        return this.billing.cancel(org);
      case 'resume_billing_subscription': {
        const r = await this.billing.resume(org, actor.userId || null);
        return r.resumed
          ? { resumed: true, status: r.status }
          : { resumed: false, paymentLink: r.checkout.shortUrl, startsAt: r.checkout.startsAt, next: 'Open the link to approve the mandate; no charge now.' };
      }
      default:
        return { error: `Unhandled tool: ${name}` };
    }
  }
}
