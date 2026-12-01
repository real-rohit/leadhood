'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Anchor, Loader, Stack, Table, Text } from '@mantine/core';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

const SHOWN_CAP = 50;

type FailedRecipient = {
  leadId: string;
  name: string | null;
  phone: string | null;
  error: string | null;
};

function FailedRecipientsList({ broadcastId }: { broadcastId: string }) {
  const { t } = useT();
  const { data, isLoading } = useQuery<FailedRecipient[]>({
    queryKey: ['broadcast-recipients', broadcastId, 'failed'],
    queryFn: () => api.get(`/v1/broadcasts/${broadcastId}/recipients?status=failed`),
  });

  if (isLoading) return <Loader size="xs" mt={4} />;
  const rows = data || [];
  if (!rows.length) return null;
  return (
    <Stack gap={2} mt={4}>
      <Table withTableBorder={false} verticalSpacing={2} fz="xs">
        <Table.Tbody>
          {rows.slice(0, SHOWN_CAP).map((r) => (
            <Table.Tr key={r.leadId}>
              <Table.Td style={{ whiteSpace: 'nowrap' }}>{r.name || t('app.unknown')}</Table.Td>
              <Table.Td style={{ whiteSpace: 'nowrap' }}>{r.phone || '—'}</Table.Td>
              <Table.Td>{r.error || t('webMore.broadcasts.unknownError')}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {rows.length > SHOWN_CAP && (
        <Text size="xs" c="dimmed">
          {t('webMore.broadcasts.moreNotShown', { n: (rows.length - SHOWN_CAP).toLocaleString() })}
        </Text>
      )}
    </Stack>
  );
}

export function BroadcastFailureSummary({
  broadcastId,
  failed,
  rateLimited = 0,
  failedReasons = {},
}: {
  broadcastId: string;
  failed: number;
  rateLimited?: number;
  failedReasons?: Record<string, number>;
}) {
  const { t } = useT();
  const [expanded, setExpanded] = useState(false);
  if (!failed && !rateLimited) return null;
  return (
    <Stack gap="xs" mt="sm">
      {rateLimited > 0 && (
        <Alert color="caution">
          <Text size="sm">
            {t('webMore.broadcasts.rateLimited', { n: rateLimited.toLocaleString() })}
          </Text>
        </Alert>
      )}
      {failed > 0 && Object.keys(failedReasons).length > 0 && (
        <Alert color="danger">
          <Stack gap={4}>
            <Text size="sm" fw={600}>
              {t('webMore.broadcasts.nFailedToSend', { n: failed.toLocaleString() })}
            </Text>
            {Object.entries(failedReasons).map(([reason, count]) => (
              <Text key={reason} size="sm">
                {reason}: {count.toLocaleString()}
              </Text>
            ))}
            <Anchor size="xs" onClick={() => setExpanded((v) => !v)}>
              {expanded ? t('webMore.broadcasts.hideRecipients') : t('webMore.broadcasts.showRecipients')}
            </Anchor>
            {expanded && <FailedRecipientsList broadcastId={broadcastId} />}
          </Stack>
        </Alert>
      )}
    </Stack>
  );
}
