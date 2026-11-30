'use client';

import { useState } from 'react';
import { Badge, Button, Card, Group, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCheck, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { agoLabel } from '@/components/assistant/brain/brainFormat';
import { AiEmployeesV2Service, V2_KEYS } from '@/services/ai-employees-v2.service';
import { readableApiErrorMessage } from '@/utils/api';
import { toolLabel } from './v2Util';

/**
 * Promotion offers (P3: Auto for a tool it got approved without edits; owner accepts or declines)
 * and the weekly sample (up to 5 Auto actions to mark right or wrong; "wrong" counts as an undo).
 */
export function GrowthCards({ employeeId, isOwner }: { employeeId: string; isOwner: boolean }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [reviewed, setReviewed] = useState<Record<string, 'right' | 'wrong'>>({});
  const fail = (err: unknown) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
  const promos = useQuery({ queryKey: V2_KEYS.promotions(employeeId), queryFn: () => AiEmployeesV2Service.promotions(employeeId), retry: false });
  const sample = useQuery({ queryKey: V2_KEYS.sample(employeeId), queryFn: () => AiEmployeesV2Service.weeklySample(employeeId), retry: false });
  const decide = useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) => AiEmployeesV2Service.decidePromotion(id, accept),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: V2_KEYS.promotions(employeeId) });
      void qc.invalidateQueries({ queryKey: V2_KEYS.grants(employeeId) });
    },
    onError: fail,
  });
  const review = useMutation({
    mutationFn: ({ rowId, verdict }: { rowId: string; verdict: 'right' | 'wrong' }) => AiEmployeesV2Service.reviewSample(rowId, verdict),
    onSuccess: (_r, v) => setReviewed((prev) => ({ ...prev, [v.rowId]: v.verdict })),
    onError: fail,
  });

  const open = (promos.data?.promotions ?? []).filter((p) => p.status === 'open');
  const rows = sample.data?.rows ?? [];
  if (!open.length && !rows.length) return null;
  return (
    <Stack gap="sm">
      {open.map((p) => (
        <Card key={p.id} withBorder radius="md" padding="md">
          <Text size="sm" fw={600}>
            {t('webEmployeesV2.promo.title', { tool: toolLabel(p.tool) })}
          </Text>
          <Text size="sm" c="dimmed">
            {t('webEmployeesV2.promo.body', { approved: p.approved, total: p.total })}
          </Text>
          {isOwner ? (
            <Group gap="xs" mt="xs" justify="flex-end">
              <Button size="compact-sm" variant="subtle" color="danger" loading={decide.isPending && decide.variables?.id === p.id && !decide.variables.accept} onClick={() => decide.mutate({ id: p.id, accept: false })}>
                {t('webEmployeesV2.promo.decline')}
              </Button>
              <Button size="compact-sm" loading={decide.isPending && decide.variables?.id === p.id && decide.variables.accept} onClick={() => decide.mutate({ id: p.id, accept: true })}>
                {t('webEmployeesV2.promo.accept')}
              </Button>
            </Group>
          ) : (
            <Text size="xs" c="dimmed" mt="xs">
              {t('webEmployeesText.locked.owner_only')}
            </Text>
          )}
        </Card>
      ))}
      {rows.length ? (
        <Card withBorder radius="md" padding="md">
          <Text size="sm" fw={600}>
            {t('webEmployeesV2.sample.title')}
          </Text>
          <Text size="xs" c="dimmed" mb="xs">
            {t('webEmployeesV2.sample.help')}
          </Text>
          <Stack gap={4}>
            {rows.map((r) => {
              const verdict = reviewed[r.id] ?? (r.markedWrong ? 'wrong' : null);
              return (
                <Group key={r.id} justify="space-between" className="vq-emp-list" wrap="nowrap">
                  <div>
                    <Text size="sm">
                      {toolLabel(r.tool)}
                      {r.leadName ? ` · ${r.leadName}` : ''}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {agoLabel(r.createdAt, locale, t)}
                    </Text>
                  </div>
                  {verdict ? (
                    <Badge variant="light" color={verdict === 'wrong' ? 'danger' : 'success'}>
                      {t(verdict === 'wrong' ? 'webEmployeesV2.sample.wrong' : 'webEmployeesV2.sample.right')}
                    </Badge>
                  ) : (
                    <Group gap={4} wrap="nowrap">
                      <Button size="compact-xs" variant="subtle" color="danger" leftSection={<IconX size={12} />} onClick={() => review.mutate({ rowId: r.id, verdict: 'wrong' })}>
                        {t('webEmployeesV2.sample.wrong')}
                      </Button>
                      <Button size="compact-xs" variant="light" leftSection={<IconCheck size={12} />} onClick={() => review.mutate({ rowId: r.id, verdict: 'right' })}>
                        {t('webEmployeesV2.sample.right')}
                      </Button>
                    </Group>
                  )}
                </Group>
              );
            })}
          </Stack>
        </Card>
      ) : null}
    </Stack>
  );
}
