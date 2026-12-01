import type { LeadQueryDto } from '../../leads/dto/lead-query.dto.js';
import type {
  FollowupAudience,
  FollowupCampaignFilterSpec,
  FollowupCampaignLeadQuery,
} from '../../../core/database/schema/leads.js';

export function campaignToLeadQueryDto(
  leadQuery?: FollowupCampaignLeadQuery | null,
  filterSpec?: FollowupCampaignFilterSpec | null,
): LeadQueryDto {
  const src = leadQuery || {};
  const priority =
    src.priority === 'low' ||
    src.priority === 'medium' ||
    src.priority === 'high' ||
    src.priority === 'urgent'
      ? src.priority
      : undefined;
  const q: LeadQueryDto = { ...src, priority };
  if (filterSpec?.filters?.length) {
    q.filters = JSON.stringify({
      filters: filterSpec.filters,
      logic: filterSpec.logic || 'AND',
    });
  }
  return q;
}

export function resolveFollowupAudience(
  settings: Record<string, any> | null | undefined,
): FollowupAudience {
  return settings?.aiSettings?.followupAudience === 'campaign_only'
    ? 'campaign_only'
    : 'all_leads';
}
