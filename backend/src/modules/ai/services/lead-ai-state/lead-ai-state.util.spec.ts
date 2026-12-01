import { buildKnownInfo, buildStillToCollect } from './lead-ai-state.util';
import { buildLeadProfile } from '../../../leads/utils/lead-profile.util';

const fields = [
  {
    key: 'customerCity',
    label: 'City',
    type: 'string' as const,
    source: 'stage' as const,
  },
  {
    key: 'requiredSqft',
    label: 'Requirement (sqft)',
    type: 'number' as const,
    source: 'segment' as const,
  },
  {
    key: 'budget',
    label: 'Budget',
    type: 'number' as const,
    source: 'segment' as const,
  },
  {
    key: 'photosShared',
    label: 'Photos shared',
    type: 'boolean' as const,
    source: 'stage' as const,
  },
];

describe('lead AI state helpers', () => {
  const profile = buildLeadProfile({
    extractedData: {
      location: 'Jaipur',
      property_type: 'villa',
      location_confidence: 0.4,
      colour: '__NOT_RELEVANT__',
    },
    facts: { budget: '__DECLINED__', photosShared: false },
  });

  it('known info comes from the merged profile, without not-relevant markers', () => {
    expect(buildKnownInfo(profile)).toEqual([
      { key: 'city', label: 'City', value: 'Jaipur', source: 'extracted' },
      {
        key: 'material',
        label: 'Material',
        value: 'villa',
        source: 'extracted',
      },
      {
        key: 'budget',
        label: 'Budget',
        value: 'Declined to share',
        source: 'ai',
      },
      {
        key: 'photosShared',
        label: 'Photos shared',
        value: 'No',
        source: 'ai',
      },
    ]);
  });

  it('still to collect: an old-engine alias satisfies a field; declined is answered; false is not', () => {
    expect(buildStillToCollect(fields, profile).map((f) => f.key)).toEqual([
      'requiredSqft',
      'photosShared',
    ]);
  });
});
