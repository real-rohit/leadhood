/**
 * Morning Edition (spec §3.10, CONTRACT §9) — pure parts: section order, the Top 3 pick (shared
 * with GET /assistant/today-line), the owner's per-instruction progress line, the "Don't lose
 * these" pick and the loop's time windows. No DB, no LLM (assistant-edition.util.spec.ts).
 */
import { tr } from '../task-engine/i18n/translate.js';
import type { AssistantBlock, AssistantLanguage, TodayLine, WatchSettings } from './assistant.types.js';

/**
 * Section order of the edition message. Top 3 → Handed to you → (owner/manager) instruction
 * progress → (member) boss instructions → Autopilot pending → plan → Waiting on you → Don't lose
 * these → pulse → target → team → week → recap → coach line → chips. Empty sections are skipped.
 */
export const EDITION_SECTIONS = [
  'masthead',
  'top',
  'firstRun',
  'handoff',
  'instructions',
  'directives',
  'autopilot',
  'plan',
  'waiting',
  'dontLose',
  'webJobs',
  'pulse',
  'target',
  'team',
  'week',
  'taskLoad',
  'recap',
  'coach',
  'chips',
] as const;
export type EditionSection = (typeof EDITION_SECTIONS)[number];

type SectionValue = AssistantBlock | AssistantBlock[] | null | undefined;

/** Flattens the sections into the edition's block list in the fixed order. */
export function orderEdition(sections: Partial<Record<EditionSection, SectionValue>>): AssistantBlock[] {
  const out: AssistantBlock[] = [];
  for (const key of EDITION_SECTIONS) {
    const v = sections[key];
    if (!v) continue;
    for (const b of Array.isArray(v) ? v : [v]) if (b) out.push(b);
  }
  return out;
}

/**
 * The same, in a member's own order (Morning Brief setup): masthead, the owner's pinned note, then
 * the brief's section ids (`top3` = the Top 3, `custom:<id>` = an owner section). The first-run
 * digest keeps its place right after the Top 3 (or leads the brief when the Top 3 is not there).
 * With the default order this is exactly `orderEdition`.
 */
export function orderEditionBy(sections: Record<string, SectionValue>, order: readonly string[]): AssistantBlock[] {
  const body = order.map((id) => (id === 'top3' ? 'top' : id));
  const keys: string[] = ['masthead', 'note'];
  if (!body.includes('top')) keys.push('firstRun');
  for (const k of body) {
    keys.push(k);
    if (k === 'top') keys.push('firstRun');
  }
  const out: AssistantBlock[] = [];
  for (const key of keys) {
    const v = sections[key];
    if (!v) continue;
    for (const b of Array.isArray(v) ? v : [v]) if (b) out.push(b);
  }
  return out;
}

/** A built edition as a few plain lines (the model's context; no ids it could misuse). */
export function editionSummary(blocks: readonly AssistantBlock[], max = 1500): string | null {
  const lines: string[] = [];
  for (const b of blocks) {
    if (b.type === 'directive') lines.push(`Boss instruction from ${b.directive.fromName}: ${b.directive.text}`);
    if (b.type === 'plan') {
      lines.push(
        `${b.title}: ${b.items
          .slice(0, 10)
          .map((i) => `${i.time || (i.overdue ? 'overdue' : 'any time')} ${i.title}${i.leadName ? ` (lead ${JSON.stringify(i.leadName.slice(0, 60))})` : ''}`)
          .join('; ')}`,
      );
    }
    if (b.type === 'leads') {
      lines.push(
        `${b.title}: ${b.leads
          .slice(0, 10)
          .map((l) => `${JSON.stringify((l.displayName || l.name || '').slice(0, 60))}${l.reason ? ` (${String(l.reason).slice(0, 80)})` : ''}`)
          .join(', ')}`,
      );
    }
    if (b.type === 'recap') lines.push(`${b.title}: ${b.lines.join('; ')}`);
    if (b.type === 'team') lines.push(`${b.title}: ${b.rows.slice(0, 8).map((r) => `${r.name} ${r.calls} calls, ${r.tasksDone} done, ${r.overdue} overdue`).join('; ')}`);
  }
  return lines.length ? lines.join('\n').slice(0, max) : null;
}

export type TopPick = { leadId: string; reason: string };

/**
 * The edition's Top 3. The Tasks strip (`GET /assistant/today-line`) and the edition use the
 * same scorer: when the today line is available its items win, in its order; otherwise the
 * fallback list (boss leads → waiting → overdue, already in the edition's own order) is used.
 * One row per lead, at most `max`.
 */
export function editionTopThree(input: { todayLine?: TodayLine | null; fallback: TopPick[] }, max = 3): TopPick[] {
  const seen = new Set<string>();
  const out: TopPick[] = [];
  const add = (p: TopPick) => {
    if (out.length >= max || !p.leadId || seen.has(p.leadId)) return;
    seen.add(p.leadId);
    out.push(p);
  };
  const shared = input.todayLine?.items || [];
  if (shared.length) for (const it of shared) add({ leadId: it.leadId, reason: it.reason });
  else for (const p of input.fallback) add(p);
  return out;
}

