'use client';

import React from 'react';
import { Button, Card, Group, Stack, Switch, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';

export type LeadMemoryPolicy = {
  memoryRefreshOnMessages: boolean;
  taskBriefAutoRefresh: boolean;
};

/**
 * Lead memory & task briefs (2026-11-02): the rolling AI summary of a lead refreshes after chat
 * messages, notes and calls (not only after an automated follow-up), and the briefs of the lead's
 * open tasks are rewritten when a call, note or task remark changes the picture. Part of the
 * follow-up policy (saved with "Save follow-up policy"); the worker is backend
 * ai/workers/memory-extraction.worker.ts.
 */
export function LeadMemoryCard({
  policy,
  onChange,
  onSave,
  saving,
}: {
  policy: LeadMemoryPolicy;
  onChange: (patch: Partial<LeadMemoryPolicy>) => void;
  onSave: () => void;
  saving?: boolean;
}) {
  const { t } = useT();

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <div>
          <Title order={4}>{t('webAi.leadMemory.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webAi.leadMemory.intro')}
          </Text>
        </div>

        <Switch
          checked={policy.memoryRefreshOnMessages}
          onChange={(e) => onChange({ memoryRefreshOnMessages: e.currentTarget.checked })}
          label={t('webAi.leadMemory.refreshOnMessages')}
          description={t('webAi.leadMemory.refreshOnMessagesHelp')}
        />

        <Switch
          checked={policy.taskBriefAutoRefresh}
          onChange={(e) => onChange({ taskBriefAutoRefresh: e.currentTarget.checked })}
          label={t('webAi.leadMemory.briefAutoRefresh')}
          description={t('webAi.leadMemory.briefAutoRefreshHelp')}
        />

        <Group justify="flex-end">
          <Button onClick={onSave} loading={saving}>
            {t('webAi.page.savePolicy')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
