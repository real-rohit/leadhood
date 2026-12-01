'use client';

import React from 'react';
import {
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconHandGrab, IconSearch } from '@tabler/icons-react';
import { TaskEngineService } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';

export const PICK_UP_KEY = ['task-engine-pick-up'] as const;

/**
 * Pick-up steps (owner-set, e.g. Dressing picks from Gantry): one button per step
 * this person may use. The list shows the items waiting where the step picks from;
 * a tap moves the item to the step, makes the task yours and opens its form.
 */
export function PickUpCard({ onOpenTask }: { onOpenTask: (taskId: string) => void }) {
  const { t, locale } = useTe();
  const queryClient = useQueryClient();
  const [openKey, setOpenKey] = React.useState<string | null>(null);
  const [q, setQ] = React.useState('');
  const [busy, setBusy] = React.useState<string | null>(null);
  const { data } = useQuery({
    // One load; the search box filters it here, so typing never reloads or closes the list.
    queryKey: [...PICK_UP_KEY],
    queryFn: () => TaskEngineService.pickUpBoard(),
    refetchInterval: 60_000,
    retry: false,
  });
  const steps = data?.steps ?? [];
  if (!steps.length) return null;
  const open = steps.find((s) => `${s.templateId}:${s.stepKey}` === openKey) ?? null;
  const needle = q.trim().toLowerCase();
  const openItems = (open?.items ?? []).filter((i) => !needle || i.number.toLowerCase().includes(needle));

  const pick = async (stepKey: string, instanceId: string) => {
    setBusy(instanceId);
    try {
      const res = await TaskEngineService.pickUp(stepKey, instanceId);
      notifications.show({ color: 'success', message: t('pickUp.done', { step: res.stepName }) });
      setOpenKey(null);
      void queryClient.invalidateQueries({ queryKey: PICK_UP_KEY });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      if (res.taskId) onOpenTask(res.taskId);
    } catch (err: any) {
      notifications.show({ color: 'danger', message: err?.message || t('pickUp.failed') });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Group gap="xs" wrap="wrap">
        {steps.map((s) => (
          <Button
            key={`${s.templateId}:${s.stepKey}`}
            variant="light"
            leftSection={<IconHandGrab size={16} />}
            rightSection={<Badge variant="filled" size="sm">{s.total}</Badge>}
            onClick={() => setOpenKey(`${s.templateId}:${s.stepKey}`)}
          >
            {t('pickUp.button', { step: s.stepName, from: s.fromSteps.map((f) => f.name).join(', ') })}
          </Button>
        ))}
      </Group>
      <Modal
        opened={!!open}
        onClose={() => setOpenKey(null)}
        title={open ? t('pickUp.title', { step: open.stepName }) : ''}
        size="md"
      >
        {open && (
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              {t('pickUp.help', { from: open.fromSteps.map((f) => f.name).join(', '), step: open.stepName })}
            </Text>
            <TextInput
              leftSection={<IconSearch size={14} />}
              placeholder={t('pickUp.search')}
              value={q}
              onChange={(e) => setQ(e.currentTarget.value)}
              data-autofocus
            />
            <ScrollArea.Autosize mah={420}>
              <Stack gap={4}>
                {!openItems.length && (
                  <Text size="sm" c="dimmed">
                    {t('pickUp.empty')}
                  </Text>
                )}
                {openItems.map((item) => (
                  <Card key={item.instanceId} withBorder radius="md" p="xs">
                    <Group justify="space-between" wrap="nowrap">
                      <UnstyledButton
                        onClick={() => void pick(open.stepKey, item.instanceId)}
                        style={{ flex: 1, minWidth: 0 }}
                        disabled={!!busy}
                      >
                        <Text fw={700}>{item.number || '—'}</Text>
                        <Text size="xs" c="dimmed">
                          {item.atStepName}
                          {item.waitingSince
                            ? ` · ${t('pickUp.since', {
                                date: new Date(item.waitingSince).toLocaleDateString(locale, {
                                  day: 'numeric',
                                  month: 'short',
                                }),
                              })}`
                            : ''}
                        </Text>
                      </UnstyledButton>
                      {busy === item.instanceId ? (
                        <Loader size="sm" />
                      ) : (
                        <Button size="xs" onClick={() => void pick(open.stepKey, item.instanceId)} disabled={!!busy}>
                          {t('pickUp.pick')}
                        </Button>
                      )}
                    </Group>
                  </Card>
                ))}
              </Stack>
            </ScrollArea.Autosize>
          </Stack>
        )}
      </Modal>
    </>
  );
}
