'use client';

import { Group, Stack, Text, Tooltip } from '@mantine/core';
import type { AppT } from '@/i18n/app';
import { InboxMetaChip } from './InboxMetaChip';

/** The lead's open task, else its last closed one (inbox list `latestTask`). */
export interface InboxCardTask {
  id: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  dueAt: string | null;
}

/** The lead's earliest scheduled / snoozed follow-up (inbox list `nextFollowup`). */
export interface InboxCardFollowup {
  id: string;
  status: string;
  dueAt: string;
  subject: string | null;
}

export type InboxCardTone = 'none' | 'closed' | 'pending' | 'overdue';
export interface InboxCardStatus {
  tone: InboxCardTone;
  label: string;
}

const OPEN_TASK = new Set(['todo', 'in_progress', 'blocked']);
/** Same thresholds as the app's inbox cards. */
const REPLY_WAITING_MS = 15 * 60_000;
const REPLY_LATE_MS = 24 * 3_600_000;

const since = (now: number, at: string) => Math.max(0, now - new Date(at).getTime());

function ago(t: AppT, ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return t('mobileInbox.justNow');
  if (min < 60) return t('mobileInbox.minAgo', { n: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t('mobileInbox.hoursAgo', { n: h });
  return t('mobileInbox.daysAgo', { n: Math.floor(h / 24) });
}

function age(t: AppT, ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 60) return t('mobileInbox.ageMin', { n: Math.max(1, min) });
  const h = Math.floor(min / 60);
  if (h < 24) return t('mobileInbox.ageHours', { n: h });
  return t('mobileInbox.ageDays', { n: Math.floor(h / 24) });
}

/** "No task", "Task done · 1 min ago", "Task pending · 2 min", "Task overdue · 3 h". */
export function inboxTaskStatus(t: AppT, task: InboxCardTask | null | undefined, now = Date.now()): InboxCardStatus {
  if (!task) return { tone: 'none', label: t('mobileInbox.taskNone') };
  if (OPEN_TASK.has(task.status)) {
    if (task.dueAt && new Date(task.dueAt).getTime() < now) {
      return { tone: 'overdue', label: t('mobileInbox.taskOverdueFor', { age: age(t, since(now, task.dueAt)) }) };
    }
    return { tone: 'pending', label: t('mobileInbox.taskPendingFor', { age: age(t, since(now, task.createdAt)) }) };
  }
  if (task.status === 'on_hold') return { tone: 'closed', label: t('mobileInbox.taskOnHold') };
  const when = ago(t, since(now, task.completedAt || task.createdAt));
  return {
    tone: 'closed',
    label:
      task.status === 'skipped'
        ? t('mobileInbox.taskSkippedAgo', { ago: when })
        : t('mobileInbox.taskDoneAgo', { ago: when }),
  };
}

/** "Follow-up · today 4:30 pm" / "· tomorrow …" / "· 2 Nov", or "Follow-up late · 2 h". */
export function inboxFollowupStatus(
  t: AppT,
  followup: InboxCardFollowup,
  locale: string,
  now = Date.now(),
): InboxCardStatus {
  const due = new Date(followup.dueAt);
  if (due.getTime() <= now) {
    return { tone: 'overdue', label: t('mobileInbox.followupLate', { age: age(t, now - due.getTime()) }) };
  }
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const day = new Date(due);
  day.setHours(0, 0, 0, 0);
  const days = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  const time = due.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  const label =
    days === 0
      ? t('mobileInbox.followupToday', { time })
      : days === 1
        ? t('mobileInbox.followupTomorrow', { time })
        : t('mobileInbox.followupOn', { date: due.toLocaleDateString(locale, { day: 'numeric', month: 'short' }) });
  return { tone: 'closed', label };
}

/** "Reply pending · 2 h" when the customer spoke last and nobody answered for a while. */
export function inboxReplyWaiting(
  t: AppT,
  last: { senderType: string; isInternal?: boolean; createdAt: string } | null | undefined,
  now = Date.now(),
): InboxCardStatus | null {
  if (!last || last.isInternal || last.senderType !== 'customer') return null;
  const waited = since(now, last.createdAt);
  if (waited < REPLY_WAITING_MS) return null;
  return {
    tone: waited >= REPLY_LATE_MS ? 'overdue' : 'pending',
    label: t('mobileInbox.replyWaiting', { age: age(t, waited) }),
  };
}

const TONE_COLOR: Record<InboxCardTone, string> = {
  none: 'neutral',
  closed: 'neutral',
  pending: 'warning',
  overdue: 'danger',
};

/** Small dot beside the name for high / urgent leads. */
export function InboxPriorityDot({ priority, t }: { priority?: string | null; t: AppT }) {
  const p = (priority || '').toLowerCase();
  if (p !== 'urgent' && p !== 'high') return null;
  return (
    <Tooltip label={t(p === 'urgent' ? 'mobileInbox.priorityUrgent' : 'mobileInbox.priorityHigh')} withArrow>
      <span
        aria-label={t(p === 'urgent' ? 'mobileInbox.priorityUrgent' : 'mobileInbox.priorityHigh')}
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          flexShrink: 0,
          background: p === 'urgent' ? 'var(--mantine-color-danger-6)' : 'var(--mantine-color-warning-6)',
        }}
      />
    </Tooltip>
  );
}

