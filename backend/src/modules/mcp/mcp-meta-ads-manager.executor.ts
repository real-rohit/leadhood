import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { MetaCampaignBuilderService } from '../meta-ads-manager/meta-campaign-builder.service.js';
import { MetaAdsOptimizerService } from '../meta-ads-manager/meta-ads-optimizer.service.js';
import { MetaAdChangesService, type AdsActor } from '../meta-ads-manager/meta-ad-changes.service.js';
import { MetaGoalsService } from '../meta-ads-manager/meta-goals.service.js';
import { optimizerPatch } from '../meta-ads-manager/meta-ads-manager.controller.js';
import { leadFormExtras } from '../meta-ads-manager/meta-campaign.util.js';
import { MCP_META_ADS_MANAGER_TOOLS } from './mcp-meta-ads-manager.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_META_ADS_MANAGER_TOOLS.map((t) => t.name));
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));

/**
 * Meta ads manager over MCP: the same services as Ads → Ads manager on the web, so the same
 * rules hold: agents see nothing, managers can read, and only an owner or admin can make,
 * publish or change ads. Anything that spends or deletes also needs a confirm.
 */
@Injectable()
export class McpMetaAdsManagerExecutor {
  constructor(
    private readonly builder: MetaCampaignBuilderService,
    private readonly optimizer: MetaAdsOptimizerService,
    private readonly changes: MetaAdChangesService,
    private readonly goals: MetaGoalsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    // Ad spend is owner / manager data, as on the web page.
    if (actor.role === 'agent') throw new ForbiddenException('Meta Ads is available to managers and owners');
    const org = actor.organizationId;
    const who: AdsActor = { userId: actor.userId || null, role: actor.role, source: 'mcp' };
    switch (name) {
      case 'get_meta_campaign_options':
        return this.builder.options(org);
      case 'list_meta_lead_forms':
        return this.builder.forms(org, text(args.pageId));
      case 'create_meta_lead_form':
        return this.builder.createLeadForm(org, who, {
          pageId: text(args.pageId),
          name: text(args.name),
          privacyPolicyUrl: text(args.privacyPolicyUrl),
          ...leadFormExtras(args),
        });
      case 'search_meta_ad_locations':
        return this.builder.searchLocations(org, text(args.query));
      case 'list_meta_ad_creative_sources':
        return this.builder.creativeSources(org, {
          type: text(args.type) || undefined,
          search: text(args.search) || undefined,
          limit: args.limit !== undefined ? Number(args.limit) : undefined,
        });
      case 'write_meta_ad_copy':
        return this.builder.writeCopy(org, {
          objective: text(args.objective) || undefined,
          sourceType: text(args.sourceType) || null,
          sourceId: text(args.sourceId) || null,
          notes: text(args.notes) || null,
          language: text(args.language) === 'hindi' ? 'hindi' : 'english',
        });
      case 'list_meta_campaign_drafts':
        return this.builder.listDrafts(org);
      case 'get_meta_campaign_draft':
        return args.preview === true ? this.builder.preview(org, text(args.draftId)) : this.builder.getDraft(org, text(args.draftId));
      case 'create_meta_campaign_draft':
        return this.builder.createDraft(org, who, { name: text(args.name), spec: args.spec });
      case 'update_meta_campaign_draft':
        return this.builder.updateDraft(org, who, text(args.draftId), {
          name: args.name === undefined ? undefined : text(args.name),
          spec: args.spec,
        });
      case 'delete_meta_campaign_draft':
        requireConfirm(args, name);
        return this.builder.deleteDraft(org, who, text(args.draftId));
      case 'publish_meta_campaign':
        requireConfirm(args, name);
        return this.builder.publish(org, who, text(args.draftId), { activate: args.activate === true });
      case 'list_meta_campaigns':
        return this.builder.listCampaigns(org, { days: args.days !== undefined ? Number(args.days) : undefined });
      case 'set_meta_campaign_status':
        requireConfirm(args, name);
        return this.changes.setStatus(org, who, {
          level: text(args.level) as 'campaign' | 'adset' | 'ad',
          objectId: text(args.objectId),
          status: text(args.status) as 'PAUSED' | 'ACTIVE',
        });
      case 'update_meta_campaign_budget':
        requireConfirm(args, name);
        return this.changes.setDailyBudget(org, who, {
          level: text(args.level) as 'campaign' | 'adset',
          objectId: text(args.objectId),
          dailyBudget: Number(args.dailyBudget),
        });
      case 'get_meta_ad_recommendations':
        return args.refresh === true ? this.optimizer.refresh(org) : this.optimizer.list(org);
      case 'apply_meta_ad_recommendation':
        requireConfirm(args, name);
        return this.optimizer.apply(org, who, text(args.recommendationId));
      case 'dismiss_meta_ad_recommendation':
        return this.optimizer.dismiss(org, who, text(args.recommendationId));
      case 'update_meta_ad_optimizer_settings':
        return this.optimizer.updateSettings(org, who, optimizerPatch(args));
      case 'get_meta_goal_readiness':
        return this.goals.readiness(org);
      case 'get_meta_goal_migration':
        return this.goals.migration(org, { refresh: args.refresh === true });
      case 'apply_meta_goal_proposal':
        requireConfirm(args, name);
        return this.goals.applyProposal(org, who, text(args.proposalId));
      case 'dismiss_meta_goal_proposal':
        return this.goals.dismissProposal(org, who, text(args.proposalId));
      case 'list_meta_ad_changes':
        return this.changes.list(org, args.limit !== undefined ? Number(args.limit) : undefined);
      case 'undo_meta_ad_change':
        requireConfirm(args, name);
        return this.changes.undo(org, who, text(args.changeId));
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
