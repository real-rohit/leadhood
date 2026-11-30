'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Badge, Button, Card, Center, Group, Loader, Stack, Text, UnstyledButton } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconChevronRight } from '@tabler/icons-react';
import { useTe } from '@/i18n/task-engine';
import { TaskEngineAdmin } from '@/services/task-engine.service';
import { OpsFormsService } from '@/services/operations.service';
import { PLANNING_LISTS_KEY } from './shared';
import { OPEN_KEY, PlanOpen } from './PlanOpen';

/**
 * All items: every active FMS chain and every step in it, with how many items stand
 * there now. Steps with nothing say so (and, for the first step, which form brings
 * items in). Items held for planning link to their list. Clicking a step shows its
 * items below, where the owner ticks them and gives a day, who and the next step.
 */
export function PlanItems() {
  const { t } = useTe();
  const { data: chains, isLoading } = useQuery({ queryKey: ['task-engine-templates'], queryFn: () => TaskEngineAdmin.templates() });
  const { data: open } = useQuery({ queryKey: OPEN_KEY, queryFn: () => TaskEngineAdmin.planningOpen() });
  const { data: held } = useQuery({ queryKey: PLANNING_LISTS_KEY, queryFn: () => TaskEngineAdmin.planningLists() });
  const { data: forms } = useQuery({ queryKey: ['ops-forms-list'], queryFn: () => OpsFormsService.listForms() });
  const [focus, setFocus] = useState<{ chain: string; step: string } | null>(null);

  const openCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of open?.items ?? []) m.set(it.stepId, (m.get(it.stepId) ?? 0) + 1);
    return m;
  }, [open]);
  const heldOf = useMemo(() => new Map((held?.lists ?? []).map((l) => [l.stepId, l.count])), [held]);
  const fms = (chains ?? []).filter((c) => c.kind === 'fms' && c.active);
  const formName = (id: string | null) => (id ? (forms ?? []).find((f: { id: string; name: string }) => f.id === id)?.name ?? null : null);

  if (isLoading) {
    return (
      <Center h={160}>
        <Loader />
      </Center>
    );
  }
  if (!fms.length) {
    return (
      <Card withBorder radius="md" p="xl">
        <Text c="dimmed" ta="center">
          {t('plan.items.noChains')}
        </Text>
      </Card>
    );
  }

  return (
    <Stack gap="lg">
      {fms.map((c) => {
        const steps = [...c.steps].filter((s) => s.active).sort((a, b) => a.seq - b.seq);
        const total = steps.reduce((n, s) => n + (openCount.get(s.id) ?? 0) + (heldOf.get(s.id) ?? 0), 0);
        const start = formName(c.startFormId);
        return (
          <Card key={c.id} withBorder radius="md" p="md">
            <Group justify="space-between" mb="xs">
              <Stack gap={0}>
                <Text size="xs" c="dimmed">
                  {t('plan.items.chain')}
                </Text>
                <Text fw={800} size="lg">
                  {c.name}
                </Text>
              </Stack>
              <Badge size="lg" variant="light" color={total ? 'primary' : 'neutral'}>
                {t('plan.items.inChain', { n: total })}
              </Badge>
            </Group>
            {total === 0 && (
              <Text size="sm" c="dimmed" mb="xs">
                {start ? t('plan.items.emptyChainForm', { form: start }) : t('plan.items.emptyChain')}
              </Text>
            )}
            <Stack gap={4}>
              {steps.map((s, i) => {
                const n = openCount.get(s.id) ?? 0;
                const h = heldOf.get(s.id) ?? 0;
                const on = focus?.step === s.id;
                return (
                  <Group
                    key={s.id}
                    justify="space-between"
                    wrap="nowrap"
                    px="sm"
                    py={6}
                    style={{
                      borderRadius: 8,
                      background: on ? 'var(--mantine-color-primary-light)' : 'var(--mantine-color-default-hover)',
                    }}
                  >
                    <UnstyledButton
                      style={{ flex: 1, minWidth: 0 }}
                      disabled={!n}
                      onClick={() => setFocus(on ? null : { chain: c.id, step: s.id })}
                    >
                      <Group gap="xs" wrap="nowrap">
                        <Text size="sm" c="dimmed" w={22}>
                          {i + 1}.
                        </Text>
                        <Text fw={600} size="sm" truncate>
                          {s.name}
                        </Text>
                        <Text size="xs" c="dimmed" truncate>
                          {n ? t('plan.items.openHere', { n }) : i === 0 && start ? t('plan.items.nothingFirst', { form: start }) : t('plan.items.nothing')}
                        </Text>
                      </Group>
                    </UnstyledButton>
                    <Group gap="xs" wrap="nowrap">
                      {h > 0 && (
                        <Button
                          size="compact-xs"
                          variant="light"
                          color="warning"
                          component={Link}
                          href={`/dashboard/operations/planning/${s.id}`}
                          rightSection={<IconChevronRight size={12} />}
                        >
                          {t('plan.items.held', { n: h })}
                        </Button>
                      )}
                      {n > 0 && (
                        <Button size="compact-xs" variant={on ? 'filled' : 'subtle'} onClick={() => setFocus(on ? null : { chain: c.id, step: s.id })}>
                          {on ? t('plan.items.hide') : t('plan.items.show')}
                        </Button>
                      )}
                    </Group>
                  </Group>
                );
              })}
            </Stack>
          </Card>
        );
      })}
      <PlanOpen focus={focus} />
    </Stack>
  );
}
