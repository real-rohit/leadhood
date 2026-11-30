import {
  BRIEF_DAYS,
  BRIEF_DEFAULT_DAYS,
  BRIEF_LEADER_SECTIONS,
  BRIEF_LIST_SECTIONS,
  BRIEF_SECTION_IDS,
  briefCap,
  briefCustomId,
  briefDueNow,
  briefHash,
  briefOrder,
  briefProblem,
  briefShows,
  briefTime,
  memberOwnSections,
  parseMemberBrief,
  resolveBrief,
} from './member-brief';
import { parseAppSettings, resolveAppConfig } from './member-app-config';

const PRESET = '11111111-1111-4111-8111-111111111111';

describe('member brief setup', () => {
  it('keeps known fields, drops unknown section ids, unusable owner sections and anything past 5', () => {
    const brief = parseMemberBrief({
      sections: [{ id: 'plan', on: false }, { id: 'nope', on: true }, { id: 'top3', on: true, size: 2 }, { id: 'custom:gujarat', on: true }, { id: 'custom:gone', on: true }, { id: 'plan', on: true }],
      custom: [
        { id: 'gujarat', title: ' Gujarat builders ', kind: 'leads', presetId: PRESET, limit: 4 },
        { id: 'bad', title: 'No filter', kind: 'leads' },
        { id: 'q', title: 'Likely orders', kind: 'ask', prompt: 'Which 3 customers will order?' },
        { id: 't', title: 'Checklist', kind: 'text', text: 'Open the yard\nCheck stock' },
        { id: 'k', title: 'Overdue calls', kind: 'tasks', due: 'overdue', taskKind: 'lead' },
        { id: 'x', title: 'Five', kind: 'text', text: 'a' },
        { id: 'y', title: 'Six', kind: 'text', text: 'b' },
      ],
      time: '7:30',
      days: ['sat', 'mon', 'funday'],
      length: 'short',
      note: '  Focus on Gujarat builders this week ',
      memberCanEdit: true,
      junk: 1,
    });
    expect(brief).toEqual({
      custom: [
        { id: 'gujarat', title: 'Gujarat builders', kind: 'leads', presetId: PRESET, limit: 4 },
        { id: 'q', title: 'Likely orders', kind: 'ask', prompt: 'Which 3 customers will order?' },
        { id: 't', title: 'Checklist', kind: 'text', text: 'Open the yard\nCheck stock' },
        { id: 'k', title: 'Overdue calls', kind: 'tasks', taskKind: 'lead', due: 'overdue' },
        { id: 'x', title: 'Five', kind: 'text', text: 'a' },
      ],
      sections: [{ id: 'plan', on: false }, { id: 'top3', on: true, size: 2 }, { id: 'custom:gujarat', on: true }],
      time: '07:30',
      days: ['mon', 'sat'],
      length: 'short',
      note: 'Focus on Gujarat builders this week',
      memberCanEdit: true,
    });
    expect(parseMemberBrief('x')).toBeNull();
    expect(parseMemberBrief({})).toEqual({});
  });

  it('is a member app key: parsed with the other settings and resolved for the phone', () => {
    const app = parseAppSettings({ aiAgentBrief: { memberCanEdit: true, sections: [{ id: 'pulse', on: false }] } });
    expect(app.aiAgentBrief).toEqual({ memberCanEdit: true, sections: [{ id: 'pulse', on: false }] });
    expect(resolveAppConfig({ role: 'agent', settings: { app } }).aiAgentBriefEdit).toBe(true);
    expect(resolveAppConfig({ role: 'agent', settings: {} }).aiAgentBriefEdit).toBe(false);
  });

  it('says why a sent setup cannot be saved', () => {
    expect(briefProblem({ time: '25:00' })).toMatch(/HH:MM/);
    expect(briefProblem({ days: ['someday'] })).toMatch(/days/);
    expect(briefProblem({ length: 'huge' })).toMatch(/length/);
    expect(briefProblem({ custom: [{ id: 'a', title: 'A', kind: 'ask' }] })).toMatch(/"A" is not complete/);
    expect(briefProblem({ custom: Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, title: 'T', kind: 'text', text: 'x' })) })).toMatch(/At most 5/);
    expect(briefProblem({ sections: [{ id: 'plan', on: true, size: 99 }] })).toMatch(/size/);
    expect(briefProblem({ time: '09:00', days: ['mon'], sections: [{ id: 'plan', on: false }] })).toBeNull();
  });

  it('orders: listed ids as set, a built-in not listed at its default place, owner sections before the closing chips', () => {
    expect(briefOrder(undefined, undefined)).toEqual([...BRIEF_SECTION_IDS]);
    const order = briefOrder([{ id: 'recap', on: true }, { id: 'top3', on: true }, { id: 'chips', on: true }], [{ id: 'a', title: 'A', kind: 'text', text: 'x' }]);
    // coach follows recap (its default neighbour), handoff follows top3.
    expect(order.slice(0, 4)).toEqual(['recap', 'coach', 'top3', 'handoff']);
    expect(order.slice(-2)).toEqual(['custom:a', 'chips']);
    expect(order).toHaveLength(BRIEF_SECTION_IDS.length + 1);
  });

  it('resolves defaults: no setup = every section, every day, org start hour; a saved setup = Mon–Sat', () => {
    const none = resolveBrief(null, { startHour: 10 });
    expect(none).toMatchObject({ saved: false, time: '10:00', length: 'standard', note: '', memberCanEdit: false });
    expect(none.days).toEqual([...BRIEF_DAYS]);
    expect(none.order).toEqual([...BRIEF_SECTION_IDS]);
    expect(Object.values(none.on).every(Boolean)).toBe(true);
    const saved = resolveBrief({ note: 'Hi' }, { startHour: 10 });
    expect(saved.days).toEqual([...BRIEF_DEFAULT_DAYS]);
    expect(saved.saved).toBe(true);
  });

  it("lays the member's own order over the owner's only while they may edit; owner sections keep their slots", () => {
    const owner = {
      sections: [{ id: 'top3', on: true }, { id: 'custom:a', on: true }, { id: 'plan', on: true }, { id: 'pulse', on: false }],
      custom: [{ id: 'a', title: 'A', kind: 'text' as const, text: 'x' }],
      mine: [{ id: 'plan' as const, on: true }, { id: 'top3' as const, on: false }, { id: 'pulse' as const, on: true }],
    };
    const pick = (order: string[]) => order.filter((id) => ['top3', 'custom:a', 'plan'].includes(id));
    const locked = resolveBrief(owner);
    expect(pick(locked.order)).toEqual(['top3', 'custom:a', 'plan']);
    expect(locked.on.top3).toBe(true);
    const open = resolveBrief({ ...owner, memberCanEdit: true });
    expect(open.order[0]).toBe('plan');
    expect(open.order.indexOf('custom:a')).toBe(locked.order.indexOf('custom:a'));
    expect(pick(open.order)).toEqual(['plan', 'top3', 'custom:a']);
    expect(open.on.top3).toBe(false);
    // What the owner switched off stays off, whatever the member's list says.
    expect(open.on.pulse).toBe(false);
  });

  it("a member's own change is only the built-in sections' order and on/off", () => {
    expect(memberOwnSections([{ id: 'plan', on: false }, { id: 'custom:a', on: false }, { id: 'top3' }])).toEqual([
      { id: 'plan', on: false },
      { id: 'top3', on: true },
    ]);
    expect(memberOwnSections('plan')).toBeNull();
    expect(memberOwnSections([{ on: true }])).toBeNull();
  });

  it('caps lists by size, then length; short leaves out recap and coach', () => {
    const r = resolveBrief({ length: 'short', sections: [{ id: 'plan', on: true, size: 7 }, { id: 'waiting', on: false }] });
    expect(briefCap(r, 'plan', 14, 30)).toBe(7);
    expect(briefCap(r, 'dontLose', 5, 10)).toBe(3);
    expect(briefCap(resolveBrief({ length: 'full' }), 'dontLose', 5, 10)).toBe(10);
    expect(briefCap(resolveBrief(null), 'dontLose', 5, 10)).toBe(5);
    expect(briefShows(r, 'recap')).toBe(false);
    expect(briefShows(r, 'waiting')).toBe(false);
    expect(briefShows(r, 'plan')).toBe(true);
  });

  it('is due from the ready time for three hours, on the listed days only', () => {
    const r = resolveBrief({ time: '07:30', days: ['mon', 'tue'] });
    expect(briefDueNow(r, { minutes: 7 * 60 + 29, weekday: 1 })).toBe(false);
    expect(briefDueNow(r, { minutes: 7 * 60 + 30, weekday: 1 })).toBe(true);
    expect(briefDueNow(r, { minutes: 10 * 60 + 29, weekday: 2 })).toBe(true);
    expect(briefDueNow(r, { minutes: 10 * 60 + 30, weekday: 2 })).toBe(false);
    expect(briefDueNow(r, { minutes: 8 * 60, weekday: 0 })).toBe(false);
    // Saved without days: Monday to Saturday, never Sunday.
    expect(briefDueNow(resolveBrief({}, { startHour: 9 }), { minutes: 9 * 60, weekday: 0 })).toBe(false);
    expect(briefDueNow(resolveBrief({}, { startHour: 9 }), { minutes: 9 * 60, weekday: 6 })).toBe(true);
  });

  it('small helpers', () => {
    expect(briefTime('9:05')).toBe('09:05');
    expect(briefTime('24:00')).toBeNull();
    expect(briefCustomId('Gujarat builders!', [])).toBe('gujarat-builders');
    expect(briefCustomId('Gujarat builders', ['gujarat-builders'])).toBe('gujarat-builders-2');
    expect(briefCustomId('गुजरात', [])).toBe('section');
    expect(briefHash({ a: 1 })).toBe(briefHash({ a: 1 }));
    expect(briefHash({ a: 1 })).not.toBe(briefHash({ a: 2 }));
  });

  it('webJobs (capture schedules) is a built-in list section for people who lead', () => {
    expect(BRIEF_SECTION_IDS).toContain('webJobs');
    expect(BRIEF_LIST_SECTIONS).toContain('webJobs');
    expect(BRIEF_LEADER_SECTIONS).toContain('webJobs');
    const b = parseMemberBrief({ sections: [{ id: 'webJobs', on: false, size: 4 }] });
    expect(b?.sections).toEqual([{ id: 'webJobs', on: false, size: 4 }]);
    const r = resolveBrief(b);
    expect(briefShows(r, 'webJobs')).toBe(false);
    // Default: on (the edition hides it when the org has no schedule).
    expect(briefShows(resolveBrief(null), 'webJobs')).toBe(true);
    expect(briefCap(resolveBrief({ sections: [{ id: 'webJobs', on: true, size: 4 }] }), 'webJobs', 8, 15)).toBe(4);
  });
});
