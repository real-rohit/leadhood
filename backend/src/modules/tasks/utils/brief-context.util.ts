import {
  buildInternalContextBlock,
  type InternalItem,
} from '../../ai/services/orchestration-v2/lead-context-blocks.util.js';
import {
  buildOpenCommitmentsBlock,
  shortDate,
  type OpenCommitmentsInput,
} from '../../ai/services/orchestration-v2/open-commitments.util.js';

/**
 * The two extra sections of a task brief prompt (task-agent-brief.service.ts):
 *  - openWork: what is already promised / in progress on the lead, so the brief never tells the
 *    agent to do it again;
 *  - teamContext: team notes, calls and the lead's earlier tasks with their remarks — background
 *    the customer never saw.
 */
export const MAX_EARLIER_TASK_LINES = 5;
export const MAX_EARLIER_TASK_LINE_CHARS = 120;

export interface EarlierTask {
  title: string;
  status: string;
  completedAt?: Date | string | null;
  dueAt?: Date | string | null;
  metadata?: Record<string, unknown> | null;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const one = (s: string) => s.replace(/\s+/g, ' ').trim();

export function earlierTaskLine(t: EarlierTask, timeZone?: string): string {
  const meta = t.metadata || {};
  const done = t.status === 'done';
  const when = done ? shortDate(t.completedAt, timeZone) : t.dueAt ? `due ${shortDate(t.dueAt, timeZone)}` : '';
  const completion = typeof meta.completionRemark === 'string' ? one(meta.completionRemark) : '';
  const remark = typeof meta.remarks === 'string' ? one(meta.remarks) : '';
  const tail = done && completion ? ` — completion remark: "${completion}"` : remark ? ` — remark: "${remark}"` : '';
  return clip(`- ${when ? `${when} ` : ''}"${one(t.title)}" (${done ? 'done' : 'open'})${tail}`, MAX_EARLIER_TASK_LINE_CHARS);
}

export function buildBriefSections(input: {
  internalItems: InternalItem[];
  commitments: OpenCommitmentsInput;
  earlierTasks: EarlierTask[];
  timeZone?: string;
}): { openWork: string; teamContext: string } {
  const openWork = buildOpenCommitmentsBlock(input.commitments, { withHeader: false, timeZone: input.timeZone });
  const internal = buildInternalContextBlock(input.internalItems, { timeZone: input.timeZone })
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .filter(Boolean);
  const earlier = (input.earlierTasks || []).slice(0, MAX_EARLIER_TASK_LINES).map((t) => earlierTaskLine(t, input.timeZone));
  return { openWork, teamContext: [...internal, ...earlier].join('\n') };
}
