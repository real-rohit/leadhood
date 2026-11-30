import {
  Inject,
  Injectable,
  Logger,
  Optional,
  BadRequestException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  organizationMemberships,
  organizations,
  users,
} from '../../core/database/schema/index.js';
import {
  followupPolicyArgs,
  followupRuleArgs,
  SIGNUP_FOLLOWUP_RULE,
  looksLikeGstin,
  planStages,
  quoteModeFor,
  routingAssignees,
  workBlueprint,
  type SignupFeatureAnswers,
  type StageRow,
} from './signup-features.util.js';

/** One MCP tool call as the owner (same permissions and code paths as the owner's own AI). */
export type SignupToolCaller = (
  ctx: SignupFeaturesCtx,
  name: string,
  args: Record<string, unknown>,
) => Promise<{
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}>;
export const SIGNUP_TOOL_CALLER = Symbol('SIGNUP_TOOL_CALLER');

export type SignupFeaturesCtx = {
  userId: string;
  organizationId: string;
  role: string;
};
/** Per area: 'applied', 'skipped: <why>' or 'failed: <why>'. */
export type FeatureApplyResult = Record<string, string>;

/**
 * Applies the features a new owner picked in the sign-up pop-up to the real settings, through the
 * existing MCP tools (no store of its own): pipeline stages, follow-up policy, lead routing,
 * document settings (GSTIN), AI quote drafts. The work flow is only previewed here; it is made when
 * the owner confirms (applyWork). Every area is best effort: one failing never stops the others.
 */
@Injectable()
export class SignupFeaturesService {
  private readonly logger = new Logger(SignupFeaturesService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional()
    @Inject(SIGNUP_TOOL_CALLER)
    private readonly caller?: SignupToolCaller,
  ) {}

  private async call(
    ctx: SignupFeaturesCtx,
    name: string,
    args: Record<string, unknown>,
  ) {
    let res: { isError?: boolean; structuredContent?: Record<string, unknown> };
    if (this.caller) {
      res = await this.caller(ctx, name, args);
    } else {
      // Loaded on use: the MCP executor imports most modules, a static import would close a cycle.
      const { McpExecutorService } =
        await import('../mcp/mcp-executor.service.js');
      const { webMcpScopesForRole } = await import('../mcp/webmcp.util.js');
      const executor = this.moduleRef!.get(McpExecutorService, {
        strict: false,
      });
      res = await executor.call(
        {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          role: ctx.role,
          scopes: webMcpScopesForRole(ctx.role, true),
          apiKeyId: '',
          clientType: 'web',
          // The owner's own tap in the pop-up (a person, not an AI): confirm-gated tools accept it.
          kind: 'human',
        } as any,
        name,
        args,
      );
    }
    if (res?.isError) {
      const e = res.structuredContent?.error;
      throw new Error(typeof e === 'string' && e ? e : `${name} failed`);
    }
    return res?.structuredContent ?? {};
  }

  private async area(
    out: FeatureApplyResult,
    key: string,
    run: () => Promise<string>,
  ) {
    try {
      out[key] = await run();
    } catch (err: any) {
      this.logger.warn(`Sign-up feature ${key}: ${err?.message}`);
      out[key] = `failed: ${String(err?.message || err).slice(0, 200)}`;
    }
  }

