'use client';

import React from 'react';
import { Anchor, Badge, Button, Card, Group, NumberInput, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

type BucketCounts = { silent: number; scheduled: number };
type Overview = {
  enabled: boolean;
  hotWithinDays: number;
  coldAfterDays: number;
  hot: BucketCounts;
  warm: BucketCounts;
  cold: BucketCounts;
};

export type BucketPolicy = { bucketsEnabled: boolean; hotWithinDays: number; coldAfterDays: number };

/**
 * Follow-up buckets (§10bh): where the limited send quota goes. Hot first, warm with what is left,
 * cold gets no 1:1 AI follow-ups — broadcast from Leads → "Customer silent for 30+ days". The three
 * numbers are part of the follow-up policy (saved with "Save follow-up policy").
 */
export function FollowupBucketsCard({
  policy,
  onChange,
  onSave,
  saving,
}: {
  policy: BucketPolicy;
  onChange: (patch: Partial<BucketPolicy>) => void;
  onSave: () => void;
  saving?: boolean;
}) {
  const { t } = useT();
  const { data } = useQuery<Overview>({
    queryKey: ['followup-buckets'],
    queryFn: () => api.get('/v1/followups/buckets'),
    refetchInterval: 60000,
  });

  const stat = (label: string, color: string, counts: BucketCounts | undefined, note: string) => (
    <Card withBorder radius="md" p="sm">
      <Group justify="space-between" mb={4}>
        <Badge color={color} variant="light">
          {label}
        </Badge>
        <Text size="xl" fw={700}>
          {counts ? counts.silent.toLocaleString() : '—'}
        </Text>
      </Group>
      <Text size="xs" c="dimmed">
        {t('webAi.buckets.statLine', { n: counts ? counts.scheduled : '—' })}
      </Text>
      <Text size="xs" mt={4}>
        {note}
      </Text>
    </Card>
  );

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start">
          <div>
            <Title order={4}>{t('webAi.buckets.title')}</Title>
            <Text size="sm" c="dimmed">
              {t('webAi.buckets.intro')}
            </Text>
          </div>
          <Switch
            checked={policy.bucketsEnabled}
            onChange={(e) => onChange({ bucketsEnabled: e.currentTarget.checked })}
            label={policy.bucketsEnabled ? t('webAi.buckets.on') : t('webAi.buckets.off')}
          />
        </Group>

        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          {stat(t('webAi.buckets.hot'), 'danger', data?.hot, t('webAi.buckets.hotNote', { days: policy.hotWithinDays }))}
          {stat(t('webAi.buckets.warm'), 'caution', data?.warm, t('webAi.buckets.warmNote'))}
          {stat(
            t('webAi.buckets.cold'),
            'neutral',
            data?.cold,
            t('webAi.buckets.coldNote', { days: policy.coldAfterDays }),
          )}
        </SimpleGrid>

        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <NumberInput
            label={t('webAi.buckets.hotWithin')}
            value={policy.hotWithinDays}
            onChange={(v) => typeof v === 'number' && v > 0 && onChange({ hotWithinDays: v })}
            min={1}
            max={60}
            suffix={t('webAi.buckets.daysSuffix')}
            disabled={!policy.bucketsEnabled}
          />
          <NumberInput
            label={t('webAi.buckets.coldAfter')}
            value={policy.coldAfterDays}
            onChange={(v) => typeof v === 'number' && v > 0 && onChange({ coldAfterDays: v })}
            min={2}
            max={365}
            suffix={t('webAi.buckets.daysSuffix')}
            disabled={!policy.bucketsEnabled}
          />
        </SimpleGrid>

        <Text size="sm">
          {t('webAi.buckets.broadcastLead')}{' '}
          <Anchor href="/dashboard/leads" size="sm">
            {t('webAi.buckets.leads')}
          </Anchor>{' '}
          → {t('webAi.buckets.filter')} <b>{t('webAi.buckets.silentFilter')}</b> → {t('webAi.buckets.broadcastTail')}
        </Text>
        <Group justify="flex-end">
          <Button onClick={onSave} loading={saving}>
            {t('webAi.buckets.save')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
