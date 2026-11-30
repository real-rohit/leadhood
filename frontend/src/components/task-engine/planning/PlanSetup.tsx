'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Anchor, Badge, Button, Card, Center, Group, Loader, NumberInput, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTe } from '@/i18n/task-engine';
import { TaskEngineAdmin, type ProcessStep, type ProcessTemplate } from '@/services/task-engine.service';
import { refreshPlanning } from './shared';

const TEMPLATES_KEY = ['task-engine-templates'];

/**
 * Daily limits: every step of every chain and how many items it takes in one day.
 * Holding items for planning is a step setting in Workflows; a step that holds
 * items says so here and links there.
 */
export function PlanSetup() {
  const { t } = useTe();
  const { data, isLoading } = useQuery({ queryKey: TEMPLATES_KEY, queryFn: () => TaskEngineAdmin.templates() });
  const chains = (data ?? []).filter((c) => c.kind === 'fms' && c.active);

  if (isLoading) {
    return (
      <Center h={160}>
        <Loader />
      </Center>
    );
  }
  if (!chains.length) {
    return (
      <Card withBorder radius="md" p="xl">
        <Text c="dimmed" ta="center">
          {t('plan.setupNoChains')}
        </Text>
      </Card>
    );
  }
  return (
    <Stack gap="lg">
      {chains.map((c) => (
        <Card key={c.id} withBorder radius="md" p="md">
          <Text size="xs" c="dimmed">
            {t('plan.items.chain')}
          </Text>
          <Text fw={800} size="lg" mb="xs">
            {c.name}
          </Text>
          <Stack gap={6}>
            {[...c.steps]
              .filter((s) => s.active)
              .sort((a, b) => a.seq - b.seq)
              .map((s, i) => (
                <LimitRow key={s.id} chain={c} step={s} n={i + 1} />
              ))}
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}

function LimitRow({ chain, step, n }: { chain: ProcessTemplate; step: ProcessStep; n: number }) {
  const { t } = useTe();
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState<number | ''>(step.dailyLimit ?? '');
  const [saving, setSaving] = useState(false);
  useEffect(() => setLimit(step.dailyLimit ?? ''), [step]);
  const dirty = (limit === '' ? null : limit) !== (step.dailyLimit ?? null);

  const save = async () => {
    setSaving(true);
    try {
      await TaskEngineAdmin.updateStep(chain.id, step.id, { dailyLimit: limit === '' ? null : Number(limit) });
      notifications.show({ color: 'success', message: t('plan.saved') });
      void queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY });
      refreshPlanning(queryClient);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Group justify="space-between" wrap="nowrap" px="sm" py={6} style={{ borderRadius: 8, background: 'var(--mantine-color-default-hover)' }}>
      <Stack gap={0} style={{ minWidth: 0 }}>
        <Group gap="xs" wrap="nowrap">
          <Text size="sm" c="dimmed" w={22}>
            {n}.
          </Text>
          <Text fw={600} size="sm" truncate>
            {step.name}
          </Text>
          {step.planning?.on && (
            <Badge size="sm" variant="light" color="warning">
              {t('plan.limits.holds')}
            </Badge>
          )}
        </Group>
        {step.planning?.on && (
          <Text size="xs" c="dimmed" pl={30}>
            {t('plan.limits.holdsHelp')}{' '}
            <Anchor component={Link} href={`/dashboard/operations/workflows?chain=${chain.id}`} size="xs">
              {t('plan.limits.changeInWorkflows')}
            </Anchor>
          </Text>
        )}
      </Stack>
      <Group gap="xs" wrap="nowrap">
        <NumberInput
          aria-label={t('plan.setupLimit')}
          placeholder={t('plan.limits.noLimit')}
          min={1}
          max={500}
          allowDecimal={false}
          value={limit}
          onChange={(v) => setLimit(v === '' ? '' : Number(v))}
          w={130}
          rightSection={<Text size="xs" c="dimmed">{t('plan.limits.perDay')}</Text>}
          rightSectionWidth={52}
        />
        {dirty && (
          <Button size="xs" loading={saving} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        )}
      </Group>
    </Group>
  );
}
