'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Avatar, Badge, Box, Button, Group, Stack, Text } from '@mantine/core';
import {
  IconBolt,
  IconCalendarEvent,
  IconCalendarRepeat,
  IconChecklist,
  IconMapPin,
  IconMessageCircle,
  IconQuote,
  IconTrophy,
  IconUsers,
  type Icon,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { AssistantBlock, PlanItem } from '@/services/assistant.service';
import { agentLinks } from './links';
import type { AgentActions } from './AssistantBlocks';

/* ---------- Days ---------- */

/** Local YYYY-MM-DD (the org date matches it for one-timezone teams). */
export function localDayKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Noon of a YYYY-MM-DD day, so formatting never slips across midnight. */
export function dayToDate(day: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
}

/** "Today", "Yesterday", else "Friday, 30 October". */
export function useDayLabel() {
  const { t, locale } = useT();
  return (day: string) => {
    const today = localDayKey();
    if (day === today) return t('webAgent.day.today');
    const y = new Date();
    y.setDate(y.getDate() - 1);
    if (day === localDayKey(y)) return t('webAgent.day.yesterday');
    const d = dayToDate(day);
    if (!d) return day;
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      ...(sameYear ? {} : { year: 'numeric' }),
    });
  };
}

/* ---------- Masthead ---------- */

