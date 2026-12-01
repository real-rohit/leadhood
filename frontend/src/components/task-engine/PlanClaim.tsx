'use client';

import React, { useState } from 'react';
import { Badge, Button, Group, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCalendarEvent, IconHandStop } from '@tabler/icons-react';
import { useAuthStore } from '@/store/auth.store';
import { useTe, type TeT } from '@/i18n/task-engine';
import { TaskEngineService, type MyWorkCard, type PlannedInfo } from '@/services/task-engine.service';

/** "YYYY-MM-DD" → "Tue, 21 Oct" in the reader's locale (no time-zone shift). */
export function planDayLabel(locale: string, day: string, weekday = true): string {
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Date(y, m - 1, d).toLocaleDateString(locale, {
    ...(weekday ? { weekday: 'short' } : {}),
    day: 'numeric',
    month: 'short',
  });
}

/** "Planned for Tue, 21 Oct · #2 · Lot L-7 · Night". */
export function plannedLine(t: TeT, locale: string, p: PlannedInfo): string {
  return [
    t('plan.forDay', { date: planDayLabel(locale, p.date) }),
    t('plan.order', { n: p.order }),
    p.batch ? t('plan.lot', { name: p.batch }) : null,
    p.shift,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Planned day / lot / shift and "I'm doing it" for one chain task. Shown on the
 * work card and in the task drawer; the claim button only when the step allows it.
 */
export function PlanClaim({
  card,
  onChanged,
  compact,
}: {
  card: Pick<MyWorkCard, 'id' | 'planned' | 'claim' | 'canClaim'>;
  onChanged: () => void;
  /** Card: a small button; drawer: a full-width one. */
  compact?: boolean;
}) {
  const { t, locale } = useTe();
  const myId = useAuthStore((s) => s.userProfile?.id);
  const [saving, setSaving] = useState(false);
  const claim = card.claim ?? null;
  const mine = !!claim && claim.by === myId;
  if (!card.planned && !claim && !card.canClaim) return null;

  const act = async (take: boolean) => {
    setSaving(true);
    try {
      if (take) await TaskEngineService.claim(card.id);
      else await TaskEngineService.unclaim(card.id);
      onChanged();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  const until = claim ? new Date(claim.until).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) : '';

  return (
    <Stack gap={6}>
      {card.planned && (
        <Group gap={6} wrap="nowrap" align="flex-start">
          <IconCalendarEvent size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <Stack gap={0}>
            <Text size="sm" fw={600}>
              {plannedLine(t, locale, card.planned)}
            </Text>
            {card.planned.note && (
              <Text size="sm" c="dimmed" style={{ wordBreak: 'break-word' }}>
                {card.planned.note}
              </Text>
            )}
          </Stack>
        </Group>
      )}
      {claim && (
        <Group gap={6}>
          <Badge color={mine ? 'success' : 'warning'} variant="light" leftSection={<IconHandStop size={12} />}>
            {mine ? t('claim.mine', { time: until }) : t('claim.takenBy', { name: claim.name ?? '?' })}
          </Badge>
        </Group>
      )}
      {card.canClaim && (!claim || mine) && (
        <Button
          size={compact ? 'sm' : 'md'}
          h={compact ? 42 : 46}
          variant={mine ? 'default' : 'light'}
          color={mine ? undefined : 'primary'}
          loading={saving}
          leftSection={<IconHandStop size={16} />}
          onClick={() => void act(!mine)}
          fullWidth
        >
          {mine ? t('claim.release') : t('claim.take')}
        </Button>
      )}
    </Stack>
  );
}
