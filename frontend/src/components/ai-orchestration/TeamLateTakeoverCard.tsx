'use client';

import React from 'react';
import { Button, Card, Group, NumberInput, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';

export type TeamLateTakeoverPolicy = {
  teamLateTakeoverEnabled: boolean;
  teamLateTakeoverMinutes: number;
  teamLateTakeoverValidateMinutes: number;
  teamLateTakeoverNewMessageMinutes: number;
  teamLateTakeoverMaxPerDay: number;
  teamLateTakeoverBusinessHoursOnly: boolean;
  teamLateTakeoverOnPassive: boolean;
};

/**
 * Team late → AI answers (owner rule 1 Nov 2026): the customer wrote on a chat the AI is not
 * answering and no team member replied or called within the minutes below (24x7 unless business
 * hours only) → the AI answers from the same number, the task turns urgent and the agent is alerted
 * again. Extract Only numbers send one backup reply when that switch is on. Part of the follow-up
 * policy (saved with "Save follow-up policy"); decision rules live in backend
 * inbox/utils/team-late-takeover.util.ts.
 */
export function TeamLateTakeoverCard({
  policy,
  onChange,
  onSave,
  saving,
}: {
  policy: TeamLateTakeoverPolicy;
  onChange: (patch: Partial<TeamLateTakeoverPolicy>) => void;
  onSave: () => void;
  saving?: boolean;
}) {
  const { t } = useT();
  const off = !policy.teamLateTakeoverEnabled;
  const num = (key: keyof TeamLateTakeoverPolicy, fallback: number) => (v: string | number) =>
    onChange({ [key]: typeof v === 'number' ? v : fallback } as Partial<TeamLateTakeoverPolicy>);

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <div>
            <Title order={4}>{t('webAi.teamLate.title')}</Title>
            <Text size="sm" c="dimmed">
              {t('webAi.teamLate.intro')}
            </Text>
          </div>
          <Switch
            checked={policy.teamLateTakeoverEnabled}
            onChange={(e) => onChange({ teamLateTakeoverEnabled: e.currentTarget.checked })}
          />
        </Group>

        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <NumberInput
            label={t('webAi.teamLate.minutes')}
            description={t('webAi.teamLate.minutesDesc')}
            value={policy.teamLateTakeoverMinutes}
            onChange={num('teamLateTakeoverMinutes', 20)}
            min={5}
            max={240}
            suffix={t('webAi.teamLate.minSuffix')}
            disabled={off}
          />
          <NumberInput
            label={t('webAi.teamLate.newMessageMinutes')}
            description={t('webAi.teamLate.newMessageMinutesDesc')}
            value={policy.teamLateTakeoverNewMessageMinutes}
            onChange={num('teamLateTakeoverNewMessageMinutes', 30)}
            min={5}
            max={240}
            suffix={t('webAi.teamLate.minSuffix')}
            disabled={off}
          />
          <NumberInput
            label={t('webAi.teamLate.validateMinutes')}
            description={t('webAi.teamLate.validateMinutesDesc')}
            value={policy.teamLateTakeoverValidateMinutes}
            onChange={num('teamLateTakeoverValidateMinutes', 10)}
            min={5}
            max={240}
            suffix={t('webAi.teamLate.minSuffix')}
            disabled={off}
          />
          <NumberInput
            label={t('webAi.teamLate.maxPerDay')}
            description={t('webAi.teamLate.maxPerDayDesc')}
            value={policy.teamLateTakeoverMaxPerDay}
            onChange={num('teamLateTakeoverMaxPerDay', 2)}
            min={1}
            max={5}
            disabled={off}
          />
        </SimpleGrid>

        <Switch
          label={t('webAi.teamLate.businessHoursOnly')}
          description={t('webAi.teamLate.businessHoursOnlyDesc')}
          checked={policy.teamLateTakeoverBusinessHoursOnly}
          onChange={(e) => onChange({ teamLateTakeoverBusinessHoursOnly: e.currentTarget.checked })}
          disabled={off}
        />
        <Switch
          label={t('webAi.teamLate.onPassive')}
          description={t('webAi.teamLate.onPassiveDesc')}
          checked={policy.teamLateTakeoverOnPassive}
          onChange={(e) => onChange({ teamLateTakeoverOnPassive: e.currentTarget.checked })}
          disabled={off}
        />

        <Text size="xs" c="dimmed">
          {t('webAi.teamLate.rules')}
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
