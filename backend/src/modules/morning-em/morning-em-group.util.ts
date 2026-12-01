/**
 * The Morning EM in a WhatsApp group, with no I/O: what a typed message asks for (the AI fills the
 * shape, the checks here decide) and the lines of the daily report. Every line is a fixed sentence
 * looked up by key; names, numbers and what people typed go in as params.
 */
import {
  EM_STEPS,
  MAX_LEAD_PROBLEMS,
  MAX_PLAN_QUESTIONS,
  type EmRules,
  type EmStep,
  type MorningEmSettings,
} from './morning-em.util.js';

export const EM_GROUP_ACTIONS = [
  'report',
  'member',
  'settings',
  'set_number',
  'set_time',
  'set_step',
  'add_question',
  'remove_question',
  'add_training',
  'remove_training',
  'add_plan_question',
  'remove_plan_question',
  'add_lead_reason',
  'remove_lead_reason',
  'set_call_rules',
  'turn_on',
  'turn_off',
  'skip_today',
  'help',
  'none',
] as const;
export type EmGroupAction = (typeof EM_GROUP_ACTIONS)[number];

const NUMBER_FIELDS = [
  'minCalls',
  'minVisits',
  'lateTasksPerDay',
  'warnings',
  'connectedGoal',
  'longCallGoal',
] as const;
const TIME_FIELDS = ['officeStart', 'officeEnd', 'reportTime'] as const;
export type EmNumberField = (typeof NUMBER_FIELDS)[number];
export type EmTimeField = (typeof TIME_FIELDS)[number];

/** What the model returns for one group message. */
export const EM_GROUP_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: [...EM_GROUP_ACTIONS] },
    member: {
      type: 'string',
      description:
        'team member id from the list when the message is about one person, else empty',
    },
    numberField: { type: 'string', enum: [...NUMBER_FIELDS, ''] },
    timeField: { type: 'string', enum: [...TIME_FIELDS, ''] },
    value: {
      type: 'string',
      description: 'the number, or the time as HH:MM (24 hour), or empty',
    },
    step: { type: 'string', enum: [...EM_STEPS, ''] },
    on: { type: 'boolean' },
    text: {
      type: 'string',
      description:
        "the question, the customer line, the reason or the rules text, in the sender's words",
    },
    answer: {
      type: 'string',
      description:
        'the right answer of a practice question, or the advice shown for a lead reason, else empty',
    },
    day: {
      type: 'string',
      description: 'YYYY-MM-DD when another day is asked for, else empty',
    },
  },
  required: ['action'],
};

export const EM_GROUP_SYSTEM = [
  'You read one WhatsApp message typed in a team\'s "Morning EM" group and say what it asks for. You never answer the message yourself.',
  "The Morning EM is the daily start-of-work check each calling team member does in the app: plan for today, yesterday's call report, mistakes from call recordings, practice questions, a score.",
  "Actions: report = today's (or one day's) summary of everyone. member = one person's EM in detail. settings = show the current setup. set_number = change minCalls (fewest calls to plan), minVisits, lateTasksPerDay, warnings, connectedGoal (connected calls for full marks) or longCallGoal (long calls for full marks). set_time = change officeStart, officeEnd or reportTime. set_step = switch one part on or off (planCalls, planTasks, planVisits, reportCalls, reportLongCalls, reportOfficeTime, leadProblem, ownQuestions, mistakes, training, score). add_question / remove_question = the owner's own questions asked in the EM. add_training / remove_training = a practice question with its right answer. add_plan_question / remove_plan_question = one more \"how many will you do today\" number question in the plan (value = the fewest to plan, when given). add_lead_reason / remove_lead_reason = a reason offered when someone says the leads are not good (answer = the advice shown for it). set_call_rules = what a good call is, used to judge recordings. turn_on / turn_off = the EM for one person (member needed) or for everyone. skip_today = let one person skip today's EM. help = asks what can be done here. none = greetings, thanks, chat, anything else.",
  'When the message names a person, put that person\'s id from the team list in "member"; a change that names a person applies to that person only. If the name matches nobody, leave "member" empty and use action "none".',
  'Never invent a number, a time or a question that is not in the message.',
].join('\n');

