'use client';

import React from 'react';
import { Button, Card, Group, NumberInput, Stack, Switch, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';

export type PromiseTaskPolicy = {
  promiseTaskEnabled: boolean;
  promiseTaskMinutes: number;
};

/**
 * "Promise detected" task (2026-10-31): a team member writes "abhi bhejta hoon" / "will send" in a
 * chat and nothing (photo / video / document / price) follows within the business minutes below →
 * one high task for that member. Part of the follow-up policy (saved with "Save follow-up
 * policy"); decision rules live in backend inbox/utils/promise-task.util.ts.
 */
export function PromiseTaskCard({
  policy,
  onChange,
  onSave,
  saving,
}: {
  policy: PromiseTaskPolicy;
  onChange: (patch: Partial<PromiseTaskPolicy>) => void;
  onSave: () => void;
  saving?: boolean;
}) {
  const { t } = useT();

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <div>
            <Title order={4}>{t('webAi.promiseTask.title')}</Title>
            <Text size="sm" c="dimmed">
              {t('webAi.promiseTask.intro')}
            </Text>
          </div>
          <Switch
            checked={policy.promiseTaskEnabled}
            onChange={(e) => onChange({ promiseTaskEnabled: e.currentTarget.checked })}
          />
        </Group>

        <NumberInput
          label={t('webAi.promiseTask.minutes')}
          description={t('webAi.promiseTask.minutesDesc')}
          value={policy.promiseTaskMinutes}
          onChange={(v) => onChange({ promiseTaskMinutes: typeof v === 'number' ? v : 60 })}
          min={10}
          max={480}
          suffix={t('webAi.teamLate.minSuffix')}
          disabled={!policy.promiseTaskEnabled}
          w={{ base: '100%', sm: 300 }}
        />

        <Text size="xs" c="dimmed">
          {t('webAi.promiseTask.rules')}
        </Text>
        <Group justify="flex-end">
          <Button onClick={onSave} loading={saving}>
            {t('webAi.page.savePolicy')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
