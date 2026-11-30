'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, NumberInput, SimpleGrid, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT, type AppKey } from '@/i18n/app';
import { AiEmployeesV2Service, V2_KEYS, type SendGuard } from '@/services/ai-employees-v2.service';
import { readableApiErrorMessage } from '@/utils/api';

type S = SendGuard['settings'];
const NUMS: Array<{ key: keyof S; min: number; max: number; step?: number }> = [
  { key: 'perLeadPerDay', min: 0, max: 20 },
  { key: 'perEmployeePerDay', min: 0, max: 500 },
  { key: 'perEmployeePerDayEvolution', min: 0, max: 200 },
  { key: 'perVendorPerDay', min: 0, max: 10 },
  { key: 'metaTier', min: 0, max: 1_000_000 },
  { key: 'metaTierShare', min: 0.01, max: 1, step: 0.05 },
  { key: 'botRecentReplyMinutes', min: 0, max: 120 },
  { key: 'quietHoursRecentCustomerMinutes', min: 0, max: 240 },
];

/** Org-wide customer send guard for AI (D8, D13: the MCP-key window switch) and WhatsApp number health. Owner edits. */
export function SendGuardPanel({ isOwner }: { isOwner: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: V2_KEYS.sendGuard, queryFn: () => AiEmployeesV2Service.sendGuard() });
  const nums = useQuery({ queryKey: V2_KEYS.numbers, queryFn: () => AiEmployeesV2Service.numbers() });
  const [draft, setDraft] = useState<S | null>(null);
  useEffect(() => setDraft(q.data?.settings ?? null), [q.data]);
  const fail = (err: unknown) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
  const save = useMutation({
    mutationFn: () => {
      const saved = q.data!.settings;
      const patch = Object.fromEntries(Object.entries(draft ?? {}).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(saved[k as keyof S]))) as Partial<S>;
      return AiEmployeesV2Service.updateSendGuard(patch);
    },
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webEmployees.saved') });
      void qc.invalidateQueries({ queryKey: V2_KEYS.sendGuard });
    },
    onError: fail,
  });
  const resume = useMutation({ mutationFn: (id: string) => AiEmployeesV2Service.resumeNumber(id), onSuccess: () => void qc.invalidateQueries({ queryKey: V2_KEYS.numbers }), onError: fail });

  if (q.isLoading || !draft)
    return q.isError ? (
      <Alert color="danger">{readableApiErrorMessage(q.error)}</Alert>
    ) : (
      <Group justify="center" py="md">
        <Loader size="sm" type="dots" />
      </Group>
    );
  const dirty = JSON.stringify(draft) !== JSON.stringify(q.data?.settings);
  return (
    <Stack gap="lg">
      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Title order={5}>{t('webEmployeesV2.guard.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webEmployeesV2.guard.help')}
          </Text>
          <Switch
            label={t('webEmployeesV2.guard.mcpKeyWindowCheck')}
            description={t('webEmployeesV2.guard.mcpKeyWindowCheck.help')}
            checked={draft.mcpKeyWindowCheck}
            disabled={!isOwner}
            onChange={(e) => setDraft({ ...draft, mcpKeyWindowCheck: e.currentTarget.checked })}
          />
          <Group grow>
            <TextInput type="time" label={t('webEmployeesV2.budget.quietFrom')} value={draft.quietHours.from} disabled={!isOwner} onChange={(e) => setDraft({ ...draft, quietHours: { ...draft.quietHours, from: e.currentTarget.value } })} />
            <TextInput type="time" label={t('webEmployeesV2.budget.quietTo')} value={draft.quietHours.to} disabled={!isOwner} onChange={(e) => setDraft({ ...draft, quietHours: { ...draft.quietHours, to: e.currentTarget.value } })} />
          </Group>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            {NUMS.map((n) => (
              <NumberInput
                key={n.key}
                label={t(`webEmployeesV2.guard.${n.key}` as AppKey)}
                min={n.min}
                max={n.max}
                step={n.step ?? 1}
                decimalScale={n.step ? 2 : 0}
                disabled={!isOwner}
                value={draft[n.key] as number}
                onChange={(v) => setDraft({ ...draft, [n.key]: v === '' ? n.min : Number(v) })}
              />
            ))}
          </SimpleGrid>
          {isOwner ? (
            <Group justify="flex-end">
              <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
                {t('webEmployeesV2.save')}
              </Button>
            </Group>
          ) : (
            <Text size="xs" c="dimmed">
              {t('webEmployeesText.locked.owner_only')}
            </Text>
          )}
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Title order={5}>{t('webEmployeesV2.numbers.title')}</Title>
          {nums.isError ? <Alert color="danger">{readableApiErrorMessage(nums.error)}</Alert> : null}
          {!nums.data?.numbers.length ? (
            <Text size="sm" c="dimmed">
              {t('webEmployeesV2.numbers.empty')}
            </Text>
          ) : (
            nums.data.numbers.map((n) => (
              <Group key={n.id} justify="space-between" className="vq-emp-list" wrap="nowrap">
                <div>
                  <Text size="sm">
                    {n.name}
                    {n.phoneNumber ? ` · ${n.phoneNumber}` : ''}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {n.provider ?? ''} · {n.status}
                    {n.paused && n.pauseReason ? ` · ${n.pauseReason}` : ''}
                  </Text>
                </div>
                {n.paused ? (
                  isOwner ? (
                    <Button size="compact-xs" variant="light" loading={resume.isPending && resume.variables === n.id} onClick={() => resume.mutate(n.id)}>
                      {t('webEmployeesV2.numbers.resume')}
                    </Button>
                  ) : (
                    <Badge color="warning" variant="light">
                      {t('webEmployeesV2.numbers.paused')}
                    </Badge>
                  )
                ) : (
                  <Badge color="success" variant="light">
                    {t('webEmployeesV2.numbers.ok')}
                  </Badge>
                )}
              </Group>
            ))
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
