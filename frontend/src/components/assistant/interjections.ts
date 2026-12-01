'use client';

/**
 * Live companion interjections (CONTRACT §7): while the member is on the agent
 * screen, a new Agent Watch nudge appears as a short assistant bubble in the
 * thread (local only, never saved) with 2–3 action buttons.
 *
 * The global socket listener (AssistantNudgeListener) offers every payload to
 * the agent screen first through `tryInterject`; when the screen takes it, the
 * listener skips its own toast / browser notification for it.
 */
import type { AppKey, AppT } from '@/i18n/app';
import { watchTier, type NudgePayload, type WatchItem } from '@/services/assistant.service';

/** At most one interjection per minute. */
export const INTERJECT_GAP_MS = 60_000;

export type InterjectionAction = 'draft' | 'call' | 'chat' | 'openTask' | 'taskDone' | 'show' | 'brief' | 'openLead' | 'fewer';

/** Optional extras a newer server may send; the line falls back to the item title. */
type WatchItemExtras = WatchItem & { leadName?: string | null; taskTitle?: string | null };

export const INTERJECTION_ACTION_LABEL: Record<InterjectionAction, AppKey> = {
  draft: 'webAgent.interject.draft',
  call: 'webAgent.interject.call',
  chat: 'webAgent.interject.chat',
  openTask: 'webAgent.interject.openTask',
  taskDone: 'webAgent.interject.done',
  show: 'webAgent.interject.show',
  brief: 'webAgent.interject.brief',
  openLead: 'webAgent.interject.openLead',
  fewer: 'webAgent.nudge.fewerLikeThis',
};

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** The task's own title when the server sends it, else the nudge title. */
export function interjectionTaskTitle(item: WatchItem): string {
  const extra = item as WatchItemExtras;
  return (extra.taskTitle || item.title || '').trim();
}

/** The one short line the agent says, built from i18n templates per kind. */
export function interjectionLine(item: WatchItem, t: AppT): string {
  const extra = item as WatchItemExtras;
  const title = clip(item.title || '', 120);
  const detail = item.detail ? clip(item.detail, 140) : '';
  const name = (extra.leadName || '').trim();
  switch (item.kind) {
    case 'hot_reply':
      return name && detail
        ? t('webAgent.interject.hotReply', { name, detail })
        : t('webAgent.interject.hotReplyPlain', { title });
    case 'task_due':
      return detail
        ? t('webAgent.interject.taskDueLead', { title, lead: detail })
        : t('webAgent.interject.taskDue', { title });
    case 'task_overdue':
      return detail
        ? t('webAgent.interject.taskOverdueLead', { title, lead: detail })
        : t('webAgent.interject.taskOverdue', { title });
    case 'followup_due':
      return detail
        ? t('webAgent.interject.followupDetail', { title, detail })
        : t('webAgent.interject.followup', { title });
    case 'directive':
      return detail
        ? t('webAgent.interject.directive', { title, detail })
        : t('webAgent.interject.directivePlain', { title });
    case 'handoff':
      return name && detail
        ? t('webAgent.interject.handoff', { name, detail })
        : t('webAgent.interject.handoffPlain', { title });
    case 'customer_wrote':
      return name && detail
        ? t('webAgent.interject.customerWrote', { name, detail })
        : t('webAgent.interject.hotReplyPlain', { title });
    case 'promise_due':
      return detail ? t('webAgent.interject.promiseDue', { title, detail }) : t('webAgent.interject.promiseDuePlain', { title });
    case 'quote_waiting':
      return t('webAgent.interject.quoteWaiting', { title });
    case 'going_cold':
      return t('webAgent.interject.goingCold', { title });
    case 'buying_signal':
      return t('webAgent.interject.buyingSignal', { title });
    case 'visit_tomorrow':
      return detail ? t('webAgent.interject.visitTomorrow', { title, detail }) : title;
    case 'call_summary_ready':
      return t('webAgent.interject.callSummaryReady', { title });
    default:
      // A kind this build does not know: the server's own title, and its kindLabel when it has one.
      return item.kindLabel ? `${item.kindLabel}: ${title}` : title;
  }
}

/** Alerts persist until acted / dismissed; suggestions are silent and auto-dismiss (rule 7). */
export function interjectionTier(item: WatchItem): 'alert' | 'suggestion' {
  return watchTier(item.kind);
}

/** The 2–3 buttons under the line (only those the item has the ids for). */
export function interjectionActions(item: WatchItem): InterjectionAction[] {
  const out: InterjectionAction[] = [];
  switch (item.kind) {
    case 'hot_reply':
      if (item.leadId) out.push('draft', 'call');
      if (item.conversationId) out.push('chat');
      break;
    case 'task_due':
    case 'task_overdue':
      if (item.taskId) out.push('openTask', 'taskDone');
      if (item.leadId && out.length < 3) out.push('call');
      break;
    case 'followup_due':
      if (item.leadId) out.push('call');
      if (item.conversationId) out.push('chat');
      out.push('brief');
      break;
    case 'directive':
      out.push('show');
      break;
    case 'handoff':
    case 'customer_wrote':
      if (item.conversationId) out.push('chat');
      if (item.leadId) out.push('draft');
      if (item.taskId) out.push('openTask');
      break;
    case 'promise_due':
      if (item.conversationId) out.push('chat');
      if (item.taskId) out.push('taskDone');
      if (item.leadId && out.length < 3) out.push('call');
      break;
    case 'quote_waiting':
    case 'going_cold':
    case 'buying_signal':
      if (item.conversationId) out.push('chat');
      if (item.leadId) out.push('call');
      out.push('fewer');
      break;
    case 'visit_tomorrow':
      if (item.leadId) out.push('openLead');
      if (item.conversationId) out.push('chat');
      out.push('fewer');
      break;
    case 'call_summary_ready':
      if (item.leadId) out.push('openLead');
      break;
    default:
      if (item.conversationId) out.push('chat');
      else if (item.leadId) out.push('openLead');
      else if (item.taskId) out.push('openTask');
  }
  return out.slice(0, 3);
}

/**
 * Which item (if any) to interject for. New = not seen in this visit; items
 * already on screen (first load, earlier payloads) never interject; one per
 * minute at most. Every payload item counts as seen afterwards.
 */
export class InterjectionGate {
  private seen = new Set<string>();
  private lastAt = 0;

  /** Items already shown (the Focus strip at first load). */
  seed(items: WatchItem[] | undefined) {
    for (const i of items ?? []) this.seen.add(i.key);
  }

  pick(payload: NudgePayload, now = Date.now()): WatchItem | null {
    const top = payload?.top ?? payload?.items?.[0];
    const fresh = top && top.key && !this.seen.has(top.key) ? top : null;
    this.seed(payload?.items);
    if (top?.key) this.seen.add(top.key);
    if (!fresh) return null;
    if (now - this.lastAt < INTERJECT_GAP_MS) return null;
    this.lastAt = now;
    return fresh;
  }
}

type Interjector = (payload: NudgePayload) => WatchItem | null;
let interjector: Interjector | null = null;

/** The agent screen registers while mounted; returns the unregister function. */
export function setInterjector(fn: Interjector): () => void {
  interjector = fn;
  return () => {
    if (interjector === fn) interjector = null;
  };
}

/** Offered by the global listener first: the item the screen showed, or null. */
export function tryInterject(payload: NudgePayload): WatchItem | null {
  if (!interjector) return null;
  if (typeof document !== 'undefined' && document.hidden) return null;
  try {
    return interjector(payload);
  } catch {
    return null;
  }
}
