import {
  buildBrainTools,
  leadFieldsBlock,
  leadInfoArgs,
} from './brain-v3-tools.js';
import { brainConfigFromSettings } from './default-providers.js';

const config = brainConfigFromSettings({
  chatBrainV3Brain: {
    briefing: 'b',
    handbook: [{ topic: 'freight', title: 'Freight', body: 'x' }],
  },
});
const opts = {
  config,
  draftProforma: true,
  catalogCards: true,
  marketing: true,
  categories: [],
  colors: [],
};

describe('v3 tool set', () => {
  it('is the same for every lead and turn of an org (one cached prefix)', () => {
    expect(JSON.stringify(buildBrainTools(opts))).toBe(
      JSON.stringify(buildBrainTools({ ...opts })),
    );
    const names = buildBrainTools(opts).map((t) => t.name);
    expect(names).toEqual([
      'search_products',
      'look_up_handbook',
      'update_lead_info',
      'save_lead_memory',
      'draft_proforma',
      'send_catalog_products',
      'share_marketing_material',
      'schedule_followup',
      'escalate_to_human',
      'send_reply',
    ]);
  });

  it('marks every tool strict with closed object schemas', () => {
    for (const t of buildBrainTools(opts)) {
      expect(t.strict).toBe(true);
      expect(t.input_schema.type).toBe('object');
      expect(t.input_schema.additionalProperties).toBe(false);
    }
    const reply = buildBrainTools(opts).find((t) => t.name === 'send_reply')!;
    expect(reply.input_schema.required).toEqual(
      expect.arrayContaining(['stage', 'move', 'messages', 'handover']),
    );
  });

  it('turns update_lead_info pairs into the handler data with the field types', () => {
    const props = {
      city: { type: 'string' },
      requirement_sqft: { type: ['number', 'null'] },
      visit_booked: { type: 'boolean' },
    };
    expect(
      leadInfoArgs(
        {
          fields: [
            { key: 'city', value: 'Gorakhpur' },
            { key: 'requirement_sqft', value: '1,200' },
            { key: 'visit_booked', value: 'haan' },
            { key: 'shoe_size', value: '9' },
          ],
        },
        props,
      ),
    ).toEqual({
      data: { city: 'Gorakhpur', requirement_sqft: 1200, visit_booked: true },
      dropped: ['shoe_size'],
    });
    expect(leadFieldsBlock(props)).toContain('- requirement_sqft (number)');
    expect(leadFieldsBlock({})).toBe('');
  });
});
