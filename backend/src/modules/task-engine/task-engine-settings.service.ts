import { BadRequestException, Injectable } from '@nestjs/common';
import { parseWorkGroupBy } from '../tasks/work-view.util.js';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  DEFAULT_HOLD_REASONS,
  normalizeHoldReasons,
  normalizeWho,
} from './utils/hold.util.js';
import { canAccess, isOwnerRole } from './utils/access.util.js';
import { TeError, tr, type MessageKey } from './i18n/translate.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { memberTemplateIdOf, teamRoleKeysOf } from './utils/team-powers.util.js';
import {
  CASCADE_ALERT_KEYS,
  CASCADE_SETTING_KEYS,
  checklistTemplates,
  processTemplates,
  workGroups,
  type TaskEngineSettingsOverride,
  TASK_ENGINE_ACCESS_AREAS,
  WORKER_BUTTON_KEYS,
  type WorkerButtonKey,
  isTaskEngineLanguage,
  type TaskEngineAccessArea,
  type TaskEngineHoldWho,
  type ScoredWorkKind,
  type TaskEngineLadderStep,
  type TaskEngineQuestionReceiver,
  type TaskEngineSettings,
} from '../../core/database/schema/task_engine.js';

const ORG_ONLY_ALERT_KEYS = [
  'morningDigestAt',
  'eveningSummaryAt',
  'maxPerUserPerDay',
];

/**
 * A group / chain override may hold only cascade keys, and its `alerts` only the
 * per-chain switches. Anything else is refused by name, never dropped silently.
 */
export function checkOverridePatch(patch: unknown) {
  if (!patch || typeof patch !== 'object') return;
  for (const key of Object.keys(patch)) {
    if (!(CASCADE_SETTING_KEYS as readonly string[]).includes(key))
      throw new BadRequestException(
        `"${key}" can only be set at org level, not for one group or chain`,
      );
  }
  const alerts = (patch as Record<string, unknown>).alerts;
  if (alerts === undefined || alerts === null) return;
  if (typeof alerts !== 'object' || Array.isArray(alerts))
    throw new BadRequestException('"alerts" must be an object of switches');
  for (const [k, v] of Object.entries(alerts)) {
    if (ORG_ONLY_ALERT_KEYS.includes(k))
      throw new BadRequestException(
        `"alerts.${k}" is per person: set this at org level`,
      );
    if (!(CASCADE_ALERT_KEYS as readonly string[]).includes(k))
      throw new BadRequestException(`Unknown alert switch "alerts.${k}"`);
    if (typeof v !== 'boolean')
      throw new BadRequestException(`"alerts.${k}" must be true or false`);
  }
}

/** Settings for one chain / group set, and which level each overridden key came from. */
export interface ResolvedSettings {
  settings: TaskEngineSettings;
  sources: Partial<
    Record<string, { level: 'group' | 'chain'; id: string; name: string }>
  >;
}

export const SCORED_WORK_KINDS: ScoredWorkKind[] = [
  'fms',
  'checklist',
  'delegation',
  'material',
  'lead',
  'decision',
];

