import {
  assertLeadLinkFields,
  filledFormCondition,
  leadLinkFieldKey,
  normalizeLeadLink,
  phoneLast10,
} from './form-lead-link.util';

const STAGE = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';

describe('form ↔ lead link utils', () => {
  it('finds the top-level linked phone question', () => {
    expect(
      leadLinkFieldKey([
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'mobile', label: 'Mobile', type: 'phone', linkToLead: true },
      ]),
    ).toBe('mobile');
    expect(leadLinkFieldKey([{ key: 'mobile', label: 'Mobile', type: 'phone' }])).toBeNull();
  });

  it('allows one linked phone question, top level only', () => {
    expect(() =>
      assertLeadLinkFields([
        { key: 'a', label: 'A', type: 'phone', linkToLead: true },
        { key: 'b', label: 'B', type: 'phone', linkToLead: true },
      ]),
    ).toThrow(/one phone question/);
    expect(() =>
      assertLeadLinkFields([{ key: 'a', label: 'A', type: 'text', linkToLead: true }]),
    ).toThrow(/phone question/);
    expect(() =>
      assertLeadLinkFields([
        {
          key: 'g',
          label: 'G',
          type: 'group',
          fields: [{ key: 'p', label: 'P', type: 'phone', linkToLead: true }],
        },
      ]),
    ).toThrow(/top-level/);
  });

  it('keeps the last 10 digits of a phone answer', () => {
    expect(phoneLast10('+91 98290-12345')).toBe('9829012345');
    expect(phoneLast10('12345')).toBeNull();
    expect(phoneLast10(null)).toBeNull();
  });

  it('cleans lead link settings', () => {
    expect(
      normalizeLeadLink({
        createLead: true,
        nameKey: ' customer_name ',
        junk: 1,
        actions: {
          stageId: STAGE,
          tags: ['Visited', 'Visited', ' '],
          fieldMap: { city: 'city_answer', budget: '' },
          assign: { mode: 'user', userId: USER },
          note: '  Came via {form} ',
        },
      }),
    ).toEqual({
      createLead: true,
      nameKey: 'customer_name',
      actions: {
        stageId: STAGE,
        tags: ['Visited'],
        fieldMap: { city: 'city_answer' },
        assign: { mode: 'user', userId: USER, onlyIfUnassigned: true },
        note: 'Came via {form}',
      },
    });
    expect(() => normalizeLeadLink({ actions: { assign: { mode: 'user' } } })).toThrow();
    expect(normalizeLeadLink(null)).toBeUndefined();
  });

  it('builds the filled-form filter from ids or the old hasVisits flag', () => {
    expect(filledFormCondition(undefined, undefined)).toBeUndefined();
    expect(filledFormCondition('not-a-uuid')).toBeUndefined();
    expect(filledFormCondition(STAGE)).toBeDefined();
    expect(filledFormCondition(undefined, 'true')).toBeDefined();
  });
});