export function EditionMasthead({
  block,
}: {
  block: Extract<AssistantBlock, { type: 'edition' }>;
}) {
  const { t, locale } = useT();
  const d = dayToDate(block.day);
  const dateline = d
    ? d.toLocaleDateString(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : block.day;
  return (
    <header className="vq-masthead">
      <div className="vq-masthead__kicker">
        <span className="vq-masthead__rule" aria-hidden />
        <span>{t('webAgent.edition.kicker')}</span>
        <span className="vq-masthead__rule" aria-hidden />
      </div>
      <h2 className="vq-masthead__title">{block.title || dateline}</h2>
      <div className="vq-masthead__dateline">
        <span>{dateline}</span>
      </div>
      <div className="vq-masthead__double" aria-hidden />
      {block.subtitle ? <p className="vq-masthead__subtitle">{block.subtitle}</p> : null}
    </header>
  );
}

/* ---------- Plan timeline ---------- */

const KIND_ICON: Record<PlanItem['kind'], Icon> = {
  task: IconChecklist,
  followup: IconCalendarRepeat,
  visit: IconMapPin,
  directive: IconQuote,
  reply: IconMessageCircle,
};

const KIND_LABEL = {
  task: 'webAgent.plan.kind.task',
  followup: 'webAgent.plan.kind.followup',
  visit: 'webAgent.plan.kind.visit',
  directive: 'webAgent.plan.kind.directive',
  reply: 'webAgent.plan.kind.reply',
} as const;

/** HH:mm now, refreshed every minute so the "now" line moves. */
function useNowHHMM() {
  const make = () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const [now, setNow] = useState(make);
  useEffect(() => {
    const id = window.setInterval(() => setNow(make()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function formatHHMM(hhmm: string, locale: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m) return hhmm;
  const d = new Date();
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

export function PlanTimeline({
  block,
  actions,
  isToday,
}: {
  block: Extract<AssistantBlock, { type: 'plan' }>;
  actions: AgentActions;
  /** Only today's plan gets the moving "now" line. */
  isToday: boolean;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const now = useNowHHMM();

  const { timed, anytime } = useMemo(() => {
    const withTime = block.items.filter((i) => i.time);
    const without = block.items.filter((i) => !i.time);
    return { timed: withTime, anytime: without };
  }, [block.items]);

  // The "now" line sits before the first item still ahead of us.
  const nowIndex = isToday
    ? (() => {
        const idx = timed.findIndex((i) => (i.time ?? '') > now);
        return idx < 0 ? timed.length : idx;
      })()
    : -1;

  const open = (item: PlanItem) => {
    if (item.kind === 'reply' && item.conversationId) {
      router.push(agentLinks.chat(item.conversationId));
      return;
    }
    if (item.kind === 'task' && item.taskId) {
      router.push(agentLinks.task(item.taskId));
      return;
    }
    if (item.leadId) {
      actions.send(t('webAgent.ask.showLead', { name: item.leadName || item.title }), {
        leadId: item.leadId,
      });
      return;
    }
    if (item.taskId) {
      router.push(agentLinks.task(item.taskId));
      return;
    }
    if (item.conversationId) {
      router.push(agentLinks.chat(item.conversationId));
      return;
    }
    actions.send(t('webAgent.ask.focusItem', { title: item.title }));
  };

  let row = 0;
  const renderItem = (item: PlanItem, key: string) => {
    const KindIcon = KIND_ICON[item.kind] ?? IconCalendarEvent;
    const i = row++;
    return (
      <li
        key={key}
        className={item.overdue ? 'vq-plan__item is-overdue vq-rise' : 'vq-plan__item vq-rise'}
        style={{ ['--vq-i' as string]: i + 1 }}
      >
        <span className="vq-plan__time">
          {item.time ? formatHHMM(item.time, locale) : '·'}
        </span>
        <span className="vq-plan__node" aria-hidden>
          <KindIcon size={14} stroke={2} />
        </span>
        <button
          type="button"
          className="vq-plan__body"
          onClick={() => open(item)}
          disabled={actions.busy && Boolean(item.leadId)}
        >
          <Text size="sm" fw={600} lineClamp={2} className="vq-plan__title">
            {item.title}
          </Text>
          <Group gap={6} wrap="nowrap">
            <Text size="xs" c="dimmed" truncate>
              {[KIND_LABEL[item.kind] ? t(KIND_LABEL[item.kind]) : null, item.leadName].filter(Boolean).join(' · ')}
            </Text>
            {item.overdue ? (
              <Badge size="xs" color="danger" variant="light" style={{ flex: 'none' }}>
                {t('webAgent.task.overdue')}
              </Badge>
            ) : null}
          </Group>
        </button>
      </li>
    );
  };

  const nowLine = (
    <li key="now" className="vq-plan__now" aria-label={t('webAgent.plan.now')}>
      <span className="vq-plan__now-label">{t('webAgent.plan.now')}</span>
      <span className="vq-plan__now-dot" aria-hidden />
      <span className="vq-plan__now-line" aria-hidden />
    </li>
  );

  return (
    <div className="vq-card vq-plan">
      <Group gap={8} mb={8} wrap="nowrap">
        <IconCalendarEvent size={16} />
        <Text fw={700} size="sm" className="vq-section-title">
          {block.title}
        </Text>
        <Badge variant="light" color="neutral" ml="auto" style={{ flex: 'none' }}>
          {block.items.length}
        </Badge>
        {isToday && actions.openPowerHour ? (
          <Button
            size="compact-xs"
            radius="xl"
            variant="light"
            color="accent"
            leftSection={<IconBolt size={12} />}
            onClick={actions.openPowerHour}
            style={{ flex: 'none' }}
          >
            {t('webAgent.power.button')}
          </Button>
        ) : null}
      </Group>
      {block.items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webAgent.plan.empty')}
        </Text>
      ) : (
        <ol className="vq-plan__list">
          {timed.flatMap((item, idx) => {
            const el = renderItem(item, `t-${idx}`);
            return idx === nowIndex ? [nowLine, el] : [el];
          })}
          {nowIndex === timed.length && timed.length ? nowLine : null}
          {anytime.length ? (
            <li key="anytime" className="vq-plan__group">
              {t('webAgent.plan.anytime')}
            </li>
          ) : null}
          {anytime.map((item, idx) => renderItem(item, `a-${idx}`))}
        </ol>
      )}
    </div>
  );
}

/* ---------- Recap ---------- */

export function RecapCard({
  block,
  actions,
}: {
  block: Extract<AssistantBlock, { type: 'recap' }>;
  actions: AgentActions;
}) {
  const { t, locale } = useT();
  const total = block.done + block.pending;
  const pct = total ? Math.round((block.done / total) * 100) : 0;
  const r = 30;
  const c = 2 * Math.PI * r;
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    const id = window.setTimeout(() => setDrawn(pct), 120);
    return () => window.clearTimeout(id);
  }, [pct]);
  return (
    <div className="vq-card vq-recap">
      <Group gap="md" wrap="nowrap" align="center">
        <Box className="vq-recap__ring" aria-label={t('webAgent.recap.percent', { n: pct })}>
          <svg viewBox="0 0 76 76" width={76} height={76} aria-hidden>
            <circle className="is-track" cx="38" cy="38" r={r} />
            <circle
              className="is-value"
              cx="38"
              cy="38"
              r={r}
              strokeDasharray={c}
              strokeDashoffset={c - (c * drawn) / 100}
            />
          </svg>
          <span className="vq-recap__pct">{pct}%</span>
        </Box>
        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Text fw={700} size="sm" className="vq-section-title">
            {block.title}
          </Text>
          <Group gap={14}>
            <Group gap={6} wrap="nowrap">
              <span className="vq-recap__swatch is-done" aria-hidden />
              <Text size="sm">
                <b>{block.done.toLocaleString(locale)}</b> {t('webAgent.recap.done')}
              </Text>
            </Group>
            <Group gap={6} wrap="nowrap">
              <span className="vq-recap__swatch is-pending" aria-hidden />
              <Text size="sm">
                <b>{block.pending.toLocaleString(locale)}</b> {t('webAgent.recap.pending')}
              </Text>
            </Group>
          </Group>
        </Stack>
      </Group>
      {block.lines.length ? (
        <Stack gap={6} mt="sm">
          {block.lines.map((line, i) => (
            <button
              key={`${line}-${i}`}
              type="button"
              className="vq-recap__line vq-rise"
              style={{ ['--vq-i' as string]: i + 1 }}
              disabled={actions.busy}
              onClick={() => actions.send(line)}
            >
              <IconBolt size={12} />
              <span>{line}</span>
            </button>
          ))}
        </Stack>
      ) : null}
    </div>
  );
}

/* ---------- Team leaderboard (owner/admin edition) ---------- */

function firstWord(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}

export function TeamBoard({
  block,
  actions,
}: {
  block: Extract<AssistantBlock, { type: 'team' }>;
  actions: AgentActions;
}) {
  const { t, locale } = useT();
  const maxCalls = Math.max(1, ...block.rows.map((r) => r.calls));
  const maxTasks = Math.max(1, ...block.rows.map((r) => r.tasksDone));
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setDrawn(true), 150);
    return () => window.clearTimeout(id);
  }, []);
  const nudge = (r: (typeof block.rows)[number]) => {
    const params = { name: firstWord(r.name), calls: r.calls, tasks: r.tasksDone, overdue: r.overdue };
    actions.nudge(
      { userId: r.userId, name: r.name, overdue: r.overdue, hotWaiting: 0 },
      r.overdue ? t('webAgent.team.nudgeText', params) : t('webAgent.team.nudgeTextClear', params),
    );
  };
  return (
    <div className="vq-card vq-team">
      <Group gap={8} mb={8} wrap="nowrap">
        <IconUsers size={16} />
        <Text fw={700} size="sm" className="vq-section-title">
          {block.title}
        </Text>
        <Badge variant="light" color="neutral" ml="auto" style={{ flex: 'none' }}>
          {block.rows.length}
        </Badge>
      </Group>
      {block.rows.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webAgent.team.empty')}
        </Text>
      ) : (
        <ol className="vq-team__list">
          {block.rows.map((r, i) => (
            <li
              key={r.userId}
              className="vq-team__row vq-rise"
              style={{ ['--vq-i' as string]: i + 1 }}
            >
              <span
                className={i < 3 ? `vq-team__rank is-medal is-${i + 1}` : 'vq-team__rank'}
                aria-label={t('webAgent.team.rank', { n: i + 1 })}
              >
                {i < 3 ? <IconTrophy size={13} stroke={2.2} /> : i + 1}
              </span>
              <Avatar size={28} radius="xl" color="primary" variant="light">
                {r.name.slice(0, 1).toUpperCase()}
              </Avatar>
              <Box className="vq-team__main">
                <Group gap={6} wrap="nowrap">
                  <Text size="sm" fw={600} truncate>
                    {r.name}
                  </Text>
                  {r.overdue ? (
                    <Badge size="xs" color="danger" variant="light" style={{ flex: 'none' }}>
                      {t('webAgent.team.overdueN', { n: r.overdue })}
                    </Badge>
                  ) : null}
                </Group>
                <div className="vq-team__bars">
                  <span className="vq-team__bar-label">{t('webAgent.team.calls')}</span>
                  <span className="vq-team__bar">
                    <span
                      className="is-calls"
                      style={{ width: drawn ? `${(r.calls / maxCalls) * 100}%` : 0 }}
                    />
                  </span>
                  <span className="vq-team__bar-value">{r.calls.toLocaleString(locale)}</span>
                  <span className="vq-team__bar-label">{t('webAgent.team.tasks')}</span>
                  <span className="vq-team__bar">
                    <span
                      className="is-tasks"
                      style={{ width: drawn ? `${(r.tasksDone / maxTasks) * 100}%` : 0 }}
                    />
                  </span>
                  <span className="vq-team__bar-value">{r.tasksDone.toLocaleString(locale)}</span>
                </div>
              </Box>
              {actions.canDirect ? (
                <Button
                  size="compact-xs"
                  variant="light"
                  color={r.overdue ? 'warning' : 'neutral'}
                  radius="xl"
                  onClick={() => nudge(r)}
                  style={{ flex: 'none' }}
                >
                  {t('webAgent.pulse.nudge')}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
