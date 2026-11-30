'use client';

import React from 'react';
import { ActionIcon, Badge, Button, Group, RingProgress, SegmentedControl, Stack, Text, Title, Tooltip } from '@mantine/core';
import { IconHistory, IconRefresh, IconSettings } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { taskCounts, type TuneupCurrent, type TuneupWeekNo } from '@/services/ai-tuneup.service';
import { formatDateRange, minutesLeft, useNow, weekLabel } from './tuneup-text';

export function TuneupHeader({
  data,
  previewWeek,
  onPreviewWeek,
  onRefresh,
  refreshing,
  onOpenSettings,
  onToggleHistory,
  historyOpen,
}: {
  data: TuneupCurrent;
  previewWeek: TuneupWeekNo | null;
  onPreviewWeek: (week: TuneupWeekNo | null) => void;
  onRefresh: () => void;
  refreshing?: boolean;
  onOpenSettings?: () => void;
  onToggleHistory: () => void;
  historyOpen: boolean;
}) {
  const { t, locale } = useT();
  const now = useNow();
  const counts = taskCounts(data.tasks);
  const closed = counts.done + counts.skipped + counts.nothingToDo;
  const pct = counts.total ? Math.round((closed / counts.total) * 100) : 0;
  const label = weekLabel(t, data.weekNo, data.weekLabel);
  const isPreview = previewWeek !== null;

  let computed: string | null = null;
  if (data.healthComputedAt) {
    const min = Math.max(0, Math.floor((now - new Date(data.healthComputedAt).getTime()) / 60_000));
    computed =
      min < 90
        ? t('webTuneup.header.healthComputedMinutes', { n: min })
        : t('webTuneup.header.healthComputedHours', { n: Math.round(min / 60) });
  }

  return (
    <Stack gap="sm">
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
        <div style={{ flex: 1, minWidth: 260 }}>
          <Title order={2}>{t('webTuneup.page.title')}</Title>
          <Text c="dimmed" size="sm" mt={4}>
            {t('webTuneup.page.intro')}
          </Text>
        </div>
        <Group gap="xs" wrap="wrap">
          <Button
            variant="light"
            leftSection={<IconRefresh size={16} />}
            onClick={onRefresh}
            loading={refreshing}
            disabled={isPreview}
          >
            {t('webTuneup.header.refresh')}
          </Button>
          <Button
            variant={historyOpen ? 'filled' : 'default'}
            leftSection={<IconHistory size={16} />}
            onClick={onToggleHistory}
          >
            {t('webTuneup.header.history')}
          </Button>
          {onOpenSettings && (
            <Tooltip label={t('webTuneup.header.settings')}>
              <ActionIcon variant="default" size="lg" onClick={onOpenSettings} aria-label={t('webTuneup.header.settings')}>
                <IconSettings size={18} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </Group>

      <Group justify="space-between" align="center" wrap="wrap" gap="md">
        <Group gap="md" wrap="nowrap">
          <RingProgress
            size={64}
            thickness={7}
            roundCaps
            sections={[{ value: pct, color: pct === 100 ? 'success' : 'primary' }]}
            label={
              <Text size="xs" ta="center" fw={600}>
                {pct}%
              </Text>
            }
          />
          <div>
            <Group gap={6} wrap="wrap">
              <Text fw={600}>{t('webTuneup.header.weekOf', { n: data.weekNo, label })}</Text>
              <Badge variant="light" color="neutral">
                {formatDateRange(data.weekStart, data.weekEnd, locale)}
              </Badge>
            </Group>
            <Text size="sm" c="dimmed">
              {t('webTuneup.header.progress', { done: closed, total: counts.total })}
              {!isPreview && minutesLeft(data.tasks) > 0 && ` · ${t('webTuneup.header.estimated', { n: minutesLeft(data.tasks) })}`}
              {!isPreview && (data.run?.agentRuns ?? 0) > 0 && ` · ${t('webTuneup.header.agentRuns', { n: data.run?.agentRuns ?? 0 })}`}
            </Text>
            <Text size="xs" c="dimmed">
              {computed ?? t('webTuneup.header.healthNotComputed')}
            </Text>
          </div>
        </Group>

        <Group gap="xs" align="center" wrap="wrap">
          <Text size="xs" c="dimmed">
            {t('webTuneup.header.preview')}
          </Text>
          <SegmentedControl
            size="xs"
            value={String(previewWeek ?? data.weekNo)}
            onChange={(v) => {
              const n = Number(v) as TuneupWeekNo;
              onPreviewWeek(n === data.weekNo && previewWeek === null ? null : n);
            }}
            data={[1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n} · ${weekLabel(t, n, String(n))}` }))}
          />
          {isPreview && (
            <Button size="xs" variant="subtle" onClick={() => onPreviewWeek(null)}>
              {t('webTuneup.header.backToThisWeek')}
            </Button>
          )}
        </Group>
      </Group>

      {isPreview && (
        <Text size="sm" c="dimmed">
          {t('webTuneup.header.previewNote', { n: previewWeek })}
        </Text>
      )}
    </Stack>
  );
}
