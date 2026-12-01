'use client';

import React from 'react';
import { Badge, Card, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TaskEngineService } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';
import { ReleaseButton } from './TaskPeekDrawer';

export const HOLDS_KEY = ['task-engine-holds'] as const;

/**
 * Every held chain step, oldest hold first (Hold & Release): block · step,
 * reason, who held it and for how long. Past its "until" date it turns red.
 * Shows nothing when nothing is on hold.
 */
export function HoldList({ onOpenTask }: { onOpenTask: (taskId: string) => void }) {
  const { t, locale } = useTe();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: HOLDS_KEY,
    queryFn: () => TaskEngineService.holds(),
    refetchInterval: 60_000,
    retry: false,
  });
  if (!data?.length) return null;
  const refresh = () => void queryClient.invalidateQueries({ queryKey: HOLDS_KEY });
  const day = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : null;

  return (
    <Stack gap="xs">
      <Text fw={800} size="sm" tt="uppercase" c="warning.7">
        {t('hold.listTitle', { n: data.length })}
      </Text>
      <Card withBorder radius="lg" p="xs">
        <Stack gap={4}>
          {data.map((h) => (
            <Group key={h.taskId} justify="space-between" wrap="nowrap" gap="sm" p={6}>
              <UnstyledButton onClick={() => onOpenTask(h.taskId)} style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" fw={600} truncate>
                  {[h.blockNumber, h.stepName].filter(Boolean).join(' · ') || h.title}
                </Text>
                <Text size="xs" c="dimmed" truncate>
                  {[
                    h.reason,
                    h.heldBy ? t('history.by', { name: h.heldBy }) : null,
                    h.chainName,
                    h.note ? `“${h.note}”` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </UnstyledButton>
              <Group gap={6} wrap="nowrap">
                {h.heldDays != null && (
                  <Badge variant="light" color={h.overdueRelease ? 'danger' : 'warning'}>
                    {t('hold.days', { n: h.heldDays })}
                  </Badge>
                )}
                {h.until && (
                  <Text size="xs" c={h.overdueRelease ? 'danger.7' : 'dimmed'}>
                    {t('hold.untilShort', { date: day(h.until) ?? '' })}
                  </Text>
                )}
                {h.canRelease && <ReleaseButton taskId={h.taskId} onDone={refresh} />}
              </Group>
            </Group>
          ))}
        </Stack>
      </Card>
    </Stack>
  );
}
