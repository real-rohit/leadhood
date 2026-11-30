import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { DesktopPrefsService } from '../desktop-prefs/desktop-prefs.service.js';
import { AgentIdentityService } from '../agent-identity/agent-identity.service.js';
import { MCP_DESKTOP_PREFS_TOOLS } from './mcp-desktop-prefs.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_DESKTOP_PREFS_TOOLS.map((t) => t.name));

/** Socket event the member's open Desktop runs (frontend desktop/prefs/remoteActions.ts). */
export const DESKTOP_ACTION_EVENT = 'desktop:action';

export const DESKTOP_ACTIONS = [
  'open_app',
  'close_window',
  'minimize_window',
  'zoom_window',
  'open_launchpad',
  'close_launchpad',
  'open_desk',
  'close_desks',
  'open_mission_control',
  'open_customize',
  'start_tour',
  'open_agent',
] as const;

const optStr = (v: unknown, max = 200) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** Desktop mode prefs + live control over MCP: same service and role rules as the app. */
@Injectable()
export class McpDesktopPrefsExecutor {
  constructor(
    private readonly prefs: DesktopPrefsService,
    private readonly identity: AgentIdentityService,
    @Optional() private readonly realtime?: RealtimeGateway,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const viewer = { organizationId: actor.organizationId, userId: actor.userId, role: actor.role };
    const userId = optStr(args.userId, 64) ?? actor.userId;
    switch (name) {
      case 'get_desktop_prefs':
        return this.prefs.get(viewer, userId);
      case 'update_desktop_prefs':
        if (!args.patch || typeof args.patch !== 'object')
          throw new BadRequestException('patch is required');
        return this.prefs.update(viewer, args.patch, userId);
      case 'reset_desktop_prefs':
        return this.prefs.reset(
          viewer,
          Array.isArray(args.sections) ? args.sections.filter((s): s is string => typeof s === 'string') : undefined,
          userId,
        );
      case 'get_desktop_team_default':
        return this.prefs.getOrgDefault(viewer);
      case 'set_desktop_team_default':
        if (!args.patch || typeof args.patch !== 'object')
          throw new BadRequestException('patch is required');
        return this.prefs.setOrgDefault(viewer, args.patch, args.apply === 'everyone' ? 'everyone' : 'new');
      case 'get_agent_identity':
        return this.identity.get();
      case 'update_agent_identity': {
        const { name: n, hue, glow, eyes, persona, greeting } = args;
        return this.identity.set({ name: n, hue, glow, eyes, persona, greeting }, actor.userId);
      }
      case 'control_desktop':
        return this.control(actor, args);
      default:
        throw new BadRequestException(`Unknown tool: ${name}`);
    }
  }

  private control(actor: McpActor, args: Record<string, unknown>) {
    const action = optStr(args.action, 40);
    if (!action || !(DESKTOP_ACTIONS as readonly string[]).includes(action))
      throw new BadRequestException(`action must be one of ${DESKTOP_ACTIONS.join(', ')}`);
    const payload = {
      action,
      appId: optStr(args.appId, 120),
      desk: optStr(args.desk, 80),
      prompt: optStr(args.prompt, 1000),
      at: Date.now(),
    };
    if (action === 'open_app' && !payload.appId) throw new BadRequestException('appId is required');
    if (action === 'open_desk' && !payload.desk) throw new BadRequestException('desk is required');
    if (!this.realtime) return { sent: false, reason: 'live connection is not available' };
    this.realtime.emitToUser(actor.organizationId, actor.userId, DESKTOP_ACTION_EVENT, payload);
    return {
      sent: true,
      action,
      note: 'Runs on your open Desktop mode tabs; nothing happens if Desktop mode is not open.',
    };
  }
}
