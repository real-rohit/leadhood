import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import {
  BrainV3SettingsService,
  assertCanManageBrainV3,
  type BrainV3SettingsPatch,
} from '../ai/brain-v3/brain-v3-settings.service.js';
import { BrainV3ReviewService } from '../ai/brain-v3/brain-v3-review.service.js';
import { BrainV3SetupService } from '../ai/brain-v3/setup/brain-v3-setup.service.js';
import { MCP_BRAIN_V3_TOOLS } from './mcp-brain-v3.tools.js';
import { requirePersonDecision, type McpActor } from './mcp-tool.util.js';
import { currentMcpCallContext } from './mcp-call-context.js';
import { isAiActorKind, resolveActorKind } from '../ai-employees/contracts.js';

const NAMES = new Set(MCP_BRAIN_V3_TOOLS.map((t) => t.name));

/** Chat brain v3 over MCP: the same service as the REST API, reached through ModuleRef. */
@Injectable()
export class McpBrainV3Executor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get settings(): BrainV3SettingsService {
    return this.moduleRef.get(BrainV3SettingsService, { strict: false });
  }

  private get review(): BrainV3ReviewService {
    return this.moduleRef.get(BrainV3ReviewService, { strict: false });
  }

  private get setup(): BrainV3SetupService {
    return this.moduleRef.get(BrainV3SetupService, { strict: false });
  }

  private setupActor(actor: McpActor) {
    const ctx = currentMcpCallContext();
    const ai = ctx ? isAiActorKind(resolveActorKind(ctx.actor)) : false;
    return {
      userId: actor.userId ?? null,
      role: actor.role,
      kind: (ai ? 'ai' : 'person') as 'ai' | 'person',
      superAdmin: Boolean(actor.superAdmin),
    };
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    switch (name) {
      case 'get_chat_brain_v3_settings':
        return this.settings.get(actor.organizationId);
      case 'update_chat_brain_v3_settings': {
        const patch = definedOnly({
          mode: typeof args.mode === 'string' ? args.mode : undefined,
          rolloutPercent:
            typeof args.rolloutPercent === 'number'
              ? Math.round(args.rolloutPercent)
              : undefined,
          model: typeof args.model === 'string' ? args.model : undefined,
          effort: typeof args.effort === 'string' ? args.effort : undefined,
          rateRequests:
            typeof args.rateRequests === 'boolean'
              ? args.rateRequests
              : undefined,
          showRateRanges:
            typeof args.showRateRanges === 'boolean'
              ? args.showRateRanges
              : undefined,
          rateRequestGroupId:
            typeof args.rateRequestGroupId === 'string'
              ? args.rateRequestGroupId
              : undefined,
          oldAiFallback:
            typeof args.oldAiFallback === 'boolean'
              ? args.oldAiFallback
              : undefined,
        }) as BrainV3SettingsPatch;
        return this.settings.update(actor.organizationId, actor.role, patch);
      }
      case 'list_chat_brain_v3_turns':
        assertCanManageBrainV3(actor.role, 'read');
        return this.settings.turns(actor.organizationId, {
          conversationId:
            typeof args.conversationId === 'string'
              ? args.conversationId
              : undefined,
          mode: typeof args.mode === 'string' ? args.mode : undefined,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'list_chat_brain_v3_pairs':
        return this.review.listPairs(actor, {
          filter:
            args.filter === 'voted' || args.filter === 'all'
              ? args.filter
              : 'todo',
          pattern: typeof args.pattern === 'string' ? args.pattern : undefined,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
          offset: typeof args.offset === 'number' ? args.offset : undefined,
        });
      case 'vote_chat_brain_v3_pair':
        if (typeof args.pairId !== 'string' || typeof args.choice !== 'string')
          throw new BadRequestException('pairId and choice are required');
        return this.review.vote(
          actor,
          args.pairId,
          args.choice,
          typeof args.note === 'string' ? args.note : null,
        );
      case 'get_chat_brain_v3_vote_tally':
        return this.review.tally(actor);
      case 'get_new_ai_setup':
        return {
          ...(await this.setup.status(actor.organizationId)),
          platform: await this.setup.platform(),
        };
      case 'draft_new_ai_setup':
        return this.setup.draft(actor.organizationId, this.setupActor(actor));
      case 'edit_new_ai_setup':
        return this.setup.editDraft(
          actor.organizationId,
          this.setupActor(actor),
          {
            briefing:
              typeof args.briefing === 'string' ? args.briefing : undefined,
            handbook: Array.isArray(args.handbook)
              ? args.handbook
              : undefined,
          },
        );
      case 'go_live_new_ai_setup':
        requirePersonDecision(name);
        if (args.mode !== 'shadow' && args.mode !== 'live')
          throw new BadRequestException('Mode must be off, shadow or live');
        return this.setup.goLive(actor.organizationId, this.setupActor(actor), {
          mode: args.mode,
          rolloutPercent: Math.round(Number(args.rolloutPercent)),
          replace: args.replace === true,
        });
      case 'update_new_ai_platform_settings':
        requirePersonDecision(name);
        return this.setup.updatePlatform(this.setupActor(actor), {
          autoDraft:
            typeof args.autoDraft === 'boolean' ? args.autoDraft : undefined,
          autoGoLive:
            typeof args.autoGoLive === 'boolean' ? args.autoGoLive : undefined,
          autoGoLiveMode:
            args.autoGoLiveMode === 'live' || args.autoGoLiveMode === 'shadow'
              ? args.autoGoLiveMode
              : undefined,
          autoGoLivePercent:
            typeof args.autoGoLivePercent === 'number'
              ? Math.round(args.autoGoLivePercent)
              : undefined,
        });
      default:
        throw new BadRequestException('Unknown chat brain v3 tool');
    }
  }
}