export interface EmGroupCommand {
  action: EmGroupAction;
  memberId: string | null;
  numberField: EmNumberField | null;
  timeField: EmTimeField | null;
  value: string;
  step: EmStep | null;
  on: boolean;
  text: string;
  answer: string;
  day: string | null;
}

const str = (v: unknown, max: number) =>
  typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '';

/** The model's reply, checked field by field; anything odd becomes "none". */
export function cleanGroupCommand(
  raw: unknown,
  memberIds: ReadonlySet<string>,
): EmGroupCommand {
  const r =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const action = (EM_GROUP_ACTIONS as readonly string[]).includes(
    String(r.action),
  )
    ? (r.action as EmGroupAction)
    : 'none';
  const member = str(r.member, 64);
  const day = str(r.day, 10);
  const cmd: EmGroupCommand = {
    action,
    memberId: member && memberIds.has(member) ? member : null,
    numberField: (NUMBER_FIELDS as readonly string[]).includes(
      String(r.numberField),
    )
      ? (r.numberField as EmNumberField)
      : null,
    timeField: (TIME_FIELDS as readonly string[]).includes(String(r.timeField))
      ? (r.timeField as EmTimeField)
      : null,
    value: str(r.value, 20),
    step: (EM_STEPS as readonly string[]).includes(String(r.step))
      ? (r.step as EmStep)
      : null,
    on: r.on !== false,
    text: str(r.text, 2000),
    answer: str(r.answer, 400),
    day: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null,
  };
  const missing =
    (cmd.action === 'set_number' &&
      (!cmd.numberField || !/^\d{1,4}$/.test(cmd.value))) ||
    (cmd.action === 'set_time' &&
      (!cmd.timeField || !/^([01]\d|2[0-3]):[0-5]\d$/.test(cmd.value))) ||
    (cmd.action === 'set_step' && !cmd.step) ||
    ((cmd.action === 'add_question' ||
      cmd.action === 'remove_question' ||
      cmd.action === 'add_plan_question' ||
      cmd.action === 'remove_plan_question' ||
      cmd.action === 'add_lead_reason' ||
      cmd.action === 'remove_lead_reason' ||
      cmd.action === 'set_call_rules') &&
      !cmd.text) ||
    (cmd.action === 'add_training' && (!cmd.text || !cmd.answer)) ||
    (cmd.action === 'remove_training' && !cmd.text) ||
    ((cmd.action === 'member' || cmd.action === 'skip_today') && !cmd.memberId);
  return missing ? { ...cmd, action: 'none' } : cmd;
}

/** Actions that change the setup: owner / admin only. */
export function changesSetup(action: EmGroupAction): boolean {
  return !['report', 'member', 'settings', 'help', 'none'].includes(action);
}

/**
 * The setup patch a command stands for, or null when it changes nothing (the thing to remove is
 * not there, the list is full). A command about one member writes that member's own rules.
 */
