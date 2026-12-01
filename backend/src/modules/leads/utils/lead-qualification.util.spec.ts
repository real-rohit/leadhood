import {
  humanizeFormAnswer,
  metaFormAnswersToFacts,
  resolveQualification,
} from './lead-qualification.util.js';
import {
  sourceAfterAdMatch,
  sourceForInboundChannel,
} from './lead-source.util.js';

describe('lead qualification', () => {
  it('maps a real Meta form (Stone Expert) to standard facts', () => {
    expect(
      metaFormAnswersToFacts([
        { name: 'full_name', values: ['Ravi'] },
        {
          name: 'approximate_square_feet_requirement?',
          values: ['2000–3000_sq.ft'],
        },
        {
          name: 'how_soon_you_are_planning_to_buy_or_finalise_the_marbles?',
          values: ['witnin_a_week'],
        },
        {
          name: 'what_type_of_project_are_you_selecting_marble_for?',
          values: ['new_home_construction___'],
        },
        {
          name: 'which_types_of_stones_are_you_looking_for?',
          values: ['italian_marble'],
        },
        { name: 'city', values: ['Jaipur'] },
        { name: 'inbox_url', values: ['https://x'] },
      ]),
    ).toEqual({
      quantity_sqft: '2000–3000 sq.ft',
      timeline: 'within a week',
      project_type: 'new home construction',
      material_type: 'italian marble',
      city: 'Jaipur',
    });
    expect(metaFormAnswersToFacts(null)).toEqual({});
  });

  it('humanizes form option values', () => {
    expect(humanizeFormAnswer('more_than_month')).toBe('more than 1 month');
    expect(humanizeFormAnswer('commercial_/_hotel_/_office')).toBe(
      'commercial / hotel / office',
    );
  });

  it('resolves aliases across stores, most trusted store first, skipping empty values', () => {
    const q = resolveQualification([
      {
        name: 'facts',
        data: { requiredSqft: '1500', budget_or_target_price: '' },
      },
      { name: 'aiMemory', data: { budget: 'unknown', timeline: 'next month' } },
      { name: 'customerData', data: { budget: '₹120/sqft', city: 'Delhi' } },
    ]);
    expect(q.quantity_sqft).toEqual({ value: '1500', from: 'facts' });
    expect(q.timeline).toEqual({ value: 'next month', from: 'aiMemory' });
    expect(q.budget).toEqual({ value: '₹120/sqft', from: 'customerData' });
    expect(q.city).toEqual({ value: 'Delhi', from: 'customerData' });
    expect(q.project_type).toBeNull();
  });
});

describe('lead source', () => {
  it('derives the source of an inbound chat lead', () => {
    expect(sourceForInboundChannel('whatsapp', false)).toBe('whatsapp');
    expect(sourceForInboundChannel(undefined, false)).toBe('whatsapp');
    expect(sourceForInboundChannel('instagram', false)).toBe('instagram');
    expect(sourceForInboundChannel('whatsapp', true)).toBe('meta_form');
  });

  it('lets an ad match override channel/import sources but never another ad', () => {
    expect(sourceAfterAdMatch('whatsapp', 'meta_form')).toBe('meta_form');
    expect(sourceAfterAdMatch('import', 'meta_form')).toBe('meta_form');
    expect(sourceAfterAdMatch(null, 'meta_ctwa')).toBe('meta_ctwa');
    expect(sourceAfterAdMatch('meta_ctwa', 'meta_form')).toBe('meta_ctwa');
  });
});
