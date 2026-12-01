/**
 * The Morning Brief "Task load today" section (audit R8). Pure: built from TaskLoadService.getTodayLoad.
 *
 * Every number on the card — the header ring (done / pending) and each line — comes from one task set
 * (automatic sales tasks: escalation and human-owned follow-ups) and one window (today in the org time
 * zone, from local midnight or from when the cap was switched on later today). The window start is
 * written on the first line so the reader knows what "today" means.
 */
import { tr } from '../task-engine/i18n/translate.js';
import { zonedParts } from '../../shared/utils/org-timezone.util.js';
import type { AssistantBlock, AssistantLanguage } from './assistant.types.js';

export interface TaskLoadBriefInput {
  windowStart: Date;
  timeZone: string;
  settings: {
    dailyCap: number | null;
    members: Record<string, { dailyCap?: number | null }>;
  };
  members: Array<{
    name: string;
    cap: number | null;
    assignedToday: number;
    capFull: boolean;
  }>;
  totals: {
    overflow: number;
    fallback: number;
    unassignedOpen: number;
    given: number;
    done: number;
    open: number;
  };
}

const hhmm = (at: Date, tz: string) => {
  const p = zonedParts(at, tz);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
};

/** null = nothing to say (no cap, no overflow, no fallback, nothing unassigned). */
export function taskLoadBriefBlock(
  load: TaskLoadBriefInput,
  lang: AssistantLanguage,
  max: number,
): Extract<AssistantBlock, { type: 'recap' }> | null {
  const capOn =
    !!(load.settings.dailyCap && load.settings.dailyCap > 0) ||
    Object.values(load.settings.members).some(
      (m) => !!m.dailyCap && m.dailyCap > 0,
    );
  const t = load.totals;
  if (!capOn && !t.overflow && !t.fallback && !t.unassignedOpen) return null;
  const lines: string[] = [
    tr(lang, 'assistant.edition.taskLoad.summary', {
      since: hhmm(load.windowStart, load.timeZone),
      n: t.given,
      done: t.done,
      open: t.open,
    }),
  ];
  if (t.overflow)
    lines.push(
      tr(lang, 'assistant.edition.taskLoad.overflow', { n: t.overflow }),
    );
  for (const m of load.members.filter((x) => x.capFull && x.cap)) {
    lines.push(
      tr(
        lang,
        m.assignedToday > m.cap!
          ? 'assistant.edition.taskLoad.overCap'
          : 'assistant.edition.taskLoad.atCap',
        {
          name: m.name,
          n: m.assignedToday,
          cap: m.cap!,
        },
      ),
    );
  }
  if (t.fallback)
    lines.push(
      tr(lang, 'assistant.edition.taskLoad.fallback', { n: t.fallback }),
    );
  if (t.unassignedOpen)
    lines.push(
      tr(lang, 'assistant.edition.taskLoad.unassigned', {
        n: t.unassignedOpen,
      }),
    );
  return {
    type: 'recap',
    title: tr(lang, 'assistant.edition.taskLoadTitle'),
    done: t.done,
    pending: t.open,
    lines: lines.slice(0, max),
  };
}
