import { TeError } from '../i18n/translate.js';
import type {
  TaskEngineAskChannel,
  TaskEngineQuestionReceiver,
  TaskEngineQuestionSettings,
  TaskThreadStatus,
} from '../../../core/database/schema/task_engine.js';

/**
 * Worker questions (docs/task-engine-questions-plan.md), pure rules. Who gets a
 * question, who may be picked, where it can be asked and when it moves on are
 * all owner settings (`settings.questions`) — nothing here is a constant.
 */

/** The people a receiver can stand for, already looked up by the caller. */
export interface ReceiverPeople {
  /** Whoever gave the task (delegation giver / task creator); null if none. */
  assignerId: string | null;
  /** The PC of the task's chain / group (or the org PC for an inquiry). */
  pcIds: string[];
  ownerIds: string[];
  /** Members who may receive now (active, not on leave). Others are skipped. */
  activeIds: Set<string>;
}

/** One receiver as the user ids it stands for (unreachable people left out). */
export function receiverIds(
  r: TaskEngineQuestionReceiver,
  people: ReceiverPeople,
): string[] {
  const ids =
    r.kind === 'assigner'
      ? people.assignerId
        ? [people.assignerId]
        : []
      : r.kind === 'pc'
        ? people.pcIds
        : r.kind === 'owner'
          ? people.ownerIds
          : (r.userIds ?? []);
  return [...new Set(ids)].filter((id) => people.activeIds.has(id));
}

/** Levels of people, in order; a level with nobody reachable (or only the asker) is dropped. */
export function receiverLevels(
  list: TaskEngineQuestionReceiver[],
  people: ReceiverPeople,
  askerId: string,
): string[][] {
  const seen = new Set<string>();
  const levels: string[][] = [];
  for (const r of list) {
    const level = receiverIds(r, people).filter(
      (id) => id !== askerId && !seen.has(id),
    );
    if (!level.length) continue;
    level.forEach((id) => seen.add(id));
    levels.push(level);
  }
  return levels;
}

export interface QuestionRoute {
  /** Who can answer now. */
  routedTo: string[];
  /** Who comes next, one list per level. */
  fallbackChain: string[][];
}

/**
 * A question on a task. `picked` is the worker's choice (null = route). The pick
 * is refused unless `askModes` has 'pick' and `pickFrom` allows the person;
 * routing is refused unless `askModes` has 'route'. Nobody reachable → owners.
 */
export function routeQuestion(
  q: TaskEngineQuestionSettings,
  people: ReceiverPeople,
  askerId: string,
  picked: string | null,
  pickedRole: { role: string; isPc: boolean } | null,
): QuestionRoute {
  const fallback = receiverLevels(q.fallbackChain, people, askerId);
  if (picked) {
    if (!q.askModes.includes('pick'))
      throw new TeError('questions.pickNotAllowed');
    if (picked === askerId) throw new TeError('questions.pickSelf');
    if (!people.activeIds.has(picked) || !canPick(q, picked, pickedRole))
      throw new TeError('questions.pickNotAllowed');
    return {
      routedTo: [picked],
      fallbackChain: withoutIds(fallback, [picked]),
    };
  }
  if (!q.askModes.includes('route'))
    throw new TeError('questions.routeNotAllowed');
  const levels = receiverLevels(q.routeOrder, people, askerId);
  const owners = people.ownerIds.filter(
    (id) => id !== askerId && people.activeIds.has(id),
  );
  const [first, ...rest] = levels.length
    ? levels
    : owners.length
      ? [owners]
      : [];
  if (!first) throw new TeError('questions.nobodyReachable');
  return {
    routedTo: first,
    // Rest of the route first, then the fallback chain, without repeats.
    fallbackChain: withoutIds([...rest, ...fallback], first),
  };
}

function withoutIds(levels: string[][], drop: string[]): string[][] {
  const seen = new Set(drop);
  const out: string[][] = [];
  for (const level of levels) {
    const l = level.filter((id) => !seen.has(id));
    if (!l.length) continue;
    l.forEach((id) => seen.add(id));
    out.push(l);
  }
  return out;
}

