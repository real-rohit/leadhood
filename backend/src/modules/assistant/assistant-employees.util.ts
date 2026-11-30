/**
 * AI Employees (docs/ai-agent/brief-and-ai-employees-spec.md, Part B): pure rules — setup
 * clean-up, hire templates and duties. What an employee may call is its v2 tool pack and grants
 * (ai-employees/engine/tool-packs.ts, ai-employees/grants). No database, no model.
 */
import { BadRequestException } from '@nestjs/common';
import type {
  AiEmployeeAvatar,
  AiEmployeeDuty,
  AiEmployeeDutyKind,
  AiEmployeeWatches,
} from '../../core/database/schema/ai_employees.js';
import { isToolPackKey, TOOL_PACK_KEYS, type ToolPackKey } from '../ai-employees/engine/tool-packs.js';
import { withCharacter } from '../agent-identity/employee-character.util.js';
import { SKILL_ROLE_KEYS, SKILL_ROLE_TEMPLATES } from '../ai-employees/engine/skill-roles.js';

/** Every AI employee model call is logged under this op (prefix `staff_assistant` = org agent budget). */
export const EMPLOYEE_OP = 'staff_assistant_employee';
export const DEFAULT_EMPLOYEE_DAILY_USD = 0.2;
export const MAX_EMPLOYEE_DAILY_USD = 5;
export const MAX_EMPLOYEES_PER_ORG = 12;
export const MAX_DUTIES = 8;

export const DUTY_KINDS: readonly AiEmployeeDutyKind[] = ['check_in', 'audit', 'report', 'task'];
/** Index = `zonedParts().weekday` (0 = Sunday). */
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export const DEFAULT_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Icon names both clients draw; colours are design-token roles, never literals. */
export const EMPLOYEE_ICONS = ['robot', 'headset', 'clipboard', 'shield', 'chart', 'bell', 'search', 'star'] as const;
export const EMPLOYEE_COLORS = ['primary', 'accent', 'success', 'warning', 'info', 'danger', 'neutral'] as const;

export const EMPLOYEE_TEMPLATE_KEYS = ['sales_supervisor', 'followup_desk', 'quality_auditor', 'blank', ...SKILL_ROLE_KEYS] as const;
export type EmployeeTemplateKey = (typeof EMPLOYEE_TEMPLATE_KEYS)[number];

export type EmployeeSetup = {
  name: string;
  title: string;
  avatar: AiEmployeeAvatar;
  job: string;
  reportsTo: string[];
  watches: AiEmployeeWatches;
  duties: AiEmployeeDuty[];
  dailyBudgetUsd: number;
  status: 'active' | 'paused';
  /** v2: tool pack picked for it (stored as tools.pack); null = by template. */
  toolPack?: ToolPackKey | null;
};

export type EmployeeTemplate = Pick<EmployeeSetup, 'name' | 'title' | 'avatar' | 'job' | 'duties'>;

const duty = (id: string, kind: AiEmployeeDutyKind, at: string, text: string | null = null): AiEmployeeDuty => ({
  id,
  kind,
  at,
  days: [...DEFAULT_DAYS],
  on: true,
  text,
});

/** Hire templates (English; the owner edits name / job after hiring). */
export const EMPLOYEE_TEMPLATES: Record<EmployeeTemplateKey, EmployeeTemplate> = {
  sales_supervisor: {
    name: 'Riya',
    title: 'Sales Supervisor',
    avatar: { icon: 'headset', color: 'primary' },
    job: 'You supervise the sales team. Each morning check in with every member: what is overdue, which customers are waiting, what was promised. Ask what is blocking them. In the evening tell the boss what you asked, what they answered and what needs a decision.',
    duties: [duty('checkin', 'check_in', '10:30'), duty('audit', 'audit', '17:30'), duty('report', 'report', '18:30')],
  },
  followup_desk: {
    name: 'Kabir',
    title: 'Follow-up Desk',
    avatar: { icon: 'bell', color: 'info' },
    job: 'You keep follow-ups from slipping. Find interested leads with no next follow-up, follow-ups that were missed and customers waiting for an answer, and line up the next step for the member who owns the lead.',
    duties: [
      duty('sweep', 'task', '18:00', 'For every watched member: find their leads whose follow-up date has passed or that have no follow-up, and set a follow-up for tomorrow morning with a short subject.'),
      duty('report', 'report', '18:45'),
    ],
  },
  quality_auditor: {
    name: 'Meera',
    title: 'Quality Auditor',
    avatar: { icon: 'shield', color: 'warning' },
    job: 'You audit the team\'s day from the data: calls made and missed, replies that came late, follow-ups skipped, promises not kept and stage moves. Report facts with the lead named, never guesses.',
    duties: [duty('audit', 'audit', '18:00'), duty('report', 'report', '18:30')],
  },
  ...SKILL_ROLE_TEMPLATES,
  blank: {
    name: 'New AI employee',
    title: '',
    avatar: { icon: 'robot', color: 'neutral' },
    job: '',
    duties: [],
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const cleanText = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const uuids = (v: unknown, max: number) => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && UUID.test(x)))].slice(0, max);

