import {
  applyMetaHealthEvent,
  healthFromGraph,
  healthProblems,
  messagingLimitLabel,
} from './meta-cloud-health.util';

describe('meta cloud number health', () => {
  it('reads health from the Graph number and account', () => {
    const health = healthFromGraph(
      {
        quality_rating: 'GREEN',
        messaging_limit_tier: 'TIER_1K',
        name_status: 'APPROVED',
        verified_name: 'Stone Shop',
        status: 'CONNECTED',
        throughput: { level: 'STANDARD' },
      },
      { account_review_status: 'APPROVED', business_verification_status: 'verified', health_status: { can_send_message: 'AVAILABLE' } },
    );
    expect(health).toMatchObject({
      qualityRating: 'GREEN',
      messagingLimitTier: 'TIER_1K',
      nameStatus: 'APPROVED',
      verifiedName: 'Stone Shop',
      numberStatus: 'CONNECTED',
      throughput: 'STANDARD',
      canSendMessage: 'AVAILABLE',
      accountReviewStatus: 'APPROVED',
      businessVerificationStatus: 'VERIFIED',
    });
    expect(healthProblems(health)).toEqual([]);
    expect(messagingLimitLabel('TIER_1K')).toBe('1,000 customers / 24 hours');
  });

  it('keeps webhook-only fields and events across a refresh', () => {
    const flagged = applyMetaHealthEvent(null, 'phone_number_quality_update', {
      display_phone_number: '919829012345',
      event: 'FLAGGED',
      current_limit: 'TIER_1K',
    })!;
    const refreshed = healthFromGraph({ quality_rating: 'RED' }, null, flagged);
    expect(refreshed.events).toHaveLength(1);
    expect(refreshed.messagingLimitTier).toBe('TIER_1K');
  });

  it('flags a number and reports the problem', () => {
    const health = applyMetaHealthEvent(null, 'phone_number_quality_update', {
      event: 'FLAGGED',
      current_limit: 'TIER_10K',
    })!;
    expect(health.numberStatus).toBe('FLAGGED');
    expect(health.qualityRating).toBe('RED');
    expect(healthProblems(health).map((p) => p.key)).toEqual(['number_flagged', 'quality_red']);
  });

  it('records a messaging limit downgrade', () => {
    const before = healthFromGraph({ quality_rating: 'YELLOW', messaging_limit_tier: 'TIER_10K' }, null);
    const after = applyMetaHealthEvent(before, 'phone_number_quality_update', {
      event: 'DOWNGRADE',
      current_limit: 'TIER_1K',
      old_limit: 'TIER_10K',
    })!;
    expect(after.messagingLimitTier).toBe('TIER_1K');
    expect(after.events[0].detail).toContain('10,000');
    expect(healthProblems(after).some((p) => p.key === 'limit_down_tier_1k')).toBe(true);
  });

  it('handles a rejected display name and an account ban', () => {
    const name = applyMetaHealthEvent(null, 'phone_number_name_update', {
      decision: 'REJECTED',
      requested_verified_name: 'Best Marble',
      rejection_reason: 'NAME_NOT_CONSISTENT',
    })!;
    expect(name.nameStatus).toBe('DECLINED');
    expect(healthProblems(name).map((p) => p.key)).toContain('name_declined');

    const banned = applyMetaHealthEvent(name, 'account_update', {
      event: 'DISABLED_UPDATE',
      ban_info: { waba_ban_state: 'SCHEDULE_FOR_DISABLE' },
    })!;
    expect(banned.banState).toBe('SCHEDULE_FOR_DISABLE');
    expect(healthProblems(banned).map((p) => p.key)).toContain('ban_scheduled');

    const back = applyMetaHealthEvent(banned, 'account_update', {
      event: 'DISABLED_UPDATE',
      ban_info: { waba_ban_state: 'REINSTATE' },
    })!;
    expect(back.banState).toBeNull();
  });

  it('ignores fields it does not track', () => {
    expect(applyMetaHealthEvent(null, 'security', {})).toBeNull();
  });
});
