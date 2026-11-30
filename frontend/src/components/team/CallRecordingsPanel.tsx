'use client';

/**
 * Call recordings list (the old Call Report page): recordings imported from the team's phones and
 * recordings posted in WhatsApp groups. Totals, per agent, and the list with audio + transcript.
 * Team → Calls shows it to agents (their own recordings); owners get it merged into the call list.
 */
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  Pagination,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { IconChevronDown, IconChevronUp, IconExternalLink, IconSearch } from '@tabler/icons-react';
import { CallRecordingPlayer } from '@/components/calls/CallRecordingPlayer';
import CallReportService, { type CallRecordingRow } from '@/services/call-report.service';
import { useT } from '@/i18n/app';
import { GROUP_STATUS } from './CallRecordingsMerge';
import { dayKey as pickerDayKey, type TeamFilterState } from './teamRange';

const PAGE_SIZE = 50;

function fmtDuration(sec: number | null | undefined): string {
  if (!sec) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h}h ${m}m`;
  return m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function CallRecordingsPanel({ filters, refreshToken = 0 }: { filters: TeamFilterState; refreshToken?: number }) {
  const { t } = useT();
  const router = useRouter();
  const from = pickerDayKey(filters.from);
  const to = pickerDayKey(filters.to);
  const [source, setSource] = useState('all');
  const [agent, setAgent] = useState<string | null>(filters.agentId ? `user:${filters.agentId}` : null);
  const [search, setSearch] = useState('');
  useEffect(() => {
    setAgent(filters.agentId ? `user:${filters.agentId}` : null);
  }, [filters.agentId]);
  const [page, setPage] = useState(1);
  useEffect(() => {
    setPage(1);
  }, [from, to, filters.agentId]);
  const [open, setOpen] = useState<string | null>(null);

  const params = useMemo(
    () => ({
      from,
      to,
      source: source === 'all' ? undefined : source,
      agent: agent || undefined,
      search: search.trim() || undefined,
      page,
      limit: PAGE_SIZE,
    }),
    [from, to, source, agent, search, page],
  );
  const { data, isLoading, error } = useQuery({
    queryKey: ['call-recordings-report', params, refreshToken],
    queryFn: () => CallReportService.recordings(params),
    placeholderData: (prev) => prev,
  });

  const totals = data?.totals;
  const pages = data ? Math.max(1, Math.ceil(data.pagination.total / PAGE_SIZE)) : 1;

  return (
    <Stack gap="md">
      {/* Filters */}
      <Paper withBorder p="sm" radius="md">
        <Group gap="sm" wrap="wrap" align="flex-end">
          <SegmentedControl
            value={source}
            onChange={(v) => {
              setSource(v);
              setPage(1);
            }}
            data={[
              { value: 'all', label: t('app.all') },
              { value: 'phone', label: t('app.phone') },
              { value: 'whatsapp_group', label: t('webSales.callReport.waGroup') },
            ]}
          />
          <Select
            size="xs"
            label={t('webSales.callReport.agent')}
            placeholder={t('webSales.callReport.allAgents')}
            clearable
            searchable
            data={(data?.agents || []).map((a) => ({ value: a.key, label: a.name }))}
            value={agent}
            onChange={(v) => {
              setAgent(v);
              setPage(1);
            }}
            w={200}
          />
          <TextInput
            size="xs"
            label={t('app.search')}
            placeholder={t('webSales.callReport.searchHint')}
            leftSection={<IconSearch size={14} />}
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
            w={220}
          />
        </Group>
      </Paper>

      {error ? (
        <Alert color="danger" variant="light">
          {t('webSales.callReport.loadFailed', { reason: (error as Error).message })}
        </Alert>
      ) : null}

      {/* Totals */}
      <SimpleGrid cols={{ base: 2, sm: 4, lg: 8 }} spacing="sm">
        {(
          [
            [t('webSales.callReport.recordings'), totals?.recordings],
            [t('webSales.callReport.fromPhoneApp'), totals?.phone, t('webSales.callReport.fromPhoneAppHint')],
            [
              t('webSales.callReport.fromGroup'),
              totals?.fromGroup,
              totals ? t('webSales.callReport.fromGroupHint', { attached: totals.groupAttached ?? 0, only: totals.groupOnly ?? 0 }) : undefined,
            ],
            [t('webSales.callReport.groupPending'), totals?.groupPending, t('webSales.callReport.groupPendingHint')],
            [t('webSales.callReport.both'), totals?.groupDuplicates, t('webSales.callReport.bothHint')],
            [t('webSales.callReport.totalTalk'), totals ? fmtDuration(totals.talkSeconds) : undefined],
            [t('webSales.callReport.agents'), totals?.agents],
            [t('webSales.callReport.transcriptReady'), totals?.withTranscript],
          ] as Array<[string, number | string | undefined, string?]>
        ).map(([label, value, hint]) => (
          <Card key={label} withBorder padding="sm" radius="md">
            <Text size="xs" c="dimmed">
              {label}
            </Text>
            <Text fw={700} size="xl">
              {isLoading ? <Loader size="xs" /> : (value ?? '—')}
            </Text>
            {hint && !isLoading ? (
              <Text size="xs" c="dimmed" lineClamp={2}>
                {hint}
              </Text>
            ) : null}
          </Card>
        ))}
      </SimpleGrid>

      {/* Per agent */}
      <Card withBorder radius="md" padding="sm">
        <Text fw={600} mb="xs">
          {t('webSales.callReport.agentWise')}
        </Text>
        <ScrollArea>
          <Table striped highlightOnHover verticalSpacing="xs" miw={780}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webSales.callReport.agent')}</Table.Th>
                <Table.Th ta="right">{t('webSales.callReport.recordings')}</Table.Th>
                <Table.Th ta="right">{t('webSales.callReport.phoneApp')}</Table.Th>
                <Table.Th ta="right">{t('webSales.callReport.fromGroupShort')}</Table.Th>
                <Table.Th ta="right">{t('webSales.callReport.groupPendingShort')}</Table.Th>
                <Table.Th ta="right">{t('webSales.callReport.bothShort')}</Table.Th>
                <Table.Th ta="right">{t('webSales.callReport.talkTime')}</Table.Th>
                <Table.Th ta="right">{t('webSales.callReport.avgCall')}</Table.Th>
                <Table.Th>{t('webSales.callReport.lastRecording')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(data?.byAgent || []).map((a) => (
                <Table.Tr
                  key={a.agentKey}
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    setAgent(agent === a.agentKey ? null : a.agentKey);
                    setPage(1);
                  }}
                  bg={agent === a.agentKey ? 'var(--mantine-color-primary-light)' : undefined}
                >
                  <Table.Td fw={500}>{a.agentName}</Table.Td>
                  <Table.Td ta="right">{a.recordings}</Table.Td>
                  <Table.Td ta="right">{a.phone}</Table.Td>
                  <Table.Td ta="right" c={(a.fromGroup ?? 0) > 0 ? 'caution' : undefined} fw={(a.fromGroup ?? 0) > 0 ? 600 : undefined}>
                    {a.fromGroup ?? 0}
                  </Table.Td>
                  <Table.Td ta="right">{a.groupPending ?? 0}</Table.Td>
                  <Table.Td ta="right">{a.groupDuplicates ?? 0}</Table.Td>
                  <Table.Td ta="right">{fmtDuration(a.talkSeconds)}</Table.Td>
                  <Table.Td ta="right">{fmtDuration(a.recordings ? Math.round(a.talkSeconds / a.recordings) : 0)}</Table.Td>
                  <Table.Td>{fmtTime(a.lastAt)}</Table.Td>
                </Table.Tr>
              ))}
              {!isLoading && !data?.byAgent.length && (
                <Table.Tr>
                  <Table.Td colSpan={9}>
                    <Text size="sm" c="dimmed" ta="center" py="md">
                      {t('webSales.callReport.empty')}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Card>

      {/* Recordings */}
      <Card withBorder radius="md" padding="sm">
        <Group justify="space-between" mb="xs">
          <Text fw={600}>{t('webSales.callReport.recordings')}</Text>
          <Text size="xs" c="dimmed">
            {data ? t('webSales.callReport.nRecordings', { n: data.pagination.total }) : ''}
          </Text>
        </Group>
        <ScrollArea>
          <Table verticalSpacing="xs" miw={760}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('app.time')}</Table.Th>
                <Table.Th>{t('webSales.callReport.agent')}</Table.Th>
                <Table.Th>{t('webSales.callReport.customer')}</Table.Th>
                <Table.Th>{t('webSales.callReport.source')}</Table.Th>
                <Table.Th ta="right">{t('webSales.callReport.duration')}</Table.Th>
                <Table.Th>{t('webSales.callReport.recording')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(data?.items || []).map((r) => (
                <RecordingRow
                  key={r.id}
                  row={r}
                  open={open === r.id}
                  onToggle={() => setOpen(open === r.id ? null : r.id)}
                  onOpen={() => {
                    if (r.leadId) router.push(`/dashboard/leads/${r.leadId}`);
                    else if (r.conversationId) router.push(`/dashboard/inbox?conversationId=${r.conversationId}`);
                    else if (r.formId) router.push(`/dashboard/operations/forms/${r.formId}`);
                  }}
                />
              ))}
              {isLoading && (
                <Table.Tr>
                  <Table.Td colSpan={7}>
                    <Group justify="center" py="lg">
                      <Loader size="sm" />
                    </Group>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </ScrollArea>
        {pages > 1 && (
          <Group justify="center" mt="sm">
            <Pagination total={pages} value={page} onChange={setPage} size="sm" />
          </Group>
        )}
      </Card>
    </Stack>
  );
}

function RecordingRow({
  row,
  open,
  onToggle,
  onOpen,
}: {
  row: CallRecordingRow;
  open: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const { t } = useT();
  const canOpen = !!(row.leadId || row.conversationId || row.formId);
  return (
    <Fragment>
      <Table.Tr>
        <Table.Td style={{ whiteSpace: 'nowrap' }}>{fmtTime(row.at)}</Table.Td>
        <Table.Td>{row.agentName}</Table.Td>
        <Table.Td>
          <Text size="sm">{row.customerName || '—'}</Text>
          {row.customerPhone && (
            <Text size="xs" c="dimmed">
              {row.customerPhone}
            </Text>
          )}
        </Table.Td>
        <Table.Td>
          <Tooltip
            label={[row.groupName, row.groupError].filter(Boolean).join(' — ')}
            disabled={!row.groupName && !row.groupError}
            withArrow
            multiline
            maw={320}
          >
            <Badge
              variant="light"
              color={row.source === 'phone' ? 'info' : row.groupStatus && GROUP_STATUS[row.groupStatus]?.pending ? 'caution' : 'primary'}
              radius="sm"
              style={{ textTransform: 'none' }}
            >
              {row.source === 'phone'
                ? t('webSales.callReport.phoneApp')
                : `${t('webSales.callReport.group')} · ${GROUP_STATUS[row.groupStatus || ''] ? t(GROUP_STATUS[row.groupStatus || ''].label) : t('webSales.callReport.recordingWord')}`}
            </Badge>
          </Tooltip>
        </Table.Td>
        <Table.Td ta="right">{fmtDuration(row.durationSeconds)}</Table.Td>
        <Table.Td miw={240}>
          {row.storageKey ? (
            <CallRecordingPlayer storageKey={row.storageKey} fileName={row.fileName} durationSeconds={row.durationSeconds} compact />
          ) : (
            <Text size="xs" c="dimmed">
              {t('webSales.callReport.noAudio')}
            </Text>
          )}
        </Table.Td>
        <Table.Td style={{ whiteSpace: 'nowrap' }}>
          <Group gap={4} wrap="nowrap">
            <Button
              size="compact-xs"
              variant="subtle"
              onClick={onToggle}
              disabled={!row.transcript}
              rightSection={open ? <IconChevronUp size={12} /> : <IconChevronDown size={12} />}
            >
              {t('webSales.callReport.transcript')}
            </Button>
            {canOpen && (
              <Tooltip label={row.leadId ? t('webSales.callReport.openLead') : row.conversationId ? t('webSales.callReport.openChat') : t('webSales.callReport.openForm')} withArrow>
                <ActionIcon size="sm" variant="subtle" onClick={onOpen} aria-label={t('app.open')}>
                  <IconExternalLink size={14} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
        </Table.Td>
      </Table.Tr>
      {open && row.transcript && (
        <Table.Tr>
          <Table.Td colSpan={7}>
            <Box p="sm" bg="var(--color-bg-subtle)" style={{ borderRadius: 8, whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.55 }}>
              {row.transcript}
            </Box>
          </Table.Td>
        </Table.Tr>
      )}
    </Fragment>
  );
}