/** Does `pickFrom` allow this person? `role` is the membership role; isPc from the PC list. */
export function canPick(
  q: TaskEngineQuestionSettings,
  userId: string,
  who: { role: string; isPc: boolean } | null,
): boolean {
  const pf = q.pickFrom;
  if (pf.anyone) return true;
  if (pf.userIds.includes(userId)) return true;
  if (!who) return false;
  if (pf.roles.includes('pc') && who.isPc) return true;
  return (pf.roles as string[]).includes(who.role);
}

/** A general inquiry: the levels to send to, and how (owner's `inquiryDelivery`). */
export function routeInquiry(
  q: TaskEngineQuestionSettings,
  people: ReceiverPeople,
  askerId: string,
  chosen: string | null,
): QuestionRoute {
  if (!q.allowGeneralInquiry) throw new TeError('questions.inquiryOff');
  const levels = receiverLevels(q.inquiryTargets, people, askerId);
  if (!levels.length) throw new TeError('questions.nobodyReachable');
  const everyone = levels.flat();
  if (q.inquiryDelivery === 'all')
    return { routedTo: everyone, fallbackChain: [] };
  if (q.inquiryDelivery === 'worker_picks') {
    if (!chosen) throw new TeError('questions.pickNeeded');
    if (!everyone.includes(chosen))
      throw new TeError('questions.pickNotAllowed');
    return { routedTo: [chosen], fallbackChain: [] };
  }
  const [first, ...rest] = levels;
  return { routedTo: first, fallbackChain: rest };
}

/** May the worker ask from this channel? (Owner's `askChannels`; off = nobody can.) */
export function canAskFrom(
  q: TaskEngineQuestionSettings,
  channel: TaskEngineAskChannel,
): boolean {
  return q.enabled && q.askChannels.includes(channel);
}

/** What the thread becomes after a message. Opener writing again re-opens it. */
export function statusAfterMessage(
  status: TaskThreadStatus,
  authorId: string,
  openedById: string | null,
): TaskThreadStatus {
  if (status === 'closed') return 'closed';
  return authorId === openedById ? 'open' : 'answered';
}

export interface ThreadClock {
  status: TaskThreadStatus;
  /** Last message of the opener (or creation): the clock the answerer is on. */
  lastMessageAt: Date;
  answerWithinHours: number;
  escalationLevel: number;
  remindedAt: Date | null;
}

export type ThreadStep = 'none' | 'remind' | 'move_on';

/**
 * Open too long: first a reminder to the same people, then each following
 * `answerWithinHours` moves it one level up the fallback chain (if any).
 */
export function nextThreadStep(
  t: ThreadClock,
  fallbackLevels: number,
  now: Date,
): ThreadStep {
  if (t.status !== 'open') return 'none';
  const due = t.lastMessageAt.getTime() + t.answerWithinHours * 3_600_000;
  if (now.getTime() < due) return 'none';
  if (!t.remindedAt) return 'remind';
  const since = t.remindedAt.getTime() + t.answerWithinHours * 3_600_000;
  if (now.getTime() < since) return 'none';
  return t.escalationLevel < fallbackLevels ? 'move_on' : 'none';
}

/** A thread is auto-closed once its task has been done for `autoCloseAfterDays` (0 = never). */
export function shouldAutoClose(
  q: TaskEngineQuestionSettings,
  taskDoneAt: Date | null,
  now: Date,
): boolean {
  if (!q.autoCloseAfterDays || !taskDoneAt) return false;
  return (
    now.getTime() - taskDoneAt.getTime() >= q.autoCloseAfterDays * 86_400_000
  );
}

/** Photo / voice only if the owner allows it; text is always fine. */
export function attachmentAllowed(
  q: TaskEngineQuestionSettings,
  kind: 'photo' | 'voice' | null,
): boolean {
  if (!kind) return true;
  return kind === 'photo' ? q.allowPhoto : q.allowVoice;
}
