'use client';

import React, { useEffect, useState } from 'react';
import {
  Modal,
  Stack,
  Group,
  Text,
  Button,
  Loader,
  Center,
  Paper,
  Anchor,
  ScrollArea,
  Box,
} from '@mantine/core';
import { IconMicrophone } from '@tabler/icons-react';
import AgentReportsService, {
  ActivityDetailItem,
  HeatmapGranularity,
} from '@/services/agent-reports.service';
import { isAbortError } from '@/utils/api';
import { formatInTimeZone, reportingTimeZone } from '@/utils/reporting-timezone';
import { CallRecordingPlayer } from '@/components/calls/CallRecordingPlayer';
import { useT } from '@/i18n/app';

export type ReportDrill = {
  metric: string;
  title: string;
  fromIso: string;
  toIso: string;
  agentId?: string | null;
  bucket?: string;
  granularity?: HeatmapGranularity | 'auto';
  hour?: number;
  day?: string;
  durationBucket?: string | null;
};

export function ReportDetailsModal({
  drill,
  onClose,
}: {
  drill: ReportDrill | null;
  onClose: () => void;
}) {
  const { t } = useT();
  const tz = reportingTimeZone();
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<ActivityDetailItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const limit = 40;

  useEffect(() => {
    setPage(1);
    setItems([]);
    setTotal(0);
    setError(null);
  }, [
    drill?.metric,
    drill?.fromIso,
    drill?.toIso,
    drill?.agentId,
    drill?.bucket,
    drill?.granularity,
    drill?.hour,
    drill?.day,
    drill?.durationBucket,
  ]);

  useEffect(() => {
    if (!drill) return;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    AgentReportsService.getActivityDetails(
      {
        from: drill.fromIso,
        to: drill.toIso,
        metric: drill.metric,
        agentId: drill.agentId || undefined,
        bucket: drill.bucket,
        granularity: drill.granularity,
        hour: drill.hour,
        day: drill.day,
        durationBucket: drill.durationBucket || undefined,
        page,
        limit,
      },
      ac.signal,
    )
      .then((res) => {
        if (ac.signal.aborted) return;
        setTotal(res.pagination.total);
        setItems((prev) => (page === 1 ? res.items : [...prev, ...res.items]));
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted || isAbortError(err)) return;
        setError((err as Error)?.message || t('webSales.agentReports.detailsLoadFailed'));
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [drill, page, t]);

  const openLead = (leadId: string | null) => {
    if (!leadId) return;
    window.open(`/dashboard/leads/${leadId}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <Modal
      opened={!!drill}
      onClose={onClose}
      title={
        <Stack gap={2}>
          <Text fw={700}>{drill?.title || t('webSales.agentReports.details')}</Text>
          <Text size="xs" c="dimmed">
            {t('webSales.agentReports.nItemsInCount', { n: total.toLocaleString() })}
          </Text>
        </Stack>
      }
      size="lg"
      centered
    >
      {error && (
        <Paper p="sm" mb="sm" withBorder>
          <Text c="danger" size="sm">
            {error}
          </Text>
        </Paper>
      )}
      {loading && items.length === 0 ? (
        <Center py="xl">
          <Loader size="sm" />
        </Center>
      ) : items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webSales.agentReports.noMatchingRows')}
        </Text>
      ) : (
        <ScrollArea.Autosize mah={480} type="hover">
          <Stack gap="xs">
            {items.map((item, idx) => (
              <Paper key={`${item.id || 'row'}-${idx}`} p="sm" withBorder radius="md">
                <Group justify="space-between" align="flex-start" wrap="nowrap">
                  <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
                    <Text size="sm" fw={600} lineClamp={1}>
                      {item.title}
                    </Text>
                    {item.subtitle && (
                      <Text size="xs" c="dimmed" lineClamp={3}>
                        {item.subtitle}
                      </Text>
                    )}
                    {(item.mediaUrl || item.storageKey) ? (
                      <CallRecordingPlayer
                        compact
                        mediaUrl={item.mediaUrl}
                        storageKey={item.storageKey}
                        fileName={item.fileName}
                        durationSeconds={item.durationSeconds}
                      />
                    ) : item.noRecordingReason ? (
                      <Text size="xs" c="caution.5" mt={4} style={{ lineHeight: 1.45 }}>
                        {t('webSales.agentReports.noRecordingReason', { reason: item.noRecordingReason })}
                      </Text>
                    ) : null}
                    {item.transcript ? (
                      <Box
                        mt={4}
                        p="xs"
                        style={{
                          borderRadius: 6,
                          background: 'var(--color-bg-subtle)',
                          border: '1px solid var(--color-border-default)',
                        }}
                      >
                        <Group gap={5} mb={3}>
                          <IconMicrophone size={13} style={{ opacity: 0.7 }} />
                          <Text size="xs" fw={600} c="dimmed">
                            {t('webSales.agentReports.transcriptLabel')}
                          </Text>
                        </Group>
                        <Text
                          size="xs"
                          c="dimmed"
                          style={{
                            whiteSpace: 'pre-wrap',
                            lineHeight: 1.45,
                            wordBreak: 'break-word',
                          }}
                        >
                          {item.transcript}
                        </Text>
                      </Box>
                    ) : null}
                    <Group gap="xs">
                      {item.leadId ? (
                        <Anchor
                          size="xs"
                          onClick={() => openLead(item.leadId)}
                        >
                          {item.leadName}
                        </Anchor>
                      ) : (
                        <Text size="xs" c="dimmed">
                          {item.leadName}
                        </Text>
                      )}
                      {item.agentName && (
                        <Text size="xs" c="dimmed">
                          · {item.agentName}
                        </Text>
                      )}
                    </Group>
                  </Stack>
                  <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                    {item.occurredAt
                      ? formatInTimeZone(item.occurredAt, 'DD MMM, hh:mm A', tz)
                      : ''}
                  </Text>
                </Group>
              </Paper>
            ))}
          </Stack>
        </ScrollArea.Autosize>
      )}
      {items.length < total && (
        <Center mt="md">
          <Button
            variant="light"
            size="xs"
            loading={loading}
            onClick={() => setPage((p) => p + 1)}
          >
            {t('webSales.agentReports.loadMore', { shown: items.length.toLocaleString(), total: total.toLocaleString() })}
          </Button>
        </Center>
      )}
    </Modal>
  );
}
