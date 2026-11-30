import {
  changesSetup,
  cleanGroupCommand,
  memberLines,
  patchForCommand,
  reportLines,
  settingsLines,
} from './morning-em-group.util.js';
import {
  DEFAULT_MORNING_EM_SETTINGS,
  patchMorningEmSettings,
} from './morning-em.util.js';

const meenu = 'c974ae84-53cd-4f5c-8a62-939000305297';
const shifa = '64b2f162-454e-4a0d-b55a-8ca54de2b37b';
const ids = new Set([meenu, shifa]);
const on = { ...DEFAULT_MORNING_EM_SETTINGS, enabled: true, userIds: [meenu] };
const say = (key: string, params: Record<string, string | number> = {}) =>
  `${key} ${JSON.stringify(params)}`;
const cmd = (raw: Record<string, unknown>) => cleanGroupCommand(raw, ids);

describe('what a group message asks for', () => {
  it('drops a command that lacks what it needs', () => {
    expect(
      cmd({ action: 'set_number', numberField: 'minCalls', value: 'many' })
        .action,
    ).toBe('none');
    expect(
      cmd({ action: 'set_time', timeField: 'reportTime', value: '11 baje' })
        .action,
    ).toBe('none');
    expect(cmd({ action: 'member', member: 'somebody-else' }).action).toBe(
      'none',
    );
    expect(cmd({ action: 'add_training', text: 'Rate is high' }).action).toBe(
      'none',
    );
    expect(cmd({ action: 'delete_everything' }).action).toBe('none');
  });

  it('keeps reading open to the group and changes to owner / admin', () => {
    expect(
      ['report', 'member', 'settings', 'help'].some((a) =>
        changesSetup(a as never),
      ),
    ).toBe(false);
    expect(
      [
        'set_number',
        'set_step',
        'add_question',
        'turn_off',
        'skip_today',
      ].every((a) => changesSetup(a as never)),
    ).toBe(true);
  });
});

describe('the setup change a command stands for', () => {
  const apply = (raw: Record<string, unknown>, settings = on) => {
    const patch = patchForCommand(cmd(raw), settings);
    if (!patch) return null;
    const result = patchMorningEmSettings(settings, patch);
    if (!('settings' in result)) throw new Error(`bad ${result.bad}`);
    return result.settings;
  };

  it('changes a number for everyone or for the member named', () => {
    expect(
      apply({ action: 'set_number', numberField: 'minCalls', value: '80' })
        ?.minCalls,
    ).toBe(80);
    const one = apply({
      action: 'set_number',
      numberField: 'minCalls',
      value: '40',
      member: shifa,
    });
    expect(one?.minCalls).toBe(60);
    expect(one?.members[shifa]).toEqual({ minCalls: 40 });
  });

  it('switches a part off for one member and keeps the report time for the organization', () => {
    expect(
      apply({ action: 'set_step', step: 'training', on: false, member: meenu })
        ?.members[meenu],
    ).toEqual({ steps: { training: false } });
    const t = apply({
      action: 'set_time',
      timeField: 'reportTime',
      value: '11:30',
      member: meenu,
    });
    expect(t?.reportTime).toBe('11:30');
    expect(t?.members).toEqual({});
  });

  it('adds and removes plan questions and lead reasons', () => {
    const added = apply({
      action: 'add_plan_question',
      text: 'How many quotes will you send today?',
      value: '5',
    });
    expect(added?.planQuestions).toMatchObject([
      { text: 'How many quotes will you send today?', min: 5 },
    ]);
    expect(
      apply({ action: 'remove_plan_question', text: 'quotes' }, added!)
        ?.planQuestions,
    ).toEqual([]);
    const reason = apply({
      action: 'add_lead_reason',
      text: 'Wrong city',
      answer: 'Ask where they want delivery',
      member: shifa,
    });
    expect(reason?.leadProblems).toEqual([]);
    expect(reason?.members[shifa]?.leadProblems).toMatchObject([
      { text: 'Wrong city', tip: 'Ask where they want delivery' },
    ]);
    expect(apply({ action: 'remove_lead_reason', text: 'no such' })).toBeNull();
    expect(cmd({ action: 'add_lead_reason' }).action).toBe('none');
  });

  it('adds and removes questions and practice questions', () => {
    const added = apply({
      action: 'add_question',
      text: 'How many old customers will you call today?',
    });
    expect(added?.questions.map((q) => q.text)).toEqual([
      'How many old customers will you call today?',
    ]);
    expect(
      patchForCommand(
        cmd({
          action: 'add_question',
          text: 'how many old customers will you call today?',
        }),
        added!,
      ),
    ).toBeNull();
    expect(
      apply({ action: 'remove_question', text: 'old customers' }, added!)
        ?.questions,
    ).toEqual([]);
    expect(
      patchForCommand(
        cmd({ action: 'remove_question', text: 'salary' }),
        added!,
      ),
    ).toBeNull();
    const practice = apply({
      action: 'add_training',
      text: 'Rate is high',
      answer: 'Compare wastage and quality first',
    });
    expect(practice?.training).toEqual([
      {
        id: 'rate-is-high',
        customerLine: 'Rate is high',
        modelAnswer: 'Compare wastage and quality first',
      },
    ]);
  });

  it('turns the EM on and off for one member through the member list', () => {
    expect(apply({ action: 'turn_on', member: shifa })?.userIds).toEqual([
      meenu,
      shifa,
    ]);
    expect(apply({ action: 'turn_off', member: meenu })?.userIds).toEqual([]);
    expect(
      patchForCommand(cmd({ action: 'turn_off', member: shifa }), on),
    ).toBeNull();
    expect(apply({ action: 'turn_off' })?.enabled).toBe(false);
    expect(
      apply(
        { action: 'turn_on', member: shifa },
        { ...on, enabled: false, userIds: [] },
      ),
    ).toMatchObject({ enabled: true, userIds: [shifa] });
  });
});

