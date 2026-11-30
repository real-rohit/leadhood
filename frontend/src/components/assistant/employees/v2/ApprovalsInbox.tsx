'use client';

import { useState } from 'react';
import { Alert, Button, Card, Group, Loader, SegmentedControl, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { AiEmployeesV2Service, V2_KEYS, type HoldDecision } from '@/services/ai-employees-v2.service';
import { readableApiErrorMessage } from '@/utils/api';
import { HoldCard } from './HoldCard';

const STATUSES = ['pending', 'executed', 'rejected', 'expired', 'stale', 'cancelled'] as const;

/**
 * One Approvals inbox for AI employee holds (plan §2): the viewer's pending holds first, with batching.
 * `employeeId` narrows it to one employee (its thread / detail drawer).
 */
export function ApprovalsInbox({ employeeId, compact = false }: { employeeId?: string; compact?: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('pending');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const q = useQuery({ queryKey: V2_KEYS.holds(status, employeeId), queryFn: () => AiEmployeesV2Service.holds(status, employeeId), refetchInterval: status === 'pending' ? 30_000 : false });
  const refresh = () => {
    setPicked(new Set());
    void qc.invalidateQueries({ queryKey: ['ai-employees-v2', 'holds'] });
    void qc.invalidateQueries({ queryKey: V2_KEYS.summaries });
  };
  const fail = (err: unknown) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
  const decide = useMutation({
    mutationFn: ({ id, d }: { id: string; d: HoldDecision }) => AiEmployeesV2Service.decide(id, d),
    onSuccess: (res, { d }) => {
      const refused = (res as { refused?: { kind?: string } }).refused;
      notifications.show({ color: refused ? 'warning' : 'success', message: refused ? t('webEmployeesV2.hold.notDecided') : t(d.action === 'approve' ? 'webEmployeesV2.hold.approved' : 'webEmployeesV2.hold.rejected') });
      refresh();
    },
    onError: fail,
  });
  const batch = useMutation({
    mutationFn: (action: 'approve' | 'reject') => AiEmployeesV2Service.decideBatch([...picked].map((holdId) => ({ holdId, action, ...(action === 'reject' ? { note: t('webEmployeesV2.hold.batchNote') } : {}) }))),
    onSuccess: (r) => {
      const failed = r.results.filter((x) => x.error).length;
      notifications.show({ color: failed ? 'warning' : 'success', message: t('webEmployeesV2.hold.batchDone', { ok: r.results.length - failed, failed }) });
      refresh();
    },
    onError: fail,
  });

  const holds = q.data?.holds ?? [];
  return (
    <Stack gap="sm">
      <Group justify="space-between" wrap="wrap">
        <SegmentedControl
          size="xs"
          value={status}
          onChange={(v) => {
            setStatus(v as (typeof STATUSES)[number]);
            setPicked(new Set());
          }}
          data={STATUSES.map((s) => ({ value: s, label: t(`webEmployeesV2.hold.status.${s}` as never) }))}
        />
        {picked.size ? (
          <Group gap="xs">
            <Text size="sm">{t('webEmployeesV2.hold.picked', { n: picked.size })}</Text>
            <Button size="compact-sm" variant="subtle" color="danger" loading={batch.isPending} onClick={() => batch.mutate('reject')}>
              {t('webEmployeesV2.hold.rejectPicked')}
            </Button>
            <Button size="compact-sm" loading={batch.isPending} onClick={() => batch.mutate('approve')}>
              {t('webEmployeesV2.hold.approvePicked')}
            </Button>
          </Group>
        ) : null}
      </Group>
      {q.isLoading ? (
        <Group justify="center" py="md">
          <Loader size="sm" type="dots" />
        </Group>
      ) : q.isError ? (
        <Alert color="danger">{readableApiErrorMessage(q.error)}</Alert>
      ) : !holds.length ? (
        <Card withBorder radius="md" padding={compact ? 'sm' : 'lg'}>
          <Text size="sm" c="dimmed">
            {t(status === 'pending' ? 'webEmployeesV2.hold.emptyPending' : 'webEmployeesV2.hold.empty')}
          </Text>
        </Card>
      ) : (
        holds.map((h) => (
          <HoldCard
            key={h.id}
            hold={h}
            selected={picked.has(h.id)}
            onSelect={(on) =>
              setPicked((prev) => {
                const next = new Set(prev);
                if (on) next.add(h.id);
                else next.delete(h.id);
                return next;
              })
            }
            deciding={decide.isPending && decide.variables?.id === h.id}
            onDecide={(d) => decide.mutate({ id: h.id, d })}
          />
        ))
      )}
    </Stack>
  );
}