export function patchForCommand(
  cmd: EmGroupCommand,
  settings: MorningEmSettings,
): Record<string, unknown> | null {
  const own = cmd.memberId ? (settings.members[cmd.memberId] ?? {}) : null;
  const rule = (
    rules: Partial<Record<keyof EmRules, unknown>>,
  ): Record<string, unknown> =>
    cmd.memberId ? { members: { [cmd.memberId]: rules } } : rules;
  const same = (a: string, b: string) =>
    a.toLowerCase().includes(b.toLowerCase()) ||
    b.toLowerCase().includes(a.toLowerCase());
  switch (cmd.action) {
    case 'set_number':
      return rule({ [cmd.numberField!]: Number(cmd.value) });
    case 'set_time':
      // The report time is one for the organization, never per member.
      return cmd.timeField === 'reportTime'
        ? { reportTime: cmd.value }
        : rule({ [cmd.timeField!]: cmd.value });
    case 'set_step':
      return rule({ steps: { [cmd.step!]: cmd.on } });
    case 'set_call_rules':
      return rule({ coachRules: cmd.text });
    case 'add_question': {
      const list = own?.questions ?? settings.questions;
      if (list.some((q) => q.text.toLowerCase() === cmd.text.toLowerCase()))
        return null;
      return rule({ questions: [...list, { text: cmd.text }] });
    }
    case 'remove_question': {
      const list = own?.questions ?? settings.questions;
      const left = list.filter((q) => !same(q.text, cmd.text));
      return left.length === list.length ? null : rule({ questions: left });
    }
    case 'add_training': {
      const list = own?.training ?? settings.training;
      if (
        list.some(
          (t) => t.customerLine.toLowerCase() === cmd.text.toLowerCase(),
        )
      )
        return null;
      return rule({
        training: [
          ...list,
          { customerLine: cmd.text, modelAnswer: cmd.answer },
        ],
      });
    }
    case 'remove_training': {
      const list = own?.training ?? settings.training;
      const left = list.filter((t) => !same(t.customerLine, cmd.text));
      return left.length === list.length ? null : rule({ training: left });
    }
    case 'add_plan_question': {
      const list = own?.planQuestions ?? settings.planQuestions;
      if (
        list.length >= MAX_PLAN_QUESTIONS ||
        list.some((q) => q.text.toLowerCase() === cmd.text.toLowerCase())
      )
        return null;
      const min = /^\d{1,4}$/.test(cmd.value) ? Number(cmd.value) : 0;
      return rule({ planQuestions: [...list, { text: cmd.text, min }] });
    }
    case 'remove_plan_question': {
      const list = own?.planQuestions ?? settings.planQuestions;
      const left = list.filter((q) => !same(q.text, cmd.text));
      return left.length === list.length ? null : rule({ planQuestions: left });
    }
    case 'add_lead_reason': {
      const list = own?.leadProblems ?? settings.leadProblems;
      if (
        list.length >= MAX_LEAD_PROBLEMS ||
        list.some((q) => q.text.toLowerCase() === cmd.text.toLowerCase())
      )
        return null;
      return rule({
        leadProblems: [...list, { text: cmd.text, tip: cmd.answer }],
      });
    }
    case 'remove_lead_reason': {
      const list = own?.leadProblems ?? settings.leadProblems;
      const left = list.filter((q) => !same(q.text, cmd.text));
      return left.length === list.length ? null : rule({ leadProblems: left });
    }
    case 'turn_on':
      if (!cmd.memberId) return { enabled: true };
      // On for this person: with a named list, add them; an empty list already means everyone.
      if (!settings.enabled) return { enabled: true, userIds: [cmd.memberId] };
      return settings.userIds.length && !settings.userIds.includes(cmd.memberId)
        ? { userIds: [...settings.userIds, cmd.memberId] }
        : null;
    case 'turn_off':
      if (!cmd.memberId) return { enabled: false };
      // Off for one person needs a named list; "everyone" (empty list) cannot leave one out.
      return settings.userIds.includes(cmd.memberId)
        ? { userIds: settings.userIds.filter((id) => id !== cmd.memberId) }
        : null;
    default:
      return null;
  }
}

export type Say = (
  key: string,
  params?: Record<string, string | number>,
) => string;

export interface EmDaySession {
  userId: string;
  name: string | null;
  status: string;
  flagged: boolean;
  minCalls: number;
  score: number | null;
  plan: Record<string, any>;
  yesterday: Record<string, any> | null;
  mistakes: Array<Record<string, any>>;
  answers: Array<Record<string, any>>;
}

