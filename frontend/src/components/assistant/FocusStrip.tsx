'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Group, Menu, Text } from '@mantine/core';
import {
  IconAlarm,
  IconCloudOff,
  IconBellZ,
  IconClockExclamation,
  IconFlag,
  IconMessageCircleBolt,
  IconPhoneCall,
  IconChecklist,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';
import {
  ASSISTANT_KEYS,
  AssistantService,
  type WatchItem,
  type WatchKind,
} from '@/services/assistant.service';
import { URGENCY_LABEL } from './AssistantNudgeListener';
import { useLoopSlot } from './motion';

/** Kinds this build knows; anything else uses the server's `iconHint` / `kindLabel` (CONTRACT §7). */
const KIND_ICON: Partial<Record<WatchKind, typeof IconAlarm>> = {
  directive: IconFlag,
  task_due: IconChecklist,
  task_overdue: IconClockExclamation,
  hot_reply: IconMessageCircleBolt,
  followup_due: IconPhoneCall,
  ai_down: IconCloudOff,
};

const KIND_LABEL: Partial<Record<WatchKind, AppKey>> = {
  directive: 'webAgent.watch.kind.directive',
  task_due: 'webAgent.watch.kind.taskDue',
  task_overdue: 'webAgent.watch.kind.taskOverdue',
  hot_reply: 'webAgent.watch.kind.hotReply',
  followup_due: 'webAgent.watch.kind.followupDue',
  ai_down: 'webAgent.watch.kind.aiDown',
};

/**
 * Agent Watch "Focus" strip: what must not be missed right now, most urgent
 * first. Tap = act on it; the bell = snooze 15 min / 1 hour.
 */
export function FocusStrip({ enabled, onAct }: { enabled: boolean; onAct: (item: WatchItem) => void }) {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ASSISTANT_KEYS.nudges,
    queryFn: () => AssistantService.nudges(),
    enabled,
    refetchInterval: 60_000,
    retry: false,
  });
  const items = data?.items ?? [];
  // Loop budget: only the first critical card may keep pulsing, and only if a slot is free
  // (a thinking / listening orb comes first). Every other card pulses three times and stops.
  const firstCritical = items.find((i) => i.urgency === 'critical');
  const loopFirst = useLoopSlot('strip', enabled && Boolean(firstCritical));
  if (!enabled || !items.length) return null;

  const snooze = async (item: WatchItem, minutes: number) => {
    queryClient.setQueryData<{ items: WatchItem[] }>(ASSISTANT_KEYS.nudges, (prev) =>
      prev ? { items: prev.items.filter((i) => i.key !== item.key) } : prev,
    );
    try {
      await AssistantService.snoozeNudge(item.key, minutes);
      notifications.show({
        color: 'neutral',
        message: t('webAgent.watch.snoozed', { minutes }),
        autoClose: 2500,
      });
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.nudges });
    }
  };

  return (
    <div>
      <Group gap={6} mb={4}>
        <IconAlarm size={14} color="var(--color-text-secondary)" />
        <Text size="xs" fw={700} c="dimmed" tt="uppercase">
          {t('webAgent.watch.focusTitle', { n: items.length })}
        </Text>
      </Group>
      <ul className="vq-focus">
        {items.map((item, i) => {
          const Icon = KIND_ICON[item.kind as WatchKind] ?? IconAlarm;
          const labelKey = KIND_LABEL[item.kind as WatchKind];
          const kindLabel = item.kindLabel || (labelKey ? t(labelKey) : t('webAgent.nudge.attention'));
          const when = item.dueAt || item.since;
          return (
            // One row = two sibling controls: the main action button and the snooze menu button.
            <li
              key={item.key}
              className="vq-focus__item vq-rise"
              data-urgency={item.urgency}
              data-loop={loopFirst && item.key === firstCritical?.key ? 'true' : undefined}
              style={{ ['--vq-i' as string]: i }}
            >
              <button type="button" className="vq-focus__main" onClick={() => onAct(item)}>
                <span className="vq-focus__head">
                  <Icon size={15} color="var(--focus-fg)" aria-hidden />
                  <span className="vq-focus__tag">
                    {t(URGENCY_LABEL[item.urgency])} · {kindLabel}
                  </span>
                </span>
                <Text component="span" display="block" size="sm" fw={650} mt={4} lineClamp={2}>
                  {item.title}
                </Text>
                {item.detail || when ? (
                  <Text component="span" display="block" size="xs" c="dimmed" lineClamp={1}>
                    {[
                      item.detail,
                      when
                        ? new Date(when).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                ) : null}
              </button>
              <Menu position="bottom-end" withinPortal shadow="md">
                <Menu.Target>
                  <ActionIcon
                    className="vq-focus__snooze"
                    size="sm"
                    variant="subtle"
                    color="neutral"
                    aria-label={t('webAgent.watch.snooze')}
                  >
                    <IconBellZ size={14} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>{t('webAgent.watch.snooze')}</Menu.Label>
                  <Menu.Item onClick={() => void snooze(item, 15)}>{t('webAgent.watch.snooze15')}</Menu.Item>
                  <Menu.Item onClick={() => void snooze(item, 60)}>{t('webAgent.watch.snooze60')}</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
