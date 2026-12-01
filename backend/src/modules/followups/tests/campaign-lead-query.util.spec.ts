import {
  campaignToLeadQueryDto,
  resolveFollowupAudience,
} from '../utils/campaign-lead-query.util.js';

describe('campaignToLeadQueryDto', () => {
  it('copies classic lead query fields and serializes filterSpec', () => {
    const dto = campaignToLeadQueryDto(
      { stageId: 's1', instanceId: 'wa-1' },
      {
        filters: [
          {
            field: 'location',
            source: 'extracted_data',
            op: 'contains',
            value: 'Jaipur',
          },
        ],
        logic: 'AND',
      },
    );
    expect(dto.stageId).toBe('s1');
    expect(dto.instanceId).toBe('wa-1');
    expect(dto.filters).toContain('Jaipur');
    expect(JSON.parse(dto.filters as string).logic).toBe('AND');
  });

  it('omits filters when filterSpec is empty', () => {
    const dto = campaignToLeadQueryDto({ search: 'ram' }, { filters: [], logic: 'AND' });
    expect(dto.search).toBe('ram');
    expect(dto.filters).toBeUndefined();
  });
});

describe('resolveFollowupAudience', () => {
  it('defaults to all_leads', () => {
    expect(resolveFollowupAudience(undefined)).toBe('all_leads');
    expect(resolveFollowupAudience({})).toBe('all_leads');
  });

  it('reads campaign_only from aiSettings', () => {
    expect(
      resolveFollowupAudience({
        aiSettings: { followupAudience: 'campaign_only' },
      }),
    ).toBe('campaign_only');
  });
});
