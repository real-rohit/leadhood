'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { IconCheck, IconFlag, IconRefresh, IconX } from '@tabler/icons-react';
import AgentReportsService, {
  type CallGapReport,
  type CallGapReportStatus,
} from '@/services/agent-reports.service';
import { isAbortError } from '@/utils/api';
import { formatInTimeZone } from '@/utils/reporting-timezone';
import { useT, type AppT } from '@/i18n/app';

const agentReasonLabels = (t: AppT): Record<string, string> => ({
  recording_not_attached: t('webSales.agentReports.gapNotAttached'),
  wrong_match: t('webSales.agentReports.gapWrongMatch'),
  no_recording_on_phone: t('webSales.agentReports.gapNoRecording'),
  duplicate: t('webSales.agentReports.gapDuplicate'),
});

/**
 * Agent-reported call capture problems. Agents flag these from the phone log,
 * so this is where an owner confirms the fix or dismisses the report.
 */
export function CallGapReports({ canResolve }: { canResolve: boolean }) {
  const { t } = useT();
  const [status, setStatus] = useState<CallGapReportStatus>('open');
  const [rows, setRows] = useState<CallGapReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const data = await AgentReportsService.getCallGapReports(
          { status, limit: 100 },
          signal,
        );
        setRows(Array.isArray(data) ? data : []);
      } catch (err) {
        if (isAbortError(err)) return;
        setError(t('webSales.agentReports.gapLoadFailed'));
      } finally {
        setLoading(false);
      }
    },
    [status, t],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const resolve = async (row: CallGapReport, next: CallGapReportStatus) => {
    setBusyId(row.id);
    try {
      await AgentReportsService.resolveCallGapReport(row.id, {
        status: next,
        resolutionNote: notes[row.id],
      });
      setRows((prev) => prev.filter((r) => r.id !== row.id));
      setNotes((prev) => {
        const copy = { ...prev };
        delete copy[row.id];
        return copy;
      });
    } catch {
      setError(t('webSales.agentReports.gapUpdateFailed'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between" mb="xs" wrap="wrap">
        <Group gap="xs" wrap="nowrap">
          <IconFlag size={16} />
          <Text size="xs" fw={700} c="dimmed" tt="uppercase">
            {t('webSales.agentReports.gapTitle')}
          </Text>
          {status === 'open' && rows.length > 0 ? (
            <Badge color="warning" variant="light" size="sm">
              {t('webSales.agentReports.nOpen', { n: rows.length })}
            </Badge>
          ) : null}
        </Group>
        <Group gap="xs" wrap="nowrap">
          <SegmentedControl
            size="xs"
            value={status}
            onChange={(v) => setStatus(v as CallGapReportStatus)}
            data={[
              { value: 'open', label: t('webSales.agentReports.statusOpen') },
              { value: 'resolved', label: t('webSales.agentReports.statusResolved') },
              { value: 'dismissed', label: t('webSales.agentReports.statusDismissed') },
            ]}
          />
          <Tooltip label={t('app.refresh')}>
            <ActionIcon variant="subtle" onClick={() => void load()}>
              <IconRefresh size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>

      <Text size="sm" c="dimmed" mb="sm">
        {t('webSales.agentReports.gapIntro')}
      </Text>

      {loading ? (
        <Center py="lg">
          <Loader size="sm" />
        </Center>
      ) : error ? (
        <Text size="sm" c="danger">
          {error}
        </Text>
      ) : rows.length === 0 ? (
        <Text size="sm" c="dimmed">
          {status === 'open'
            ? t('webSales.agentReports.gapNoOpen')
            : status === 'resolved'
              ? t('webSales.agentReports.gapNoResolved')
              : t('webSales.agentReports.gapNoDismissed')}
        </Text>
      ) : (
        <Stack gap="xs">
          {rows.map((row) => (
            <Card key={row.id} withBorder radius="sm" p="sm">
              <Group justify="space-between" wrap="wrap" align="flex-start">
                <div style={{ flex: 1, minWidth: 240 }}>
                  <Text size="sm" fw={600}>
                    {agentReasonLabels(t)[row.agentReason || ''] ||
                      row.agentReason ||
                      t('webSales.agentReports.reported')}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {[
                      row.agentName || t('webSales.agentReports.colAgent'),
                      row.phone || t('webSales.agentReports.numberNotDetected'),
                      row.direction,
                      row.calledAt
                        ? formatInTimeZone(row.calledAt, 'DD MMM, HH:mm')
                        : null,
                      row.fileName,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  {row.reportNote ? (
                    <Text size="sm" mt={4} style={{ whiteSpace: 'pre-wrap' }}>
                      “{row.reportNote}”
                    </Text>
                  ) : null}
                  <Group gap="xs" mt={4}>
                    {row.matchMethod ? (
                      <Badge size="xs" variant="light" color="neutral">
                        {t('webSales.agentReports.matchedBy', { method: row.matchMethod })}
                      </Badge>
                    ) : null}
                    {row.matchAmbiguous ? (
                      <Badge size="xs" variant="light" color="warning">
                        {t('webSales.agentReports.sharedNumber')}
                      </Badge>
                    ) : null}
                  </Group>
                  {row.resolutionNote ? (
                    <Text size="xs" c="dimmed" mt={4}>
                      {row.resolvedByName || t('webSales.agentReports.manager')}: {row.resolutionNote}
                    </Text>
                  ) : null}
                </div>
                {canResolve && status === 'open' ? (
                  <Stack gap={6} style={{ minWidth: 240 }}>
                    <TextInput
                      size="xs"
                      placeholder={t('webSales.agentReports.whatDidYouDo')}
                      value={notes[row.id] ?? ''}
                      onChange={(e) =>
                        setNotes((prev) => ({
                          ...prev,
                          [row.id]: e.currentTarget.value,
                        }))
                      }
                    />
                    <Group gap="xs" wrap="nowrap">
                      <Button
                        size="xs"
                        leftSection={<IconCheck size={14} />}
                        loading={busyId === row.id}
                        onClick={() => void resolve(row, 'resolved')}
                      >
                        {t('webSales.agentReports.statusResolved')}
                      </Button>
                      <Button
                        size="xs"
                        variant="light"
                        color="neutral"
                        leftSection={<IconX size={14} />}
                        loading={busyId === row.id}
                        onClick={() => void resolve(row, 'dismissed')}
                      >
                        {t('webSales.agentReports.dismiss')}
                      </Button>
                    </Group>
                  </Stack>
                ) : canResolve ? (
                  <Button
                    size="xs"
                    variant="subtle"
                    loading={busyId === row.id}
                    onClick={() => void resolve(row, 'open')}
                  >
                    {t('webSales.agentReports.reopen')}
                  </Button>
                ) : null}
              </Group>
            </Card>
          ))}
        </Stack>
      )}
    </Card>
  );
}

export default CallGapReports;
