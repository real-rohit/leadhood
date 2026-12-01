'use client';

import React from 'react';
import Link from 'next/link';
import { Alert, Button, Group, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconHeartbeat } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { AI_TUNEUP_QUERY_KEY, AiTuneupService, taskCounts, tasksNeedingDecision } from '@/services/ai-tuneup.service';
import { weekLabel } from './tuneup-text';

/**
 * One line above the AI Orchestration tabs: which Tune-up week it is and how many cards still
 * wait on a decision. Reads the same cached payload as the Tune-up page (no refresh, no checks).
 */
export function AiTuneupBanner() {
  const { t } = useT();
  const { data } = useQuery({
    queryKey: [...AI_TUNEUP_QUERY_KEY, 'current', null],
    queryFn: () => AiTuneupService.current(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!data) return null;

  const counts = taskCounts(data.tasks);
  const decide = tasksNeedingDecision(data.tasks);
  const passed = counts.nothingToDo + counts.done;
  const allClosed = counts.done + counts.skipped + counts.nothingToDo === counts.total && counts.total > 0;

  return (
    <Alert
      color={allClosed ? 'success' : decide > 0 ? 'warning' : 'info'}
      variant="light"
      icon={<IconHeartbeat size={18} />}
      mb="md"
      title={t('webTuneup.banner.title', { n: data.weekNo, label: weekLabel(t, data.weekNo, data.weekLabel) })}
    >
      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
        <Text size="sm">
          {allClosed ? t('webTuneup.banner.allDone') : t('webTuneup.banner.body', { passed, decide })}
        </Text>
        <Button component={Link} href="/dashboard/ai-tuneup" size="xs" variant="light">
          {t('webTuneup.banner.open')}
        </Button>
      </Group>
    </Alert>
  );
}
