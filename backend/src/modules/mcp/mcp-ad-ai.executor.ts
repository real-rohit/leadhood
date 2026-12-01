import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { MetaAdAiService } from '../meta-ads/ad-ai/meta-ad-ai.service.js';
import { MCP_AD_AI_TOOLS } from './mcp-ad-ai.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_AD_AI_TOOLS.map((t) => t.name));
const OWNERS = ['owner', 'admin', 'super_admin'];

/** Ad AI over MCP — same service and role rules as the Meta Ads page. */
@Injectable()
export class McpAdAiExecutor {
  constructor(private readonly adAi: MetaAdAiService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const role = (actor.role || '').toLowerCase();
    if (role === 'agent') {
      throw new ForbiddenException('Meta Ads is available to managers and owners');
    }
    const owner = (what: string) => {
      if (!OWNERS.includes(role)) throw new ForbiddenException(`Only an owner or admin can ${what}`);
    };
    const org = actor.organizationId;
    const str = (k: string) =>
      typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined;
    const num = (k: string) => (args[k] === undefined || args[k] === null ? undefined : Number(args[k]));
    /** Text fields of a playbook: left out = keep, null / '' = clear. */
    const text = (k: string) =>
      args[k] === undefined ? undefined : args[k] === null ? null : String(args[k]);

    switch (name) {
      case 'get_ad_ai_settings':
        return this.adAi.getSettings(org);
      case 'update_ad_ai_settings':
        owner('change the Ad AI settings');
        return this.adAi.updateSettings(org, {
          adContextInReplies: typeof args.adContextInReplies === 'boolean' ? args.adContextInReplies : undefined,
          usePlaybooks: typeof args.usePlaybooks === 'boolean' ? args.usePlaybooks : undefined,
          scoring: typeof args.scoring === 'boolean' ? args.scoring : undefined,
          hotThreshold: num('hotThreshold'),
          warmThreshold: num('warmThreshold'),
        });
      case 'get_ad_speed_to_lead': {
        const { from, to } = this.range(str('from'), str('to'), true)!;
        return this.adAi.speedReport(org, from, to);
      }
      case 'get_ad_lead_scores': {
        const r = this.range(str('from'), str('to'), false);
        return this.adAi.listScores(org, {
          band: str('band'),
          limit: num('limit'),
          from: r?.from,
          to: r?.to,
          campaignId: str('campaignId'),
          adId: str('adId'),
        });
      }
      case 'refresh_ad_lead_scores':
        owner('refresh the ad lead scores');
        return this.adAi.rescoreRecent(org, { days: num('days'), limit: num('limit') });
      case 'get_lead_ad_context':
        if (!str('leadId')) throw new BadRequestException('leadId is required');
        return this.adAi.leadContext(org, str('leadId')!);
      case 'list_ad_playbooks':
        return this.adAi.listPlaybooks(org);
      case 'save_ad_playbook':
        owner('change an ad playbook');
        return this.adAi.savePlaybook(org, actor.userId || null, {
          level: str('level'),
          objectId: str('objectId'),
          objectName: text('objectName'),
          product: text('product'),
          offer: text('offer'),
          priceRange: text('priceRange'),
          playbook: text('playbook'),
          enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
        });
      case 'delete_ad_playbook':
        owner('delete an ad playbook');
        requireConfirm(args, 'delete_ad_playbook');
        if (!str('playbookId')) throw new BadRequestException('playbookId is required');
        return this.adAi.deletePlaybook(org, str('playbookId')!);
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }

  /** from / to as whole UTC days; `fallback` = default to the last 30 days when both are missing. */
  private range(from: string | undefined, to: string | undefined, fallback: boolean) {
    if (!from && !to && !fallback) return null;
    const day = (v: string, end: boolean) => {
      const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T${end ? '23:59:59.999' : '00:00:00.000'}Z` : v);
      if (Number.isNaN(d.getTime())) throw new BadRequestException('from / to must be dates like 2026-11-01');
      return d;
    };
    const end = to ? day(to, true) : new Date();
    const start = from ? day(from, false) : new Date(end.getTime() - 30 * 86400000);
    if (start > end) throw new BadRequestException('from must be on or before to');
    return { from: start, to: end };
  }
}