/** Starting values only — the owner changes all of these from Settings. */
export const DEFAULT_TASK_ENGINE_SETTINGS: TaskEngineSettings = {
  language: 'english',
  escalationLadder: [
    { afterHours: 0, notify: ['assignee'], channels: ['inapp'] },
    { afterHours: 24, notify: ['assignee'], channels: ['inapp', 'whatsapp'] },
    {
      afterHours: 48,
      notify: ['users'],
      userIds: [],
      channels: ['inapp', 'whatsapp'],
    },
    { afterHours: 72, notify: ['users'], userIds: [], channels: ['whatsapp'] },
  ],
  helpSlip: {
    reasons: [
      'Material ran out',
      'Machine broken',
      'No power / labour',
      'Item not found',
      'Something else',
    ],
    routeToUserIds: [],
    escalateAfterHours: 2,
    escalateToUserIds: [],
    categories: [],
    digestTimes: ['12:00', '17:00'],
    requireSolutions: 3,
    allowNoIdea: true,
  },
  questions: {
    enabled: true,
    askModes: ['route'],
    pickFrom: {
      anyone: false,
      roles: ['owner', 'admin', 'manager', 'pc'],
      userIds: [],
    },
    routeOrder: [{ kind: 'assigner' }, { kind: 'pc' }, { kind: 'owner' }],
    allowGeneralInquiry: true,
    inquiryTargets: [{ kind: 'owner' }],
    inquiryDelivery: 'all',
    askChannels: ['app', 'web', 'whatsapp'],
    answerChannels: ['inapp', 'whatsapp'],
    alertChannels: ['inapp', 'whatsapp'],
    allowPhoto: true,
    allowVoice: true,
    answerWithinHours: 4,
    fallbackChain: [{ kind: 'pc' }, { kind: 'owner' }],
    remindPcWhenTaskLate: false,
    autoCloseAfterDays: 7,
  },
  skipReasons: ['Not needed for this item', 'Already done', 'Something else'],
  notifierInstanceId: null,
  alerts: {
    morningDigestAt: '08:00',
    eveningSummaryAt: '19:00',
    maxPerUserPerDay: 10,
    newTask: true,
    late: true,
    helpSlip: true,
    exemptFromDailyLimit: false,
  },
  workingDays: [0, 1, 2, 3, 4, 5, 6],
  holidays: [],
  leaves: [],
  // Rules setup defaults (docs/task-engine-phase2-plan.md §3.3) — pending owner confirm.
  talkMessage: { template: null, targetDivisor: 3, targetMin: 3 },
  itemGroupings: [],
  missingEstimates: [],
  roles: { pcUserIds: [], testUserIds: null },
  score: {
    kinds: {
      fms: true,
      checklist: true,
      delegation: true,
      material: true,
      lead: true,
      decision: true,
    },
    weekStartsOn: 1,
    thresholds: { greenMin: -10, yellowMin: -20 },
    graceMinutes: 0,
  },
  notRequired: {
    needsConfirm: true,
    confirmUserIds: [],
    whilePending: 'open_next',
    noReplyAfterHours: 24,
    noReplyAction: 'escalate',
    escalateToUserIds: [],
  },
  proof: { cameraOnly: true },
  delegation: {
    yellowAfterChanges: 1,
    redAfterChanges: 2,
    overdueIsRed: true,
    freezeOnDone: true,
    defaultTime: '18:00',
    remarkOnDone: 'optional',
    followUpOnDone: true,
    giverCheck: false,
    doerAsksTime: true,
    progressUpdates: true,
    dueRequired: false,
    noDueRemindDays: 3,
  },
  checklist: { expireDaily: true },
  commitment: { lockOnSign: true, editorUserIds: [], reasonRequired: true },
  whatsappReplies: {
    enabled: false,
    testUserIds: [],
    undoMinutes: 10,
    photoWindowMinutes: 5,
    failReplyCooldownMinutes: 10,
  },
  hold: { reasons: DEFAULT_HOLD_REASONS },
  moveBlock: {
    reasons: [
      'Customer order changed',
      'Quality — needs rework',
      'Wrong step earlier',
      'Something else',
    ],
    by: { roles: ['owner', 'admin', 'pc'], userIds: [] },
  },
  stepData: {
    by: { roles: ['owner', 'admin', 'manager', 'pc'], userIds: [] },
    stepDoers: true,
  },
  workerButtons: {
    labels: { done: '', notRequired: '', helpSlip: '', ask: '', newDate: '' },
    hidden: [],
    newDate: false,
    pinTop: false,
    listGroupBy: null,
  },
  workHistory: { cardKeys: {}, editAlertDays: null },
  slipPrint: {
    enabled: true,
    showBusinessName: true,
    headerLine: '',
    footerLine: '',
    showQr: true,
    allAnswers: true,
  },
  // Exactly who could do each before permissions were settings (G1): nobody
  // loses access on the day this ships; the owner narrows it from here.
  access: {
    chains: { roles: ['owner', 'admin'], userIds: [] },
    groups: { roles: ['owner', 'admin'], userIds: [] },
    settings: { roles: ['owner', 'admin'], userIds: [] },
    checklists: { roles: ['owner', 'admin', 'pc', 'manager'], userIds: [] },
    forms: { roles: ['owner', 'admin'], userIds: [] },
    health: { roles: ['owner', 'admin'], userIds: [] },
    delegate: { roles: ['owner', 'admin', 'manager', 'pc'], userIds: [] },
    followUp: { roles: ['owner', 'admin', 'manager', 'pc'], userIds: [] },
    reassign: { roles: ['owner', 'admin', 'manager'], userIds: [] },
    questions: { roles: ['owner', 'admin', 'manager', 'pc'], userIds: [] },
    // History (docs/my-done-work-plan.md): workers get it only when the owner gives it.
    history: { roles: ['owner', 'admin', 'manager'], userIds: [] },
    historyAll: { roles: ['owner', 'admin'], userIds: [] },
  },
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function strings(value: unknown, max = 200): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .map((v) => (typeof v === 'string' ? v.trim() : ''))
        .filter((v) => v && v.length <= max),
    ),
  ];
}

function number(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Receivers list: keeps valid kinds only; `allowAssigner` false drops 'assigner' (inquiries). */
function receivers(
  value: unknown,
  fallback: TaskEngineQuestionReceiver[],
  allowAssigner: boolean,
): TaskEngineQuestionReceiver[] {
  if (!Array.isArray(value)) return fallback;
  const out: TaskEngineQuestionReceiver[] = [];
  for (const r of value) {
    const kind = r && typeof r === 'object' ? r.kind : null;
    if (kind === 'pc' || kind === 'owner') out.push({ kind });
    else if (kind === 'assigner' && allowAssigner) out.push({ kind });
    else if (kind === 'users') {
      const userIds = strings(r.userIds);
      if (userIds.length) out.push({ kind, userIds });
    }
  }
  return out;
}

function pickList<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T[],
  atLeastOne: boolean,
): T[] {
  if (!Array.isArray(value)) return fallback;
  const out = allowed.filter((a) => value.includes(a));
  return atLeastOne && !out.length ? fallback : out;
}

/**
 * Merge stored (possibly partial / older) settings over the defaults and drop
 * anything malformed, so the engine never reads a half-shaped object.
 */
