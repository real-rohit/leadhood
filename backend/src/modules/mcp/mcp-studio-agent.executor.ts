import { BadRequestException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { StudioAgentService } from '../video-studio/agent/studio-agent.service.js';
import { STUDIO_AGENT_TOOL_NAMES } from './mcp-studio-agent.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function projectId(v: unknown): string {
  if (typeof v !== 'string' || !UUID.test(v.trim())) throw new BadRequestException('projectId must be a valid id (uuid)');
  return v.trim();
}

function optId(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !UUID.test(v.trim())) throw new BadRequestException('The plan id must be a valid id (uuid)');
  return v.trim();
}

/**
 * studio_agent_* tools (mcp-studio-agent.tools.ts). StudioAgentService itself calls
 * McpExecutorService, so it is resolved lazily (no constructor cycle).
 */
@Injectable()
export class McpStudioAgentExecutor {
  constructor(@Optional() private readonly moduleRef?: ModuleRef) {}

  handles(name: string): boolean {
    return STUDIO_AGENT_TOOL_NAMES.has(name);
  }

  private get agent(): StudioAgentService {
    if (!this.moduleRef) throw new ForbiddenException('The studio agent is not available on this server.');
    return this.moduleRef.get(StudioAgentService, { strict: false });
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_MARKETING)) {
      throw new ForbiddenException('The Video Studio needs the marketing permission.');
    }
    const viewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
      permissions: actor.grantedPermissions ?? [],
    };
    switch (name) {
      case 'studio_agent_send': {
        const text = typeof args.text === 'string' ? args.text.slice(0, 4000) : undefined;
        const start = typeof text === 'string' && /^\s*start\s*$/i.test(text);
        return this.agent.send(viewer, projectId(args.projectId), {
          text: start ? undefined : text,
          kickoff: start || undefined,
          confirmPlanId: optId(args.confirmPlanId),
          cancelPlanId: optId(args.cancelPlanId),
          focus: args.focus && typeof args.focus === 'object' ? args.focus : undefined,
        });
      }
      case 'studio_agent_fill_form':
        return this.agent.formFill(viewer, args);
      case 'studio_agent_thread':
        return this.agent.thread(actor.organizationId, projectId(args.projectId), {
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'studio_agent_start':
        return this.agent.start(viewer, args);
      case 'studio_agent_undo':
        return this.agent.undo(viewer, projectId(args.projectId));
      case 'studio_agent_recreate':
        return this.agent.recreate(viewer, projectId(args.projectId));
      case 'studio_agent_persona':
        return this.agent.persona(actor.organizationId);
      case 'studio_agent_update_persona':
        return this.agent.updatePersona(actor.organizationId, actor.role, args);
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