describe('what is posted in the group', () => {
  const done = {
    userId: meenu,
    name: 'Meenu',
    status: 'done',
    flagged: true,
    minCalls: 60,
    score: 55,
    plan: { calls: 12, tasks: 15, visits: 2 },
    yesterday: {
      plannedCalls: 30,
      dialed: 69,
      connected: 33,
      uniquePhones: 45,
      longCalls: 1,
    },
    mistakes: [
      {
        customerName: 'Sikender',
        agentSaid: 'Call me if needed',
        why: 'No next step',
        better: 'Ask when the work starts',
      },
    ],
    answers: [
      { question: 'Why so few long calls?', answer: 'Customers cut the call' },
    ],
  };

  it('puts low plans and people who have not done it on top of the report', () => {
    const lines = reportLines(
      {
        day: '2026-11-25',
        pending: [{ userId: shifa, name: 'Shifa' }],
        sessions: [done],
      },
      say,
    );
    expect(lines[1]).toContain('"done":1,"total":2');
    expect(lines[2]).toContain('gb.em.lineFlagged');
    expect(lines[3]).toContain('gb.em.linePending');
    expect(lines.join('\n')).toContain('No next step');
    expect(
      reportLines({ day: '2026-11-25', pending: [], sessions: [] }, say)[1],
    ).toContain('gb.em.reportEmpty');
  });

  it('shows one member with numbers, mistakes and answers, and the setup with own rules', () => {
    const lines = memberLines(done, '2026-11-25', say).join('\n');
    expect(lines).toContain('"dialed":69');
    expect(lines).toContain('Ask when the work starts');
    expect(lines).toContain('Customers cut the call');
    const setup = settingsLines(
      { ...on, members: { [shifa]: { minCalls: 40 } } },
      new Map([
        [meenu, 'Meenu'],
        [shifa, 'Shifa'],
      ]),
      say,
    ).join('\n');
    expect(setup).toContain('"who":"Meenu"');
    expect(setup).toContain('"name":"Shifa","rules":"minCalls"');
  });
});
