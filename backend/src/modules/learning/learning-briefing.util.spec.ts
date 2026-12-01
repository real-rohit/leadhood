import {
  applyBriefingEdit,
  brainTextDiff,
  brainTextWarnings,
  normaliseBrainText,
  pickTestScenarios,
  type BrainText,
} from './learning-briefing.util.js';
import { extrasFor } from './learning-versions.service.js';

const base: BrainText = {
  briefing: 'You are the assistant of Oak and Iron Works. Answer first. '.repeat(6),
  handbook: [
    { topic: 'delivery', title: 'Delivery', body: 'We deliver in 10 to 14 days in Jaipur.' },
    { topic: 'payment', title: 'Payment', body: 'Take 40% advance.' },
  ],
  businessFacts: [{ key: 'city', value: 'Jaipur' }],
  hardPolicySummary: '- Never give more than 5% discount.\n- Never share a supplier name.',
  teamContacts: [{ name: 'Showroom', phone: '+919829011111' }],
};

describe('normaliseBrainText', () => {
  it('keeps what is not sent, cleans topic names', () => {
    const r = normaliseBrainText({ handbook: [{ topic: 'New Topic!', title: 'New', body: 'Text here.' }] }, base);
    expect(r.briefing).toBe(base.briefing.trim());
    expect(r.handbook).toEqual([{ topic: 'new-topic', title: 'New', body: 'Text here.' }]);
    expect(r.teamContacts).toEqual(base.teamContacts);
  });
  it('refuses a short or over-budget briefing, duplicate topics, long facts, bad contacts', () => {
    expect(() => normaliseBrainText({ briefing: 'short' }, base)).toThrow(/at least 200/);
    expect(() => normaliseBrainText({ briefing: 'x'.repeat(14_500) }, base)).toThrow(/too long/);
    expect(() => normaliseBrainText({ briefing: 'word '.repeat(2900) }, base)).toThrow(/too long/);
    expect(() => normaliseBrainText({ handbook: [base.handbook[0], { ...base.handbook[0] }] }, base)).toThrow(/own name/);
    expect(() => normaliseBrainText({ businessFacts: [{ key: 'a', value: 'x'.repeat(301) }] }, base)).toThrow(/300/);
    expect(() => normaliseBrainText({ teamContacts: [{ name: 'x', phone: '12345' }] }, base)).toThrow(/full phone/);
  });
  it('does not apply the shared-code business-words guard to the business\'s own text', () => {
    const r = normaliseBrainText({ handbook: [{ topic: 'stone-care', title: 'Granite and marble care', body: 'Seal granite once a year.' }] }, base);
    expect(r.handbook[0].body).toContain('granite');
  });
});

describe('warnings and diff', () => {
  it('warns when a hard limit or a team contact is removed, on stray numbers and long briefings', () => {
    const after = normaliseBrainText(
      {
        hardPolicySummary: '- Never give more than 5% discount.',
        teamContacts: [],
        handbook: [...base.handbook, { topic: 'call', title: 'Call', body: 'Call +91 90000 12345 for help.' }],
        briefing: 'Long briefing sentence about the business. '.repeat(240),
      },
      base,
    );
    const w = brainTextWarnings(base, after, ['+919829011111']).join('\n');
    expect(w).toMatch(/hard limit was removed: "Never share a supplier name."/);
    expect(w).toMatch(/team contact was removed: Showroom/);
    expect(w).toMatch(/not the business's own/);
    expect(w).toMatch(/briefing is long/);
    const d = brainTextDiff(base, after);
    expect(d).toMatchObject({ limitsChanged: true, contactsChanged: true, briefingChanged: true });
    expect(d.handbook.added).toEqual(['call']);
  });
});

describe('applyBriefingEdit (briefing_edit candidates)', () => {
  const v = { briefing: 'Answer first. Ask one question.', handbook: base.handbook };
  it('replaces the exact before text', () => {
    expect(applyBriefingEdit(v, { target: 'briefing', before: 'Ask one question.', after: 'Ask only when it helps.' }).briefing).toBe(
      'Answer first. Ask only when it helps.',
    );
  });
  it('refuses when the before text is gone', () => {
    expect(() => applyBriefingEdit(v, { target: 'briefing', before: 'Not there', after: 'x' })).toThrow(/no longer/);
  });
  it('appends with an empty before, edits or adds a handbook topic', () => {
    expect(applyBriefingEdit(v, { target: 'briefing', before: '', after: 'Be warm.' }).briefing).toBe('Answer first. Ask one question.\n\nBe warm.');
    const h = applyBriefingEdit(v, { target: 'handbook', topic: 'delivery', before: '10 to 14', after: '7 to 10' }).handbook;
    expect(h[0].body).toBe('We deliver in 7 to 10 days in Jaipur.');
    const n = applyBriefingEdit(v, { target: 'handbook', topic: 'Returns', title: 'Returns', before: '', after: 'No returns on custom work.' }).handbook;
    expect(n.at(-1)).toEqual({ topic: 'returns', title: 'Returns', body: 'No returns on custom work.' });
  });
});

describe('test scenario pick', () => {
  const sc = (id: string, pattern: string, text: string) => ({ id, pattern, customerTurn: [text], history: [] });
  it('scenarios touching the changed topics first, then a round-robin fill', () => {
    const all = [sc('a', 'p1', 'when is delivery?'), sc('b', 'p1', 'price?'), sc('c', 'p2', 'hello'), sc('d', 'p2', 'delivery to Pune')];
    const r = pickTestScenarios(all, [{ topic: 'delivery', title: 'Delivery' }], 3);
    expect(r.touching).toBe(2);
    expect(r.picked.map((s) => s.id)).toEqual(['a', 'd', 'b']);
    expect(pickTestScenarios(all, [], 2).picked.map((s) => s.id)).toEqual(['a', 'c']);
  });
});

describe('extrasFor', () => {
  it('takes the nearest version up the parent chain that has extras', () => {
    const parents: Record<string, string | null> = { v3: 'v2', v2: 'v1', v1: null };
    expect(extrasFor({ v1: { hardPolicySummary: 'one' } }, 'v3', (id) => parents[id])).toEqual({ hardPolicySummary: 'one' });
    expect(extrasFor({ v1: { hardPolicySummary: 'one' }, v2: { hardPolicySummary: 'two' } }, 'v3', (id) => parents[id])?.hardPolicySummary).toBe('two');
    expect(extrasFor({}, 'v3', (id) => parents[id])).toBeNull();
  });
});