export type InstructionRowLike = {
  text: string;
  leadIds?: string[] | null;
  report?: { perMember?: Array<{ userId: string; name: string; touched: number; total?: number }> } | null;
};

/**
 * Owner / manager edition line per open instruction: "Call UAE leads: 5/8 touched · Rahul 3, Priya 2".
 * Counts come from the row's last `report` (written by the directive tick / report pass);
 * `touchedFallback` is the org-wide count when no report exists yet.
 */
export function instructionLine(row: InstructionRowLike, lang: AssistantLanguage, touchedFallback = 0): string {
  const total = (row.leadIds || []).length;
  const per = [...(row.report?.perMember || [])].filter((m) => m.touched > 0).sort((a, b) => b.touched - a.touched);
  const touched = Math.min(total || Number.MAX_SAFE_INTEGER, per.length ? per.reduce((a, m) => a + m.touched, 0) : touchedFallback);
  const text = clip(row.text, 60);
  const head = total
    ? tr(lang, 'assistant.edition.instructionLine', { text, touched, total })
    : text;
  if (!per.length) return head;
  const members = per
    .slice(0, 3)
    .map((m) => tr(lang, 'assistant.edition.instructionMember', { name: firstName(m.name), n: m.touched }))
    .join(', ');
  return `${head} · ${members}`;
}

export type DontLoseRow = {
  leadId: string;
  kind: 'quote' | 'cold' | 'promise';
  /** Days since the quote / since the chat went quiet. */
  days?: number;
  /** Promise text (promise rows). */
  text?: string | null;
  /** Sort key: older first. */
  at: number;
};

/**
 * "Don't lose these": quotes waiting, promises open, keen leads gone quiet — leads already shown
 * higher up (Top 3, handed over, waiting) are left out. Quotes first, then promises, then cold;
 * oldest first inside a kind. One row per lead, at most `max`.
 */
export function pickDontLose(rows: DontLoseRow[], exclude: Set<string>, lang: AssistantLanguage, max = 5): TopPick[] {
  const rank = { quote: 0, promise: 1, cold: 2 } as const;
  const seen = new Set(exclude);
  const out: TopPick[] = [];
  for (const r of [...rows].sort((a, b) => rank[a.kind] - rank[b.kind] || a.at - b.at)) {
    if (out.length >= max || !r.leadId || seen.has(r.leadId)) continue;
    seen.add(r.leadId);
    const reason =
      r.kind === 'quote'
        ? tr(lang, 'assistant.edition.reason.quote', { days: Math.max(1, Math.round(r.days ?? 1)) })
        : r.kind === 'promise'
          ? tr(lang, 'assistant.edition.reason.promise', { text: clip(r.text || '', 60) })
          : tr(lang, 'assistant.edition.reason.cold', { days: Math.max(1, Math.round(r.days ?? 1)) });
    out.push({ leadId: r.leadId, reason });
  }
  return out;
}

/** Nightly prep switch + hour; default on at startHour − 2 org time (owner decision). */
export function nightlyPrepOf(settings: Pick<WatchSettings, 'startHour' | 'nightlyPrep'>): { enabled: boolean; hour: number } {
  const raw = settings.nightlyPrep;
  const fallback = Math.max(0, (settings.startHour ?? 9) - 2);
  const hour = raw && Number.isInteger(raw.hour) && raw.hour >= 0 && raw.hour <= 23 ? raw.hour : fallback;
  return { enabled: raw ? raw.enabled !== false : true, hour };
}

/**
 * What the edition loop (every 10 min) should do at this org-local hour:
 * - `prep`: the nightly prep batch hour;
 * - `morning`: build + push the edition (startHour … startHour + 3);
 * - `wrap`: the evening wrap-up push (3 h before endHour);
 * - `digest`: the instruction report pass, from endHour − 1 (endHour 24 → 23:59, so 22);
 * - `coaching`: the weekly coaching digest (Monday morning window).
 */
export function editionWindows(
  settings: Pick<WatchSettings, 'startHour' | 'endHour' | 'nightlyPrep'>,
  hour: number,
  weekday: number,
): { prep: boolean; morning: boolean; wrap: boolean; digest: boolean; coaching: boolean } {
  const start = settings.startHour;
  const end = Math.min(24, settings.endHour);
  const prep = nightlyPrepOf(settings);
  const morning = hour >= start && hour < start + 3;
  const wrapHour = Math.max(start + 1, end - 3);
  return {
    prep: prep.enabled && hour === prep.hour && hour < start,
    morning,
    wrap: hour >= wrapHour && hour < end,
    digest: hour >= Math.min(23, end) - 1,
    coaching: weekday === 1 && morning,
  };
}

/** ISO week key "2026-W45" of an org day "YYYY-MM-DD" (coaching runs once per week). */
export function isoWeekKey(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

const clip = (s: string, n: number) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const firstName = (name: string) => String(name || '').trim().split(/\s+/)[0] || '';
