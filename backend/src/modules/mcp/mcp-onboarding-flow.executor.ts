import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { OnboardingFlowService } from '../onboarding-flow/onboarding-flow.service.js';
import { MCP_ONBOARDING_FLOW_TOOLS } from './mcp-onboarding-flow.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_ONBOARDING_FLOW_TOOLS.map((t) => t.name));

const str = (v: unknown, max = 200) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
const int = (v: unknown) =>
  v != null && v !== '' && Number.isInteger(Number(v)) ? Number(v) : null;
const objOrUndef = (v: unknown) => (v && typeof v === 'object' ? v : undefined);

/**
 * The onboarding flow over MCP. Super Admin tools: OnboardingFlowService checks the super admin on
 * every call. Run tools (get_onboarding_flow_run, answer_onboarding_question,
 * complete_onboarding_step): the owner / an admin, writes run as them through McpExecutorService.call.
 */
@Injectable()
export class McpOnboardingFlowExecutor implements OnModuleInit {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get flows(): OnboardingFlowService {
    return this.moduleRef.get(OnboardingFlowService, { strict: false });
  }

  /** The flow's writes / actions / checks call tools as the person, through the normal MCP path. */
  onModuleInit() {
    try {
      this.flows.setToolCaller(async (actor, name, args) => {
        // Lazy: mcp-executor.service imports this file.
        const { McpExecutorService } =
          await import('./mcp-executor.service.js');
        return this.moduleRef
          .get(McpExecutorService, { strict: false })
          .call(actor, name, args);
      });
    } catch {
      /* the onboarding flow module is not loaded (tests) */
    }
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const variantId = str(args.variantId, 40);
    const user = actor.userId;
    switch (name) {
      case 'get_onboarding_flow': {
        const orgId = str(args.organizationId, 36);
        if (orgId) return this.flows.forOrganization(user, orgId);
        if (args.version !== undefined)
          return this.flows.getVersion(
            user,
            Number(args.version),
            false,
            variantId,
          );
        return this.flows.get(user, false, variantId);
      }
      case 'update_onboarding_flow':
        if (args.discard === true)
          return this.flows.discardDraft(user, false, variantId);
        if (!args.flow || typeof args.flow !== 'object')
          throw new BadRequestException('flow is required');
        return this.flows.saveDraft(user, args.flow, false, variantId);
      case 'preview_onboarding_flow':
        return this.flows.preview(
          user,
          actor.organizationId,
          {
            flow: objOrUndef(args.flow),
            variantId,
            asOrganizationId: str(args.asOrganizationId, 36),
            industry: str(args.industry, 80),
            plan: str(args.plan, 40),
            businessName: str(args.businessName, 80),
            doneSteps: args.doneSteps,
            answers: objOrUndef(args.answers),
            messages: Array.isArray(args.messages)
              ? args.messages.map((m) =>
                  m && typeof m === 'object'
                    ? {
                        ...(m as object),
                        role:
                          (m as { role?: unknown }).role === 'agent'
                            ? 'agent'
                            : 'owner',
                      }
                    : m,
                )
              : undefined,
          },
          false,
        );
      case 'publish_onboarding_flow':
        return this.flows.publish(
          user,
          { note: args.note, flow: objOrUndef(args.flow) },
          false,
          variantId,
        );
      case 'restore_onboarding_flow_version':
        return this.flows.restore(
          user,
          Number(args.version),
          args.publish === true,
          false,
          variantId,
        );
      case 'save_onboarding_flow_variant':
        return this.flows.saveVariant(user, {
          id: args.id,
          name: args.name,
          industries: args.industries,
          plans: args.plans,
          organizationIds: args.organizationIds,
        });
      case 'delete_onboarding_flow_variant': {
        const id = str(args.id, 40);
        if (!id) throw new BadRequestException('id is required');
        return this.flows.deleteVariant(user, id);
      }
      case 'save_onboarding_flow_experiment':
        return this.flows.saveExperiment(user, {
          id: str(args.id, 40) ?? '',
          name: args.name,
          slot: str(args.slot, 40),
          active: args.active,
          arms: args.arms,
        });
      case 'delete_onboarding_flow_experiment': {
        const id = str(args.id, 40);
        if (!id) throw new BadRequestException('id is required');
        return this.flows.deleteExperiment(user, id);
      }
      case 'get_onboarding_flow_analytics':
        return this.flows.analytics(user, {
          variantId,
          version: int(args.version),
          since: str(args.since, 30),
        });
      case 'export_onboarding_flow':
        return this.flows.exportJson(user, {
          variantId,
          version: int(args.version),
          all: args.all === true,
        });
      case 'import_onboarding_flow':
        if (args.json == null)
          throw new BadRequestException('json is required');
        return this.flows.importJson(user, {
          json: args.json,
          variantId,
          publish: args.publish === true,
          note: str(args.note, 200) ?? undefined,
        });
      case 'get_onboarding_flow_run':
        return this.flows.getRun(actor);
      case 'answer_onboarding_question':
        return this.flows.answer(actor, {
          questionId: args.questionId,
          value: args.value,
        });
      case 'answer_signup_question':
        return this.flows.answerSignupQuestion(actor, {
          key: args.key,
          answer: args.answer,
        });
      case 'complete_onboarding_step':
        return this.flows.completeStep(actor, {
          stepId: args.stepId,
          skip: args.skip,
        });
      default:
        throw new BadRequestException(`Unknown tool: ${name}`);
    }
  }
}
