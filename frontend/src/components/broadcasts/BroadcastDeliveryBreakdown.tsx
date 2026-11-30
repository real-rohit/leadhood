'use client';

import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Group, SimpleGrid, Text, Tooltip } from '@mantine/core';
import {
  IconCheck,
  IconChecks,
  IconMessageCircle,
  IconMessageCircle2,
  IconMessageReply,
  IconMessageX,
  IconX,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

type Breakdown = {
  sent: number;
  delivered: number;
  read: number;
  unread: number;
  failed: number;
  replied: number;
  noResponse: number;
  stop: number;
};

function pct(part: number, total: number): string {
  if (!total) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

/** Only rendered for a sent/running/completed broadcast — see call site. */
export function BroadcastDeliveryBreakdown({ broadcastId }: { broadcastId: string }) {
  const { t } = useT();
  const { data } = useQuery<Breakdown>({
    queryKey: ['broadcast-breakdown', broadcastId],
    queryFn: () => api.get(`/v1/broadcasts/${broadcastId}/breakdown`),
    // Refreshed by the broadcasts page on `broadcast_event`; no polling.
  });

  if (!data || !data.sent) return null;

  // Unofficial numbers often send no delivery/read receipts: "0 delivered" next to real replies is wrong,
  // so a receipt count lower than the replies shows as "—" with a hint instead.
  const noReceipts = data.delivered + data.read < data.replied;
  const rows: Array<{ icon: ReactNode; label: string; count: number; base: number; unknown?: boolean }> = [
    { icon: <IconCheck size={16} color="var(--mantine-color-dimmed)" />, label: t('webMore.broadcasts.bSent'), count: data.sent, base: data.sent },
    { icon: <IconChecks size={16} color="var(--mantine-color-dimmed)" />, label: t('webMore.broadcasts.bDelivered'), count: data.delivered, base: data.sent, unknown: noReceipts },
    { icon: <IconMessageCircle size={16} color="var(--mantine-color-primary-6)" />, label: t('webMore.broadcasts.bUnread'), count: data.unread, base: data.sent, unknown: noReceipts },
    { icon: <IconChecks size={16} color="var(--mantine-color-info-6)" />, label: t('webMore.broadcasts.bRead'), count: data.read, base: data.sent, unknown: noReceipts },
    { icon: <IconMessageReply size={16} color="var(--mantine-color-dimmed)" />, label: t('webMore.broadcasts.bReplied'), count: data.replied, base: data.sent },
    { icon: <IconMessageX size={16} color="var(--mantine-color-dimmed)" />, label: t('webMore.broadcasts.bNoResponse'), count: data.noResponse, base: data.sent },
    { icon: <IconX size={16} color="var(--mantine-color-danger-6)" />, label: t('webMore.broadcasts.bFailed'), count: data.failed, base: data.sent + data.failed },
    { icon: <IconMessageCircle2 size={16} color="var(--mantine-color-warning-6)" />, label: t('webMore.broadcasts.bStop'), count: data.stop, base: data.sent },
  ];

  return (
    <SimpleGrid cols={{ base: 2, sm: 4 }} spacing={8} verticalSpacing={8} mt="sm">
      {rows.map((row) => {
        const tile = (
          <div
            key={row.label}
            style={{
              border: '1px solid var(--mantine-color-default-border)',
              borderRadius: 8,
              padding: '8px 10px',
              background: 'var(--color-bg-subtle)',
            }}
          >
            <Group gap={6} wrap="nowrap">
              {row.icon}
              <Text size="xs" c="dimmed" truncate>
                {row.label}
              </Text>
            </Group>
            <Group justify="space-between" align="baseline" mt={2} wrap="nowrap">
              <Text size="lg" fw={700} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {row.unknown ? '—' : row.count.toLocaleString()}
              </Text>
              {!row.unknown && (
                <Text size="xs" c="dimmed">
                  {pct(row.count, row.base)}
                </Text>
              )}
            </Group>
          </div>
        );
        return row.unknown ? (
          <Tooltip key={row.label} label={t('webMore.broadcasts.noReceipts')} withinPortal multiline w={240}>
            {tile}
          </Tooltip>
        ) : (
          tile
        );
      })}
    </SimpleGrid>
  );
}