export function normalizeDuties(raw: unknown): AiEmployeeDuty[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AiEmployeeDuty[] = [];
  for (const [i, item] of raw.entries()) {
    const d = rec(item);
    const kind = (typeof d.kind === 'string' ? d.kind : '') as AiEmployeeDutyKind;
    if (!DUTY_KINDS.includes(kind)) throw new BadRequestException(`Duty kind must be one of ${DUTY_KINDS.join(', ')}`);
    const at = cleanText(d.at, 5);
    if (!HHMM.test(at)) throw new BadRequestException('Duty time must be HH:MM (24-hour)');
    const days = (Array.isArray(d.days) ? d.days : DEFAULT_DAYS)
      .map((x) => String(x).toLowerCase().slice(0, 3))
      .filter((x): x is (typeof WEEKDAYS)[number] => (WEEKDAYS as readonly string[]).includes(x));
    const text = cleanText(d.text, 600) || null;
    if (kind === 'task' && !text) throw new BadRequestException('A task duty needs the job text');
    let id = cleanText(d.id, 40).replace(/[^A-Za-z0-9_-]/g, '') || `${kind}-${i + 1}`;
    while (seen.has(id)) id = `${id}-${i + 1}`;
    seen.add(id);
    out.push({ id, kind, at, days: [...new Set(days)], on: d.on !== false, text: kind === 'task' ? text : null });
  }
  if (out.length > MAX_DUTIES) throw new BadRequestException(`At most ${MAX_DUTIES} duties per AI employee`);
  return out;
}

/**
 * Cleans a create / update payload. Only the keys present in `raw` come back (a partial update
 * never wipes saved fields); `customerContact` is not accepted at all, nor the old suggest / act
 * switches inside `tools` (the grants decide what it may do).
 */
export function normalizeEmployeeInput(raw: unknown): Partial<EmployeeSetup> {
  const r = rec(raw);
  const out: Partial<EmployeeSetup> = {};
  if (r.name !== undefined) {
    const name = cleanText(r.name, 60);
    if (!name) throw new BadRequestException('Name is required');
    out.name = name;
  }
  if (r.title !== undefined) out.title = cleanText(r.title, 80);
  if (r.job !== undefined) out.job = cleanText(r.job, 4000);
  if (r.avatar !== undefined || r.face !== undefined || r.personality !== undefined) {
    const a = rec(r.avatar);
    // Icon / colour only when the avatar itself is sent; the face and personality (also accepted
    // at the top level, as MCP sends them) merge into what is stored (employee-character.util.ts).
    const base = r.avatar !== undefined
      ? {
          icon: (EMPLOYEE_ICONS as readonly string[]).includes(String(a.icon)) ? String(a.icon) : 'robot',
          color: (EMPLOYEE_COLORS as readonly string[]).includes(String(a.color)) ? String(a.color) : 'primary',
        }
      : {};
    const withFace = withCharacter(withCharacter(base, a.face, a.personality), r.face, r.personality);
    delete withFace.icon;
    delete withFace.color;
    out.avatar = { ...base, ...withFace } as AiEmployeeAvatar;
  }
  if (r.reportsTo !== undefined) out.reportsTo = uuids(r.reportsTo, 10);
  if (r.watches !== undefined) {
    const w = rec(r.watches);
    out.watches = { userIds: uuids(w.userIds, 100), teamIds: uuids(w.teamIds, 30), ...(typeof w.aiBotChats === 'boolean' ? { aiBotChats: w.aiBotChats } : {}) };
  }
  if (r.duties !== undefined) out.duties = normalizeDuties(r.duties);
  // The pack is shown as tools.pack (views, list_ai_employees) and written as toolPack. A tools
  // object sent back with pack in it used to lose the pack here and save null; both now count.
  const fromTools = rec(r.tools).pack;
  const packArg = r.toolPack !== undefined ? parseToolPack(r.toolPack, 'toolPack') : undefined;
  const packInTools = fromTools !== undefined ? parseToolPack(fromTools, 'tools.pack') : undefined;
  if (packArg !== undefined && packInTools !== undefined && packArg !== packInTools)
    throw new BadRequestException(`toolPack (${packArg ?? 'by template'}) and tools.pack (${packInTools ?? 'by template'}) differ; send one of them`);
  if (packArg !== undefined || packInTools !== undefined) out.toolPack = packArg !== undefined ? packArg : packInTools;
  if (r.dailyBudgetUsd !== undefined) {
    const n = Number(r.dailyBudgetUsd);
    if (!Number.isFinite(n) || n < 0) throw new BadRequestException('Daily budget must be a number, 0 or more.');
    out.dailyBudgetUsd = Math.min(MAX_EMPLOYEE_DAILY_USD, Math.round(n * 100) / 100);
  }
  if (r.status !== undefined) {
    if (r.status !== 'active' && r.status !== 'paused') throw new BadRequestException('Status must be active or paused');
    out.status = r.status;
  }
  return out;
}

/** The members an employee looks after: listed members + members of listed teams, minus blocked / gone. */
export function resolveWatched(
  watches: AiEmployeeWatches | null | undefined,
  members: Array<{ userId: string; blocked?: boolean }>,
  teams: Array<{ id: string; memberUserIds: string[] }>,
): string[] {
  const live = new Map(members.map((m) => [m.userId, m]));
  const ids = new Set<string>(watches?.userIds ?? []);
  for (const t of teams) if ((watches?.teamIds ?? []).includes(t.id)) for (const id of t.memberUserIds) ids.add(id);
  return [...ids].filter((id) => live.has(id) && !live.get(id)!.blocked);
}

/** A tool pack value: a known key, or null / '' = by template. Anything else is an error naming the valid packs. */
export function parseToolPack(v: unknown, field = 'toolPack'): ToolPackKey | null {
  if (v === null || v === '') return null;
  const key = typeof v === 'string' ? v.trim() : v;
  if (key === '') return null;
  if (isToolPackKey(key)) return key;
  throw new BadRequestException(
    `Unknown ${field}: ${typeof v === 'string' ? `"${v}"` : JSON.stringify(v)}. Valid packs: ${TOOL_PACK_KEYS.join(', ')} (or "" / null = by template)`,
  );
}