/** One chip on an inbox card; `rank` orders the single chip line (lower = shown first). */
export interface InboxCardChip {
  key: string;
  label: string;
  color?: string;
  tooltip?: string;
  rank: number;
}

/** The work chips (reply waiting, task, follow-up, calls, assignee) as data, ranked by urgency. */
export function inboxCardWorkChips({
  t,
  locale,
  hasLead,
  task,
  followup,
  lastMessage,
  callCounts,
  assigneeName,
  show = () => true,
}: {
  t: AppT;
  locale: string;
  hasLead: boolean;
  task?: InboxCardTask | null;
  followup?: InboxCardFollowup | null;
  lastMessage?: { senderType: string; isInternal?: boolean; createdAt: string } | null;
  callCounts?: { incoming: number; outgoing: number } | null;
  assigneeName?: string | null;
  show?: (part: string) => boolean;
}): InboxCardChip[] {
  const out: InboxCardChip[] = [];
  const tone = (key: string, s: InboxCardStatus, quietRank: number, tooltip?: string) => {
    const loud = s.tone === 'pending' || s.tone === 'overdue';
    out.push({
      key,
      label: loud ? `● ${s.label}` : s.label,
      color: TONE_COLOR[s.tone],
      tooltip,
      // Overdue first, then pending, then the quiet ones in their own order.
      rank: s.tone === 'overdue' ? 0 : s.tone === 'pending' ? 1 : quietRank,
    });
  };
  const reply = show('replyPending') ? inboxReplyWaiting(t, lastMessage) : null;
  if (reply) tone('reply', reply, 1);
  if (hasLead && show('task')) {
    const s = inboxTaskStatus(t, task);
    // "No task" is the least useful thing on the card: last in line.
    tone('task', s, s.tone === 'none' ? 90 : 40);
  }
  if (followup && show('followup')) tone('followup', inboxFollowupStatus(t, followup, locale), 30, followup.subject || undefined);
  const callsIn = show('calls') ? (callCounts?.incoming ?? 0) : 0;
  const callsOut = show('calls') ? (callCounts?.outgoing ?? 0) : 0;
  if (callsIn > 0 || callsOut > 0) {
    out.push({
      key: 'calls',
      label: `📞 ${callsIn}↓ ${callsOut}↑`,
      tooltip: t('mobileInbox.callCountsHint', { incoming: callsIn, outgoing: callsOut }),
      rank: 60,
    });
  }
  const assignee = show('assignee') ? (assigneeName || '').trim() : '';
  if (assignee) out.push({ key: 'assignee', label: `👤 ${assignee}`, rank: 50 });
  return out;
}

/**
 * One line of card chips: the most important `max` in rank order, the rest behind a "+N" chip
 * whose tooltip lists them, so a busy chat still reads at a glance.
 */
export function InboxCardChips({ chips, max = 3 }: { chips: InboxCardChip[]; max?: number }) {
  if (!chips.length) return null;
  const sorted = [...chips].sort((a, b) => a.rank - b.rank);
  const shown = sorted.length > max + 1 ? sorted.slice(0, max) : sorted;
  const rest = sorted.slice(shown.length);
  return (
    <Group gap={4} wrap="nowrap" mt={4} style={{ minWidth: 0, overflow: 'hidden' }}>
      {shown.map((c) => (
        <InboxMetaChip key={c.key} label={c.label} color={c.color} tooltip={c.tooltip} />
      ))}
      {rest.length > 0 && (
        <Tooltip
          withArrow
          multiline
          maw={260}
          position="right"
          label={
            <Stack gap={2}>
              {rest.map((c) => (
                <Text key={c.key} size="xs">
                  {c.tooltip ? `${c.label} — ${c.tooltip}` : c.label}
                </Text>
              ))}
            </Stack>
          }
        >
          <span style={{ display: 'inline-flex', flexShrink: 0, cursor: 'help' }}>
            <InboxMetaChip label={`+${rest.length}`} />
          </span>
        </Tooltip>
      )}
    </Group>
  );
}