export function normalizeTaskEngineSettings(raw: unknown): TaskEngineSettings {
  const d = DEFAULT_TASK_ENGINE_SETTINGS;
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    any
  >;

  const ladder: TaskEngineLadderStep[] = Array.isArray(src.escalationLadder)
    ? src.escalationLadder
        .filter((s: any) => s && typeof s === 'object')
        .map((s: any) => ({
          afterHours: number(s.afterHours, 0, 0, 24 * 60),
          notify: strings(s.notify).filter(
            (n): n is 'assignee' | 'users' => n === 'assignee' || n === 'users',
          ),
          userIds: strings(s.userIds),
          channels: strings(s.channels).filter(
            (c): c is 'inapp' | 'whatsapp' => c === 'inapp' || c === 'whatsapp',
          ),
        }))
        .filter(
          (s: TaskEngineLadderStep) => s.notify.length && s.channels.length,
        )
        .sort(
          (a: TaskEngineLadderStep, b: TaskEngineLadderStep) =>
            a.afterHours - b.afterHours,
        )
    : d.escalationLadder;

  const help = (src.helpSlip ?? {}) as Record<string, unknown>;
  const obj = (v: unknown) =>
    (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<
      string,
      any
    >;
  const score = obj(src.score);
  const kinds = obj(score.kinds);
  const thresholds = obj(score.thresholds);
  const nr = obj(src.notRequired);
  const deleg = obj(src.delegation);
  const commitment = obj(src.commitment);
  const greenMin = number(
    thresholds.greenMin,
    d.score.thresholds.greenMin,
    -100,
    0,
  );
  const digestTimes =
    help.digestTimes !== undefined
      ? strings(help.digestTimes)
          .filter((t) => HHMM.test(t))
          .sort()
      : d.helpSlip.digestTimes;
  const alerts = (src.alerts ?? {}) as Record<string, unknown>;
  const bool = (v: unknown, fallback: boolean) =>
    typeof v === 'boolean' ? v : fallback;

  const workingDays = Array.isArray(src.workingDays)
    ? [
        ...new Set(
          src.workingDays
            .map(Number)
            .filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6),
        ),
      ]
    : d.workingDays;

  return {
    language: isTaskEngineLanguage(src.language) ? src.language : d.language,
    escalationLadder: ladder,
    helpSlip: {
      reasons:
        help.reasons !== undefined
          ? strings(help.reasons, 80)
          : d.helpSlip.reasons,
      routeToUserIds: strings(help.routeToUserIds),
      escalateAfterHours: number(
        help.escalateAfterHours,
        d.helpSlip.escalateAfterHours,
        0,
        24 * 14,
      ),
      escalateToUserIds: strings(help.escalateToUserIds),
      categories: Array.isArray(help.categories)
        ? help.categories
            .filter((c) => c && typeof c.label === 'string' && c.label.trim())
            .map((c) => ({
              label: String(c.label).trim().slice(0, 80),
              solverUserIds: strings(c.solverUserIds),
              answerWithinHours: number(c.answerWithinHours, 4, 1, 24 * 14),
              fallbackUserIds: strings(c.fallbackUserIds),
            }))
        : [],
      digestTimes,
      requireSolutions: number(
        help.requireSolutions,
        d.helpSlip.requireSolutions,
        0,
        5,
      ),
      allowNoIdea: bool(help.allowNoIdea, d.helpSlip.allowNoIdea),
    },
    questions: (() => {
      const q = obj(src.questions);
      const dq = d.questions;
      const pf = obj(q.pickFrom);
      return {
        enabled: bool(q.enabled, dq.enabled),
        // At least one way to ask must stay on, or the feature would be a dead button.
        askModes: pickList(
          q.askModes,
          ['route', 'pick'] as const,
          dq.askModes,
          true,
        ),
        pickFrom: {
          anyone: bool(pf.anyone, dq.pickFrom.anyone),
          roles: pickList(
            pf.roles,
            ['owner', 'admin', 'manager', 'pc'] as const,
            dq.pickFrom.roles,
            false,
          ),
          userIds: strings(pf.userIds),
        },
        routeOrder: receivers(q.routeOrder, dq.routeOrder, true),
        allowGeneralInquiry: bool(
          q.allowGeneralInquiry,
          dq.allowGeneralInquiry,
        ),
        inquiryTargets: receivers(q.inquiryTargets, dq.inquiryTargets, false),
        inquiryDelivery:
          q.inquiryDelivery === 'all' ||
          q.inquiryDelivery === 'worker_picks' ||
          q.inquiryDelivery === 'sequence'
            ? q.inquiryDelivery
            : dq.inquiryDelivery,
        // The owner may switch every channel off (nobody can ask); that is a valid choice.
        askChannels: pickList(
          q.askChannels,
          ['app', 'web', 'whatsapp'] as const,
          dq.askChannels,
          false,
        ),
        answerChannels: pickList(
          q.answerChannels,
          ['inapp', 'whatsapp'] as const,
          dq.answerChannels,
          false,
        ),
        alertChannels: pickList(
          q.alertChannels,
          ['inapp', 'whatsapp'] as const,
          dq.alertChannels,
          false,
        ),
        allowPhoto: bool(q.allowPhoto, dq.allowPhoto),
        allowVoice: bool(q.allowVoice, dq.allowVoice),
        answerWithinHours: number(
          q.answerWithinHours,
          dq.answerWithinHours,
          1,
          24 * 14,
        ),
        fallbackChain: receivers(q.fallbackChain, dq.fallbackChain, false),
        remindPcWhenTaskLate: bool(
          q.remindPcWhenTaskLate,
          dq.remindPcWhenTaskLate,
        ),
        autoCloseAfterDays: number(
          q.autoCloseAfterDays,
          dq.autoCloseAfterDays,
          0,
          365,
        ),
      };
    })(),
    skipReasons:
      src.skipReasons !== undefined
        ? strings(src.skipReasons, 80)
        : d.skipReasons,
    notifierInstanceId:
      typeof src.notifierInstanceId === 'string' &&
      src.notifierInstanceId.trim()
        ? src.notifierInstanceId.trim()
        : null,
    alerts: {
      morningDigestAt:
        typeof alerts.morningDigestAt === 'string' &&
        HHMM.test(alerts.morningDigestAt)
          ? alerts.morningDigestAt
          : d.alerts.morningDigestAt,
      eveningSummaryAt:
        typeof alerts.eveningSummaryAt === 'string' &&
        HHMM.test(alerts.eveningSummaryAt)
          ? alerts.eveningSummaryAt
          : d.alerts.eveningSummaryAt,
      maxPerUserPerDay: number(
        alerts.maxPerUserPerDay,
        d.alerts.maxPerUserPerDay,
        1,
        100,
      ),
      newTask: bool(alerts.newTask, d.alerts.newTask),
      late: bool(alerts.late, d.alerts.late),
      helpSlip: bool(alerts.helpSlip, d.alerts.helpSlip),
      exemptFromDailyLimit: bool(
        alerts.exemptFromDailyLimit,
        d.alerts.exemptFromDailyLimit,
      ),
    },
    // An empty list would make every deadline unreachable — fall back to all days.
    workingDays: workingDays.length ? workingDays.sort() : d.workingDays,
    holidays: Array.isArray(src.holidays)
      ? src.holidays
          .filter(
            (h: any) =>
              h && typeof h.date === 'string' && ISO_DATE.test(h.date),
          )
          .map((h: any) => ({
            date: h.date,
            ...(typeof h.label === 'string' && h.label.trim()
              ? { label: h.label.trim().slice(0, 80) }
              : {}),
          }))
      : [],
    leaves: Array.isArray(src.leaves)
      ? src.leaves
          .filter(
            (l: any) =>
              l &&
              typeof l.userId === 'string' &&
              ISO_DATE.test(String(l.from)) &&
              ISO_DATE.test(String(l.to)) &&
              String(l.from) <= String(l.to),
          )
          .map((l: any) => ({
            userId: l.userId,
            from: l.from,
            to: l.to,
            backupUserId:
              typeof l.backupUserId === 'string' ? l.backupUserId : null,
          }))
      : [],
    talkMessage: {
      template:
        typeof obj(src.talkMessage).template === 'string' &&
        String(obj(src.talkMessage).template).trim()
          ? String(obj(src.talkMessage).template).slice(0, 2000)
          : null,
      targetDivisor: Math.min(
        30,
        Math.max(1, Number(obj(src.talkMessage).targetDivisor) || 3),
      ),
      targetMin: Math.min(
        100,
        Math.max(0, Number(obj(src.talkMessage).targetMin) || 3),
      ),
    },
    missingEstimates: (Array.isArray(src.missingEstimates)
      ? (src.missingEstimates as unknown[])
      : []
    )
      .map((e) => obj(e))
      .filter(
        (e) =>
          typeof e.formId === 'string' &&
          typeof e.field === 'string' &&
          typeof e.formula === 'string' &&
          String(e.formula).trim(),
      )
      .slice(0, 100)
      .map((e) => ({
        formId: String(e.formId),
        field: String(e.field),
        formula: String(e.formula).trim().slice(0, 1000),
      })),
    itemGroupings: Array.isArray(src.itemGroupings)
      ? (src.itemGroupings as unknown[])
          .map((g) => obj(g))
          .filter(
            (g) =>
              typeof g.templateId === 'string' &&
              typeof g.field === 'string' &&
              typeof g.name === 'string' &&
              String(g.name).trim(),
          )
          .slice(0, 20)
          .map((g, i) => ({
            id: typeof g.id === 'string' && g.id ? g.id : `grouping_${i + 1}`,
            templateId: String(g.templateId),
            name: String(g.name).trim().slice(0, 64),
            field: String(g.field).trim(),
            groups: (Array.isArray(g.groups) ? (g.groups as unknown[]) : [])
              .map((x) => obj(x))
              .filter(
                (x) => typeof x.name === 'string' && String(x.name).trim(),
              )
              .slice(0, 50)
              .map((x) => ({
                name: String(x.name).trim().slice(0, 64),
                contains: strings(x.contains)
                  .map((w) => w.trim())
                  .filter(Boolean)
                  .slice(0, 100),
              })),
            otherName:
              typeof g.otherName === 'string' && g.otherName.trim()
                ? g.otherName.trim().slice(0, 64)
                : null,
          }))
      : [],
    roles: {
      pcUserIds: strings(obj(src.roles).pcUserIds),
      testUserIds: Array.isArray(obj(src.roles).testUserIds)
        ? strings(obj(src.roles).testUserIds)
        : null,
    },
    score: {
      kinds: Object.fromEntries(
        SCORED_WORK_KINDS.map((k) => [k, bool(kinds[k], d.score.kinds[k])]),
      ) as Record<ScoredWorkKind, boolean>,
      weekStartsOn: number(score.weekStartsOn, d.score.weekStartsOn, 0, 6),
      thresholds: {
        greenMin,
        // Yellow can never start above Green.
        yellowMin: Math.min(
          greenMin,
          number(thresholds.yellowMin, d.score.thresholds.yellowMin, -100, 0),
        ),
      },
      graceMinutes: number(
        score.graceMinutes,
        d.score.graceMinutes,
        0,
        24 * 60,
      ),
    },
    notRequired: {
      needsConfirm: bool(nr.needsConfirm, d.notRequired.needsConfirm),
      confirmUserIds: strings(nr.confirmUserIds),
      whilePending:
        nr.whilePending === 'wait' || nr.whilePending === 'open_next'
          ? nr.whilePending
          : d.notRequired.whilePending,
      noReplyAfterHours: number(
        nr.noReplyAfterHours,
        d.notRequired.noReplyAfterHours,
        1,
        24 * 14,
      ),
      noReplyAction:
        nr.noReplyAction === 'auto_approve' || nr.noReplyAction === 'escalate'
          ? nr.noReplyAction
          : d.notRequired.noReplyAction,
      escalateToUserIds: strings(nr.escalateToUserIds),
    },
    proof: {
      cameraOnly: bool(obj(src.proof).cameraOnly, d.proof.cameraOnly),
    },
    delegation: {
      yellowAfterChanges: number(
        deleg.yellowAfterChanges,
        d.delegation.yellowAfterChanges,
        1,
        20,
      ),
      redAfterChanges: number(
        deleg.redAfterChanges,
        d.delegation.redAfterChanges,
        1,
        20,
      ),
      overdueIsRed: bool(deleg.overdueIsRed, d.delegation.overdueIsRed),
      freezeOnDone: bool(deleg.freezeOnDone, d.delegation.freezeOnDone),
      defaultTime:
        typeof deleg.defaultTime === 'string' && HHMM.test(deleg.defaultTime)
          ? deleg.defaultTime
          : d.delegation.defaultTime,
      remarkOnDone:
        deleg.remarkOnDone === 'off' ||
        deleg.remarkOnDone === 'optional' ||
        deleg.remarkOnDone === 'required'
          ? deleg.remarkOnDone
          : d.delegation.remarkOnDone,
      followUpOnDone: bool(deleg.followUpOnDone, d.delegation.followUpOnDone),
      giverCheck: bool(deleg.giverCheck, d.delegation.giverCheck),
      doerAsksTime: bool(deleg.doerAsksTime, d.delegation.doerAsksTime),
      progressUpdates: bool(
        deleg.progressUpdates,
        d.delegation.progressUpdates,
      ),
      dueRequired: bool(deleg.dueRequired, d.delegation.dueRequired),
      noDueRemindDays: number(
        deleg.noDueRemindDays,
        d.delegation.noDueRemindDays,
        0,
        30,
      ),
    },
    checklist: {
      expireDaily: bool(
        obj(src.checklist).expireDaily,
        d.checklist.expireDaily,
      ),
    },
    whatsappReplies: {
      enabled: bool(
        obj(src.whatsappReplies).enabled,
        d.whatsappReplies.enabled,
      ),
      testUserIds: strings(obj(src.whatsappReplies).testUserIds),
      undoMinutes: number(
        obj(src.whatsappReplies).undoMinutes,
        d.whatsappReplies.undoMinutes,
        1,
        120,
      ),
      photoWindowMinutes: number(
        obj(src.whatsappReplies).photoWindowMinutes,
        d.whatsappReplies.photoWindowMinutes,
        1,
        60,
      ),
      failReplyCooldownMinutes: number(
        obj(src.whatsappReplies).failReplyCooldownMinutes,
        d.whatsappReplies.failReplyCooldownMinutes,
        1,
        240,
      ),
    },
    commitment: {
      lockOnSign: bool(commitment.lockOnSign, d.commitment.lockOnSign),
      editorUserIds: strings(commitment.editorUserIds),
      reasonRequired: bool(
        commitment.reasonRequired,
        d.commitment.reasonRequired,
      ),
    },
    hold: { reasons: normalizeHoldReasons(obj(src.hold).reasons) },
    moveBlock: {
      reasons: (() => {
        const list = strings(obj(src.moveBlock).reasons, 120);
        return Array.isArray(obj(src.moveBlock).reasons)
          ? list
          : d.moveBlock.reasons;
      })(),
      by: normalizeWho(obj(src.moveBlock).by, d.moveBlock.by),
    },
    stepData: {
      by: normalizeWho(obj(src.stepData).by, d.stepData.by),
      stepDoers: bool(obj(src.stepData).stepDoers, d.stepData.stepDoers),
    },
    workerButtons: (() => {
      const wb = obj(src.workerButtons);
      const labels = obj(wb.labels);
      return {
        labels: Object.fromEntries(
          WORKER_BUTTON_KEYS.map((k) => [
            k,
            typeof labels[k] === 'string' ? labels[k].trim().slice(0, 40) : '',
          ]),
        ) as Record<WorkerButtonKey, string>,
        hidden: pickList(
          wb.hidden,
          WORKER_BUTTON_KEYS.filter((k) => k !== 'done'),
          d.workerButtons.hidden,
          false,
        ),
        newDate: bool(wb.newDate, d.workerButtons.newDate),
        pinTop: bool(wb.pinTop, d.workerButtons.pinTop),
        listGroupBy: parseWorkGroupBy(wb.listGroupBy),
      };
    })(),
    workHistory: (() => {
      const wh = obj(src.workHistory);
      const cardKeys: Record<string, string[]> = {};
      for (const [formId, keys] of Object.entries(obj(wh.cardKeys))) {
        const list = strings(keys, 120).slice(0, 3);
        if (formId.trim() && list.length) cardKeys[formId.trim()] = list;
      }
      const days = Number(wh.editAlertDays);
      return {
        cardKeys,
        editAlertDays:
          wh.editAlertDays == null || !Number.isFinite(days) || days < 1
            ? null
            : Math.min(365, Math.round(days)),
      };
    })(),
    slipPrint: (() => {
      const sp = obj(src.slipPrint);
      const line = (v: unknown, fallback: string) =>
        typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 120) : fallback;
      return {
        enabled: bool(sp.enabled, d.slipPrint.enabled),
        showBusinessName: bool(sp.showBusinessName, d.slipPrint.showBusinessName),
        headerLine: line(sp.headerLine, d.slipPrint.headerLine),
        footerLine: line(sp.footerLine, d.slipPrint.footerLine),
        showQr: bool(sp.showQr, d.slipPrint.showQr),
        allAnswers: bool(sp.allAnswers, d.slipPrint.allAnswers),
      };
    })(),
    access: Object.fromEntries(
      TASK_ENGINE_ACCESS_AREAS.map((area) => [
        area,
        normalizeWho(obj(src.access)[area], d.access[area]),
      ]),
    ) as Record<TaskEngineAccessArea, TaskEngineHoldWho>,
  };
}