  async apply(
    ctx: SignupFeaturesCtx,
    f: SignupFeatureAnswers,
  ): Promise<{ applied: FeatureApplyResult; workPreview: unknown }> {
    const applied: FeatureApplyResult = {};
    const leads = f.leads;
    if (leads) {
      await this.area(applied, 'stages', async () => {
        const res = await this.call(ctx, 'list_lead_stages', {});
        const current = ((res.items as StageRow[]) || []).map((s) => ({
          ...s,
          order: Number(s.order),
        }));
        const plan = planStages(current, leads.stages);
        if ('skip' in plan) return `skipped: ${plan.skip}`;
        for (const u of plan.update)
          await this.call(ctx, 'update_lead_stage', {
            stageId: u.id,
            name: u.name,
          });
        for (const c of plan.create)
          await this.call(ctx, 'create_lead_stage', {
            name: c.name,
            kind: 'open',
          });
        const left: string[] = [];
        for (const id of plan.remove) {
          // A stage with a lead in it stays (the service refuses); nothing else depends on it.
          await this.call(ctx, 'delete_lead_stage', {
            stageId: id,
            confirm: true,
          }).catch(() => left.push(id));
        }
        await this.reorder(ctx, leads.stages);
        return left.length
          ? `applied (${left.length} old stage kept: it has leads)`
          : 'applied';
      });
      await this.area(applied, 'followups', async () => {
        const args = followupPolicyArgs(leads.gap, leads.lost);
        if (!args) return 'skipped: not answered';
        await this.call(ctx, 'update_ai_orchestration_settings', args);
        // Also a real follow-up rule (the checklist's follow-ups step ticks from one); never a second copy.
        const rule = followupRuleArgs(leads.gap, leads.lost)!;
        const rules = await this.call(ctx, 'list_followup_rules', {});
        const list = (Array.isArray(rules.items) ? rules.items : []) as {
          ruleName?: string;
        }[];
        if (!list.some((r) => r.ruleName === SIGNUP_FOLLOWUP_RULE))
          await this.call(ctx, 'create_followup_rule', rule);
        return 'applied';
      });
      await this.area(applied, 'routing', async () => {
        const members = await this.members(ctx.organizationId);
        const pick = routingAssignees(
          leads.handlers,
          leads.handlerNames,
          members,
          ctx.userId,
        );
        if (!pick) return 'skipped: not answered';
        await this.call(ctx, 'create_routing_rule', {
          name: 'New leads (from sign-up)',
          enabled: true,
          triggers: ['lead_created'],
          assignUserIds: pick.userIds,
          strategy: 'round_robin',
        });
        return pick.unmatched.length
          ? `applied (not in the team yet: ${pick.unmatched.join(', ')})`
          : 'applied';
      });
    }
    const quotes = f.quotes;
    if (quotes) {
      await this.area(applied, 'gstin', async () => {
        if (!quotes.gstin) return 'skipped: no GST number';
        if (!looksLikeGstin(quotes.gstin))
          return 'skipped: GST number is not valid';
        await this.call(ctx, 'update_document_settings', {
          gstin: quotes.gstin,
        });
        return 'applied';
      });
      await this.area(applied, 'quoteMode', async () => {
        const quoteMode = quoteModeFor(quotes.quoteBy);
        if (!quoteMode) return 'skipped: not answered';
        await this.call(ctx, 'update_agent_watch_settings', { quoteMode });
        return 'applied';
      });
    }
    let workPreview: unknown = null;
    if (f.work) {
      const work = f.work;
      await this.area(applied, 'work', async () => {
        const bp = workBlueprint(work.steps);
        if (!bp) return 'skipped: fewer than 2 steps';
        workPreview = await this.call(ctx, 'preview_flow_blueprint', {
          blueprint: bp,
        });
        return 'preview (waits for the owner)';
      });
    }
    return { applied, workPreview };
  }

  /** The owner's stage order (by name), with the stages they did not name after theirs. */
  private async reorder(ctx: SignupFeaturesCtx, wanted: string[]) {
    const res = await this.call(ctx, 'list_lead_stages', {});
    const rows = ((res.items as StageRow[]) || [])
      .slice()
      .sort((a, b) => Number(a.order) - Number(b.order));
    const rank = (s: StageRow) => {
      const i = wanted.findIndex(
        (w) => w.trim().toLowerCase() === s.name.trim().toLowerCase(),
      );
      return i < 0 ? wanted.length + (s.slug === 'future' ? 1 : 0) : i;
    };
    const sorted = rows.slice().sort((a, b) => rank(a) - rank(b));
    await this.call(ctx, 'reorder_lead_stages', {
      stages: sorted.map((s, i) => ({ id: s.id, order: i })),
    });
  }

  private async members(organizationId: string) {
    const rows = await this.databaseService.db
      .select({
        userId: organizationMemberships.userId,
        name: users.name,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(organizationMemberships.organizationId, organizationId));
    return rows.map((r) => ({
      userId: r.userId,
      name: r.name || '',
      role: String(r.role),
    }));
  }

  /**
   * The owner tapped "Yes, make it" under the work-flow preview: make the forms and the chain from
   * the work steps they gave at sign-up. Runs once (a second tap returns the first result).
   */
  async applyWork(ctx: SignupFeaturesCtx) {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, ctx.organizationId))
      .limit(1);
    const brief = ((org?.settings as Record<string, any> | null)?.signupBrief ??
      {}) as Record<string, any>;
    if (brief.workFlowAppliedAt)
      return { ok: true, applied: true, already: true };
    const bp = workBlueprint(
      Array.isArray(brief.features?.work?.steps)
        ? brief.features.work.steps
        : [],
    );
    if (!bp) throw new BadRequestException('No work steps to set up.');
    const res = await this.call(ctx, 'apply_flow_blueprint', {
      blueprint: bp,
      confirm: true,
    });
    await this.databaseService.db.execute(sql`
      UPDATE organizations
         SET settings = jsonb_set(settings, '{signupBrief,workFlowAppliedAt}', to_jsonb(${new Date().toISOString()}::text), true),
             updated_at = now()
       WHERE id = ${ctx.organizationId} AND settings ? 'signupBrief'`);
    return { ok: true, applied: true, result: res };
  }
}
