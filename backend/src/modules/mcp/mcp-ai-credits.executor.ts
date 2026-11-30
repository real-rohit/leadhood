import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AiCreditsService } from '../ai/services/ai-credits.service.js';
import { AiTopupsService } from '../ai/services/ai-topups.service.js';
import { AiPlatformAdminService } from '../ai/services/ai-platform-admin.service.js';
import { AiOnboardingCostsService } from '../ai/services/ai-onboarding-costs.service.js';
import { VendorPricesService, type VendorPriceReviewAction } from '../ai/services/vendor-prices.service.js';
import { customerCreditView } from '../ai/utils/ai-credits-view.util.js';
import { MCP_AI_CREDITS_TOOLS } from './mcp-ai-credits.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_AI_CREDITS_TOOLS.map((t) => t.name));
const SUPER_ADMIN_TOOLS = new Set([
  'get_ai_platform_settings',
  'update_ai_platform_models',
  'update_ai_platform_settings',
  'update_ai_credit_settings',
  'copy_ai_settings_to_platform',
  'list_org_ai_credits',
  'adjust_org_ai_credits',
  'set_org_byok',
  'get_vendor_prices',
  'refresh_vendor_prices',
  'review_vendor_price',
]);

/** AI credits and platform AI keys over MCP — same services and rules as the web pages. */
@Injectable()
export class McpAiCreditsExecutor {
  constructor(
    private readonly database: DatabaseService,
    private readonly aiCore: AiCoreService,
    private readonly credits: AiCreditsService,
    private readonly topups: AiTopupsService,
    private readonly admin: AiPlatformAdminService,
    private readonly onboardingCosts: AiOnboardingCostsService,
    private readonly vendorPrices: VendorPricesService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private async isSuperAdmin(userId: string): Promise<boolean> {
    if (!userId) return false;
    const [u] = await this.database.db
      .select({ isSuperAdmin: users.isSuperAdmin })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return !!u?.isSuperAdmin;
  }

  private async assertSuperAdmin(userId: string) {
    if (!(await this.isSuperAdmin(userId))) throw new ForbiddenException('Only Leadhood super admins can do this.');
  }

  private canBill(actor: McpActor) {
    return hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_BILLING);
  }

  private str(args: Record<string, unknown>, k: string) {
    return typeof args[k] === 'string' ? (args[k]).trim() : '';
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const by = actor.userId || null;
    if (SUPER_ADMIN_TOOLS.has(name)) await this.assertSuperAdmin(actor.userId);
    switch (name) {
      case 'get_ai_credits': {
        const view = customerCreditView(await this.aiCore.creditStatus(org));
        if (args.details !== true) return view;
        if (!this.canBill(actor)) throw new ForbiddenException('Credit details are for the owner (Plan & Billing).');
        const [usageByArea, actionCosts, topup, topups] = await Promise.all([
          this.credits.usageByArea(org),
          this.credits.actionCosts(),
          this.topups.packsFor(org),
          this.topups.list(org),
        ]);
        return { ...view, usageByArea, actionCosts, topup, topups };
      }
      case 'get_ai_spend_summary':
        if (!['owner', 'admin'].includes(String(actor.role || '').toLowerCase())) {
          throw new ForbiddenException('AI spend is for the workspace owner or an admin.');
        }
        return this.credits.spendSummary(org, await this.aiCore.creditStatus(org));
      case 'create_ai_topup_link':
        if (!this.canBill(actor)) throw new ForbiddenException('Buying credits is for the owner (Plan & Billing).');
        requireConfirm(args, name);
        return this.topups.create(org, this.str(args, 'packId'), by);
      case 'get_ai_platform_settings':
        return this.admin.view();
      case 'update_ai_platform_models': {
        const { confirm: _c, ...rest } = args;
        return this.admin.saveModels(rest, by);
      }
      case 'update_ai_platform_settings':
        return this.admin.savePlatform(args, by);
      case 'update_ai_credit_settings':
        return this.admin.saveCredits(args, by);
      case 'copy_ai_settings_to_platform': {
        const dryRun = args.dryRun !== false;
        if (!dryRun) requireConfirm(args, name);
        return this.admin.copyFromOrg(this.str(args, 'organizationId'), dryRun, by);
      }
      case 'list_org_ai_credits':
        return this.admin.usage();
      case 'adjust_org_ai_credits':
        requireConfirm(args, name);
        return this.admin.adjust(this.str(args, 'organizationId'), args.credits, args.reason, by);
      case 'get_onboarding_costs': {
        // Super admins anywhere; otherwise only the owner / admin inside Leadhood's own workspace.
        if (!(await this.isSuperAdmin(actor.userId))) await this.onboardingCosts.assertCanSeeInOrg(org, actor.role);
        const q = { from: args.from, to: args.to, plan: args.plan };
        return args.format === 'csv' ? this.onboardingCosts.csv(q) : this.onboardingCosts.report(q);
      }
      case 'get_vendor_prices':
        return this.vendorPrices.view();
      case 'refresh_vendor_prices':
        return this.vendorPrices.sync({ by });
      case 'review_vendor_price':
        requireConfirm(args, name);
        return this.vendorPrices.review(this.str(args, 'key'), this.str(args, 'action') as VendorPriceReviewAction, by, this.str(args, 'note') || null);
      case 'set_org_byok':
        return this.admin.setOrgByok(this.str(args, 'organizationId'), this.str(args, 'mode') || null, by);
    }
    throw new BadRequestException(`Unknown AI credits tool: ${name}`);
  }
}
