import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import type { EpisodeViewer } from '../episodes/contracts.js';
import { EpisodeSettingsService } from '../episodes/episode-settings.service.js';
import { EpisodesService } from '../episodes/episodes.service.js';
import { MorningListService } from '../episodes/morning-list.service.js';
import { QuietPrepService } from '../episodes/quiet-prep.service.js';
import { MCP_EPISODES_TOOLS } from './mcp-episodes.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_EPISODES_TOOLS.map((t) => t.name));
const SETTING_KEYS = [
  'builderEnabled',
  'builderHour',
  'maxEpisodesPerNight',
  'quietPrepEnabled',
  'quietMinutes',
  'prepExpiryHours',
  'morningListEnabled',
  'morningHour',
  'minSample',
] as const;

/**
 * Episodes and background thinking over MCP (chat brain v3 P7). Every tool goes through the same
 * services as the REST API (episodes.controller.ts), so permissions and lead visibility match the app.
 * Reached through ModuleRef (strict: false), so McpModule does not import EpisodesModule.
 */
@Injectable()
export class McpEpisodesExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get<T>(cls: new (...a: any[]) => T): T {
    return this.moduleRef.get(cls, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private leadId(args: Record<string, unknown>): string {
    const id = typeof args.leadId === 'string' ? args.leadId.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('leadId is required');
    return id;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const v: EpisodeViewer = { organizationId: actor.organizationId, userId: actor.userId, role: actor.role };
    const str = (k: string) => (typeof args[k] === 'string' ? args[k].trim() : undefined);
    const build = () => definedOnly({ since: str('since'), until: str('until'), maxEpisodes: typeof args.maxEpisodes === 'number' ? args.maxEpisodes : undefined });
    switch (name) {
      case 'get_morning_list':
        return this.get(MorningListService).list(v, { date: str('date'), status: str('status') === 'all' ? 'all' : 'open', assignedTo: str('assignedTo') });
      case 'mark_morning_action': {
        const id = str('id');
        const status = str('status') as 'open' | 'done' | 'dismissed' | undefined;
        if (!id || !status) throw new BadRequestException('id and status are required');
        return this.get(MorningListService).mark(v, id, status);
      }
      case 'rebuild_morning_list':
        return this.get(MorningListService).rebuild(v);
      case 'get_lead_episodes':
        return this.get(EpisodesService).forLead(v, this.leadId(args), typeof args.limit === 'number' ? args.limit : 20);
      case 'get_quiet_prep':
        return this.get(QuietPrepService).view(v, this.leadId(args));
      case 'refresh_quiet_prep':
        return this.get(QuietPrepService).refresh(v, this.leadId(args));
      case 'find_customers_like_you':
        return this.get(EpisodesService).customersLikeYou(v, this.leadId(args));
      case 'get_episode_settings':
        return this.get(EpisodesService).overview(v);
      case 'update_episode_settings': {
        const patch: Record<string, unknown> = {};
        for (const k of SETTING_KEYS) if (args[k] !== undefined) patch[k] = args[k];
        return this.get(EpisodeSettingsService).update(v.organizationId, v.role, patch as any);
      }
      case 'estimate_episode_build':
        return this.get(EpisodesService).estimate(v, build());
      case 'run_episode_build':
        return this.get(EpisodesService).buildNow(v, build());
      default:
        throw new BadRequestException('Unknown tool');
    }
  }
}
