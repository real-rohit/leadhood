'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { Badge, Button, Card, Center, Group, Loader, Stack, Text, UnstyledButton } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconChevronRight } from '@tabler/icons-react';
import { useTe } from '@/i18n/task-engine';
import { TaskEngineAdmin, type PlanningList } from '@/services/task-engine.service';
import { PLANNING_LISTS_KEY } from './shared';

/** Every "To plan" list I may plan: chain → step, with how many wait and the oldest. */
export function PlanLists() {
  const { t } = useTe();
  const { data, isLoading, error } = useQuery({
    queryKey: PLANNING_LISTS_KEY,
    queryFn: () => TaskEngineAdmin.planningLists(),
    refetchInterval: 60_000,
  });
  const chains = useMemo(() => {
    const byChain = new Map<string, { name: string; lists: PlanningList[] }>();
    for (const l of data?.lists ?? []) {
      const row = byChain.get(l.templateId) ?? { name: l.chainName, lists: [] };
      row.lists.push(l);
      byChain.set(l.templateId, row);
    }
    return [...byChain.entries()];
  }, [data]);

  if (isLoading) {
    return (
      <Center h={160}>
        <Loader />
      </Center>
    );
  }
  if (error) {
    return <Text c="dimmed">{(error as any)?.message || t('common.loadFailed')}</Text>;
  }
  if (!chains.length) {
    return (
      <Card withBorder radius="md" p="xl">
        <Text c="dimmed" ta="center">
          {t('plan.listsEmptySetup')}
        </Text>
      </Card>
    );
  }
  return (
    <Stack gap="lg">
      {chains.map(([templateId, chain]) => (
        <Stack key={templateId} gap="xs">
          <Text fw={700} size="sm" c="dimmed" tt="uppercase">
            {chain.name}
          </Text>
          {chain.lists.map((l) => (
            <UnstyledButton key={l.stepId} component={Link} href={`/dashboard/operations/planning/${l.stepId}`}>
              <Card withBorder radius="md" p="md" opacity={l.count ? 1 : 0.6}>
                <Group justify="space-between" wrap="nowrap">
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Text fw={700} size="lg" truncate>
                      {l.stepName}
                    </Text>
                    {l.oldestDays != null && l.count > 0 && (
                      <Text size="sm" c={l.oldestDays >= 3 ? 'warning.7' : 'dimmed'}>
                        {l.oldestDays > 0 ? t('plan.oldest', { n: l.oldestDays }) : t('plan.waitingToday')}
                      </Text>
                    )}
                  </Stack>
                  <Group gap="xs" wrap="nowrap">
                    <Badge size="lg" variant="light" color={l.count ? 'primary' : 'neutral'}>
                      {t('plan.waitingCount', { n: l.count })}
                    </Badge>
                    {l.count > 0 && (
                      <Button component="span" rightSection={<IconChevronRight size={16} />}>
                        {t('plan.planNow')}
                      </Button>
                    )}
                  </Group>
                </Group>
              </Card>
            </UnstyledButton>
          ))}
        </Stack>
      ))}
    </Stack>
  );
}
