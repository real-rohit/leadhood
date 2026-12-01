'use client';

import { Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { AiEmployeesV2Service, V2_KEYS, type HoldDecision } from '@/services/ai-employees-v2.service';
import { readableApiErrorMessage } from '@/utils/api';
import { HoldCard } from './HoldCard';
import { useV2Status } from './v2Util';

/** The employee thread's Approvals: its pending holds the viewer may decide (AI Employees v2 only). */
export function ThreadHolds({ employeeId }: { employeeId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const { on } = useV2Status();
  const q = useQuery({ queryKey: V2_KEYS.holds('pending', employeeId), queryFn: () => AiEmployeesV2Service.holds('pending', employeeId), enabled: on, retry: false, refetchInterval: 30_000 });
  const decide = useMutation({
    mutationFn: ({ id, d }: { id: string; d: HoldDecision }) => AiEmployeesV2Service.decide(id, d),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ai-employees-v2', 'holds'] }),
    onError: (err) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) }),
  });
  const holds = q.data?.holds ?? [];
  if (!on || !holds.length) return null;
  return (
    <Stack gap="xs" mb="sm">
      <Text size="sm" fw={600}>
        {t('webEmployeesV2.thread.waiting', { n: holds.length })}
      </Text>
      {holds.map((h) => (
        <HoldCard key={h.id} hold={h} deciding={decide.isPending && decide.variables?.id === h.id} onDecide={(d) => decide.mutate({ id: h.id, d })} />
      ))}
    </Stack>
  );
}