export interface EmDay {
  day: string;
  pending: Array<{ userId: string; name: string | null }>;
  sessions: EmDaySession[];
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** The daily report: one line per member, low plans and not-done on top. */
export function reportLines(list: EmDay, say: Say): string[] {
  const done = list.sessions.filter((s) => s.status === 'done');
  const lines = [say('gb.em.reportTitle', { day: list.day })];
  const total = list.sessions.length + list.pending.length;
  if (!total) return [...lines, say('gb.em.reportEmpty')];
  lines.push(say('gb.em.reportCount', { done: done.length, total }));
  for (const s of list.sessions.filter((x) => x.flagged))
    lines.push(
      say('gb.em.lineFlagged', {
        name: s.name || '—',
        calls: n(s.plan.calls),
        min: s.minCalls,
      }),
    );
  for (const p of list.pending)
    lines.push(say('gb.em.linePending', { name: p.name || '—' }));
  for (const s of list.sessions) {
    const name = s.name || '—';
    if (s.status === 'skipped') lines.push(say('gb.em.lineSkipped', { name }));
    else if (s.status !== 'done') lines.push(say('gb.em.lineOpen', { name }));
    else {
      lines.push(
        say('gb.em.lineDone', {
          name,
          score: s.score ?? 0,
          calls: n(s.plan.calls),
          tasks: n(s.plan.tasks),
          visits: n(s.plan.visits),
          connected: n(s.yesterday?.connected),
          dialed: n(s.yesterday?.dialed),
        }),
      );
      const first = s.mistakes[0];
      if (first?.better)
        lines.push(
          say('gb.em.lineMistake', {
            text: String(first.why || first.better).slice(0, 160),
          }),
        );
    }
  }
  lines.push(say('gb.em.reportHint'));
  return lines;
}

/** One member's EM in full: numbers, plan, mistakes and every answer they wrote. */
export function memberLines(s: EmDaySession, day: string, say: Say): string[] {
  const name = s.name || '—';
  const lines = [say('gb.em.memberTitle', { name, day })];
  if (s.status === 'skipped')
    return [...lines, say('gb.em.lineSkipped', { name })];
  const y = s.yesterday ?? {};
  lines.push(
    say('gb.em.memberCalls', {
      planned: n(y.plannedCalls),
      dialed: n(y.dialed),
      connected: n(y.connected),
      unique: n(y.uniquePhones),
      long: n(y.longCalls),
    }),
  );
  if (s.status !== 'done') lines.push(say('gb.em.lineOpen', { name }));
  else {
    lines.push(
      say('gb.em.memberPlan', {
        calls: n(s.plan.calls),
        tasks: n(s.plan.tasks),
        visits: n(s.plan.visits),
        score: s.score ?? 0,
      }),
    );
    if (s.flagged)
      lines.push(
        say('gb.em.lineFlagged', {
          name,
          calls: n(s.plan.calls),
          min: s.minCalls,
        }),
      );
  }
  for (const m of s.mistakes.slice(0, 3))
    lines.push(
      say('gb.em.memberMistake', {
        customer: String(m.customerName || m.phone || '—'),
        said: String(m.agentSaid || '').slice(0, 140),
        better: String(m.better || '').slice(0, 200),
      }),
    );
  for (const a of s.answers.slice(0, 20))
    lines.push(
      say('gb.em.memberAnswer', {
        question: String(a.question || a.key || '').slice(0, 160),
        answer: String(a.answer || '').slice(0, 300),
      }),
    );
  return lines;
}

/** The setup as the group sees it. */
export function settingsLines(
  settings: MorningEmSettings,
  names: ReadonlyMap<string, string>,
  say: Say,
): string[] {
  const who = settings.userIds.length
    ? settings.userIds.map((id) => names.get(id) || '—').join(', ')
    : say('gb.em.everyone');
  const off = EM_STEPS.filter((step) => !settings.steps[step]);
  const lines = [
    say(settings.enabled ? 'gb.em.setOn' : 'gb.em.setOff'),
    say('gb.em.setWho', { who }),
    say('gb.em.setNumbers', {
      calls: settings.minCalls,
      visits: settings.minVisits,
      late: settings.lateTasksPerDay,
      warnings: settings.warnings,
    }),
    say('gb.em.setTimes', {
      start: settings.officeStart,
      end: settings.officeEnd,
      report: settings.reportTime,
    }),
  ];
  if (off.length)
    lines.push(say('gb.em.setStepsOff', { steps: off.join(', ') }));
  settings.questions.forEach((q, i) =>
    lines.push(say('gb.em.setQuestion', { n: i + 1, text: q.text })),
  );
  settings.training.forEach((t, i) =>
    lines.push(say('gb.em.setTraining', { n: i + 1, text: t.customerLine })),
  );
  settings.planQuestions.forEach((q, i) =>
    lines.push(say('gb.em.setPlanQuestion', { n: i + 1, text: q.text })),
  );
  settings.leadProblems.forEach((q, i) =>
    lines.push(say('gb.em.setLeadReason', { n: i + 1, text: q.text })),
  );
  if (settings.coachRules)
    lines.push(
      say('gb.em.setRules', { text: settings.coachRules.slice(0, 400) }),
    );
  for (const [userId, own] of Object.entries(settings.members))
    lines.push(
      say('gb.em.setMember', {
        name: names.get(userId) || '—',
        rules: Object.keys(own).join(', '),
      }),
    );
  return lines;
}