/** Sections merged key-by-key on update, so a partial patch never wipes siblings. */
const NESTED_SECTIONS = [
  'talkMessage',
  'helpSlip',
  'questions',
  'alerts',
  'roles',
  'notRequired',
  'proof',
  'delegation',
  'checklist',
  'commitment',
  'whatsappReplies',
  'hold',
  'moveBlock',
  'stepData',
  'workerButtons',
  'workHistory',
  'slipPrint',
  'access',
] as const;

@Injectable()
export class TaskEngineSettingsService {
  constructor(private readonly dbService: DatabaseService) {}

  private get db() {
    return this.dbService.db;
  }

  private async orgSettings(orgId: string): Promise<Record<string, unknown>> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) throw new BadRequestException('Organization not found');
    return (org.settings as Record<string, unknown>) ?? {};
  }

  async get(orgId: string): Promise<TaskEngineSettings> {
    const settings = await this.orgSettings(orgId);
    return normalizeTaskEngineSettings(settings.taskEngine);
  }

  // -------------------------------------------------------------------------
  // Settings ladder (groups plan G4): org → group (root down to the chain's
  // primary group) → chain. A level only holds the keys it changes; with no
  // override anywhere the org settings come back as they are.
  // -------------------------------------------------------------------------

  /**
   * One org's ladder, loaded once: resolve any chain or set of groups from it.
   * Use one per engine run / scheduler tick.
   */
  async ladder(orgId: string) {
    const org = await this.get(orgId);
    const [groups, chains] = await Promise.all([
      this.db
        .select({
          id: workGroups.id,
          name: workGroups.name,
          parentId: workGroups.parentId,
          settings: workGroups.settings,
        })
        .from(workGroups)
        .where(
          and(
            eq(workGroups.organizationId, orgId),
            isNull(workGroups.deletedAt),
          ),
        ),
      this.db
        .select({
          id: processTemplates.id,
          name: processTemplates.name,
          groupIds: processTemplates.groupIds,
          primaryGroupId: processTemplates.primaryGroupId,
          settings: processTemplates.settings,
        })
        .from(processTemplates)
        .where(
          and(
            eq(processTemplates.organizationId, orgId),
            isNull(processTemplates.deletedAt),
          ),
        ),
    ]);
    const hasOverride = (o: unknown) =>
      !!o && typeof o === 'object' && Object.keys(o).length > 0;
    // Nothing overridden anywhere: every chain and group runs on the org settings.
    const none =
      !groups.some((g) => hasOverride(g.settings)) &&
      !chains.some((c) => hasOverride(c.settings));
    const byId = new Map(groups.map((g) => [g.id, g]));
    const pathTo = (groupId: string | null | undefined) => {
      const out: typeof groups = [];
      let cur = groupId ? byId.get(groupId) : undefined;
      for (let i = 0; cur && i < 20; i += 1) {
        out.unshift(cur);
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
      return out;
    };
    const resolve = (scope: {
      templateId?: string | null;
      groupIds?: string[] | null;
    }): ResolvedSettings => {
      const chain = scope.templateId
        ? chains.find((c) => c.id === scope.templateId)
        : undefined;
      const sources: ResolvedSettings['sources'] = {};
      if (none) return { settings: org, sources };
      const groupIds = chain ? chain.groupIds : (scope.groupIds ?? []);
      const primary =
        (chain?.primaryGroupId && groupIds.includes(chain.primaryGroupId)
          ? chain.primaryGroupId
          : null) ??
        groupIds.find((id) => byId.has(id)) ??
        null;
      const levels: {
        o: TaskEngineSettingsOverride;
        src: { level: 'group' | 'chain'; id: string; name: string };
      }[] = pathTo(primary).map((g) => ({
        o: g.settings ?? {},
        src: { level: 'group', id: g.id, name: g.name },
      }));
      if (chain)
        levels.push({
          o: chain.settings ?? {},
          src: { level: 'chain', id: chain.id, name: chain.name },
        });
      if (!levels.some((l) => hasOverride(l.o)))
        return { settings: org, sources };
      const merged: Record<string, unknown> = { ...org };
      for (const { o, src } of levels)
        for (const key of CASCADE_SETTING_KEYS) {
          const v = (o as Record<string, unknown>)[key];
          if (v === undefined) continue;
          const base = merged[key];
          merged[key] =
            v &&
            typeof v === 'object' &&
            !Array.isArray(v) &&
            base &&
            typeof base === 'object' &&
            !Array.isArray(base)
              ? { ...base, ...v }
              : v;
          sources[key] = src;
          // One source per alert switch: each is on / off / inherited on its own.
          if (key === 'alerts' && v && typeof v === 'object')
            for (const a of Object.keys(v)) sources[`alerts.${a}`] = src;
        }
      return { settings: normalizeTaskEngineSettings(merged), sources };
    };
    return { org, resolve, groups, chains };
  }

  /** The settings one chain (or a set of groups) runs on, and where each override came from. */
  async settingsFor(
    orgId: string,
    scope: { templateId?: string | null; groupIds?: string[] | null },
  ): Promise<ResolvedSettings> {
    return (await this.ladder(orgId)).resolve(scope);
  }

  /**
   * The settings one task runs on: its chain's, its checklist's groups', or the
   * groups put on it (a delegation) — the org's when none of them override.
   */
  async settingsForTask(orgId: string, taskId: string) {
    const [row] = await this.db
      .select({
        metadata: tasks.metadata,
        checklistGroups: checklistTemplates.groupIds,
      })
      .from(tasks)
      .leftJoin(
        checklistTemplates,
        eq(checklistTemplates.id, tasks.checklistId),
      )
      .where(and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId)))
      .limit(1);
    const meta = row?.metadata ?? {};
    const scope =
      typeof meta.templateId === 'string'
        ? { templateId: meta.templateId }
        : {
            groupIds:
              row?.checklistGroups ??
              (Array.isArray(meta.groupIds) ? (meta.groupIds as string[]) : []),
          };
    return (await this.ladder(orgId)).resolve(scope);
  }

  /** A group's or a chain's own overrides (raw), for the settings screen. */
  async overridesOf(
    orgId: string,
    target: { groupId?: string; templateId?: string },
  ): Promise<TaskEngineSettingsOverride> {
    const l = await this.ladder(orgId);
    if (target.groupId)
      return l.groups.find((g) => g.id === target.groupId)?.settings ?? {};
    if (target.templateId)
      return l.chains.find((c) => c.id === target.templateId)?.settings ?? {};
    return {};
  }

  /**
   * Write a group's or a chain's overrides: `patch` sets keys, `clear` goes back
   * to inherited. Only cascade keys are kept; values are checked by the same
   * normaliser as org settings. Returns the before / after (for the history).
   */
  async setOverrides(
    orgId: string,
    target: { groupId?: string; templateId?: string },
    patch: TaskEngineSettingsOverride,
    clear: string[] = [],
  ) {
    checkOverridePatch(patch);
    const before = await this.overridesOf(orgId, target);
    const next: Record<string, unknown> = { ...before };
    const org = await this.get(orgId);
    for (const key of CASCADE_SETTING_KEYS) {
      if (clear.includes(key)) delete next[key];
      if (key === 'alerts') {
        // Alerts keep only the switches set here, so each one inherits on its own.
        const own: Record<string, boolean> = {
          ...((next.alerts as Record<string, boolean>) ?? {}),
        };
        for (const a of CASCADE_ALERT_KEYS)
          if (clear.includes(`alerts.${a}`)) delete own[a];
        const v = (patch.alerts ?? {}) as Record<string, unknown>;
        for (const a of CASCADE_ALERT_KEYS)
          if (typeof v[a] === 'boolean') own[a] = v[a];
        if (Object.keys(own).length) next.alerts = own;
        else delete next.alerts;
        continue;
      }
      const v = (patch as Record<string, unknown>)[key];
      if (v === undefined) continue;
      // Normalise through the org shape so a bad value never reaches the engine.
      const base = org[key];
      const merged =
        v &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        base &&
        typeof base === 'object' &&
        !Array.isArray(base)
          ? { ...(base as object), ...v }
          : v;
      next[key] = normalizeTaskEngineSettings({ ...org, [key]: merged })[key];
    }
    const after = next as TaskEngineSettingsOverride;
    if (target.groupId) {
      const [row] = await this.db
        .update(workGroups)
        .set({ settings: after, updatedAt: new Date() })
        .where(
          and(
            eq(workGroups.id, target.groupId),
            eq(workGroups.organizationId, orgId),
            isNull(workGroups.deletedAt),
          ),
        )
        .returning({ id: workGroups.id });
      if (!row) throw new TeError('group.notFound', {}, 'notFound');
    } else if (target.templateId) {
      const [row] = await this.db
        .update(processTemplates)
        .set({ settings: after, updatedAt: new Date() })
        .where(
          and(
            eq(processTemplates.id, target.templateId),
            eq(processTemplates.organizationId, orgId),
            isNull(processTemplates.deletedAt),
          ),
        )
        .returning({ id: processTemplates.id });
      if (!row) throw new TeError('task.chainNotFound', {}, 'notFound');
    }
    return { before, after };
  }

  /**
   * The settings screen for one group or chain: what it runs on, which keys it
   * overrides itself, and where each overridden key comes from.
   */
  async scopeView(
    orgId: string,
    target: { groupId?: string; templateId?: string },
  ) {
    const l = await this.ladder(orgId);
    const group = target.groupId
      ? l.groups.find((g) => g.id === target.groupId)
      : undefined;
    const chain = target.templateId
      ? l.chains.find((c) => c.id === target.templateId)
      : undefined;
    if (target.groupId && !group)
      throw new TeError('group.notFound', {}, 'notFound');
    if (target.templateId && !chain)
      throw new TeError('task.chainNotFound', {}, 'notFound');
    const resolved = chain
      ? l.resolve({ templateId: chain.id })
      : group
        ? l.resolve({ groupIds: [group.id] })
        : { settings: l.org, sources: {} };
    return {
      target: chain
        ? { kind: 'chain' as const, id: chain.id, name: chain.name }
        : group
          ? { kind: 'group' as const, id: group.id, name: group.name }
          : { kind: 'org' as const, id: null, name: null },
      settings: resolved.settings,
      sources: resolved.sources,
      overrides: chain?.settings ?? group?.settings ?? {},
      cascadeKeys: CASCADE_SETTING_KEYS,
    };
  }

  /** May this person act in `area`? (Settings → Permissions; the owner always may.) */
  async can(
    orgId: string,
    userId: string,
    role: string,
    area: TaskEngineAccessArea,
  ): Promise<boolean> {
    const s = await this.get(orgId);
    return canAccess(s.access, area, {
      userId,
      role,
      pcUserIds: s.roles.pcUserIds,
      teamRoleKeys: await teamRoleKeysOf(this.db, orgId, userId),
      templateId: await memberTemplateIdOf(this.db, orgId, userId),
    });
  }

  async assertCan(
    orgId: string,
    userId: string,
    role: string,
    area: TaskEngineAccessArea,
  ): Promise<void> {
    if (!(await this.can(orgId, userId, role, area)))
      throw new TeError(
        'access.denied',
        { area: (lang) => tr(lang, `access.area.${area}` as MessageKey) },
        'forbidden',
      );
  }

  /** Every area and whether this person may act in it — screens show / hide by this. */
  async accessOf(orgId: string, userId: string, role: string) {
    const s = await this.get(orgId);
    const person = {
      userId,
      role,
      pcUserIds: s.roles.pcUserIds,
      teamRoleKeys: await teamRoleKeysOf(this.db, orgId, userId),
      templateId: await memberTemplateIdOf(this.db, orgId, userId),
    };
    return {
      isOwner: isOwnerRole(role),
      areas: Object.fromEntries(
        TASK_ENGINE_ACCESS_AREAS.map((a) => [
          a,
          canAccess(s.access, a, person),
        ]),
      ) as Record<TaskEngineAccessArea, boolean>,
    };
  }

  /**
   * Shallow-merge a partial update over the current settings, then normalise.
   * `byOwner` false: who may do what (`access`) cannot change — only the owner
   * grants permissions. Sending it back unchanged is fine (screens send the
   * whole settings object).
   */
  async update(
    orgId: string,
    patch: Partial<TaskEngineSettings>,
    opts: { byOwner?: boolean } = { byOwner: true },
  ): Promise<TaskEngineSettings> {
    const settings = await this.orgSettings(orgId);
    const current = normalizeTaskEngineSettings(settings.taskEngine);
    const p = (patch ?? {}) as Record<string, any>;
    if (!opts.byOwner && p.access !== undefined) {
      const next = normalizeTaskEngineSettings({
        ...current,
        access: { ...current.access, ...(p.access ?? {}) },
      }).access;
      if (JSON.stringify(next) !== JSON.stringify(current.access))
        throw new TeError('access.ownerOnly', {}, 'forbidden');
    }
    const merged: Record<string, any> = { ...current, ...p };
    for (const key of NESTED_SECTIONS) {
      merged[key] = { ...current[key], ...(p[key] ?? {}) };
    }
    // score has two nested objects of its own.
    merged.score = {
      ...current.score,
      ...(p.score ?? {}),
      kinds: { ...current.score.kinds, ...(p.score?.kinds ?? {}) },
      thresholds: {
        ...current.score.thresholds,
        ...(p.score?.thresholds ?? {}),
      },
    };
    const next = normalizeTaskEngineSettings(merged);
    await this.db
      .update(organizations)
      .set({
        settings: { ...settings, taskEngine: next },
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));
    return next;
  }
}
