'use client';

/**
 * Call Report recordings (phone app + WhatsApp group) merged into the Team → Calls list.
 * A call log row carries its recording's note id; the recordings report lists every recording note
 * (`phone:<noteId>`) plus WhatsApp group recordings that are not on a call yet (`group:<id>`).
 * So a call's audio source is known, and recordings with no call row are added to the agent's list.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ActionIcon, Badge, Box, Button, Card, Group, Loader, Paper, SimpleGrid, Stack, Text, Tooltip } from '@mantine/core';
import { IconChevronDown, IconChevronUp, IconExternalLink } from '@tabler/icons-react';
import { CallRecordingPlayer } from '@/components/calls/CallRecordingPlayer';
import CallReportService, { type CallRecordingRow, type CallRecordingsReport } from '@/services/call-report.service';
import type { CallLogItem } from '@/services/calls.service';
import { formatCallDuration } from '@/services/calls.service';
import { useT, type AppKey } from '@/i18n/app';
import { dayKey, type TeamFilterState } from './teamRange';

/** Where a call's audio came from. */
export type RecordingSource = 'phone' | 'whatsapp_group' | 'both';
export type SourceFilter = 'all' | RecordingSource;

/** WhatsApp group recording states (group_call_recordings.status). */
export const GROUP_STATUS: Record<string, { label: AppKey; pending?: boolean }> = {
  attached: { label: 'webSales.callReport.gsAttached' },
  saved: { label: 'webSales.callReport.gsSaved' },
  waiting: { label: 'webSales.callReport.gsWaiting', pending: true },
  needs_number: { label: 'webSales.callReport.gsNeedsNumber', pending: true },
  no_agent: { label: 'webSales.callReport.gsNoAgent', pending: true },
  no_lead: { label: 'webSales.callReport.gsNoLead', pending: true },
  failed: { label: 'webSales.callReport.gsFailed', pending: true },
};

const PAGE = 200;
const MAX_PAGES = 10;

export type MergedRecordings = {
  report: CallRecordingsReport | null;
  items: CallRecordingRow[];
  /** Recording rows by the call-log note id. */
  byNote: Map<string, CallRecordingRow>;
};

/** Every recording in the range (all pages), for the agent filter and the list search. */
export function useCallRecordings(filters: TeamFilterState, search: string, refreshToken: number, enabled = true) {
  const from = dayKey(filters.from);
  const to = dayKey(filters.to);
  const agent = filters.agentId ? `user:${filters.agentId}` : undefined;
  return useQuery<MergedRecordings>({
    queryKey: ['call-recordings-report', 'all', from, to, agent ?? null, search, refreshToken],
    enabled,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const items: CallRecordingRow[] = [];
      let report: CallRecordingsReport | null = null;
      for (let page = 1; page <= MAX_PAGES; page++) {
        const data = await CallReportService.recordings({ from, to, agent, search: search || undefined, page, limit: PAGE });
        if (!report) report = data;
        items.push(...data.items);
        if (items.length >= data.pagination.total || !data.items.length) break;
      }
      const byNote = new Map<string, CallRecordingRow>();
      for (const r of items) if (r.id.startsWith('phone:')) byNote.set(r.id.slice(6), r);
      return { report, items, byNote };
    },
  });
}

/** A logged call's audio source: phone app, WhatsApp group (the phone missed it) → both, or none. */
export function recordingSourceOfCall(call: CallLogItem, byNote: Map<string, CallRecordingRow> | undefined): RecordingSource | null {
  const rec = call.noteId ? byNote?.get(call.noteId) : undefined;
  if (rec?.source === 'whatsapp_group') return 'both';
  if (call.hasRecording || rec) return 'phone';
  return null;
}

/** Recordings that are not on any listed call, grouped by agent id (`user:` keys stripped). */
export function extraRecordingsByAgent(items: CallRecordingRow[], calls: CallLogItem[]): Map<string, CallRecordingRow[]> {
  const noteIds = new Set(calls.map((c) => c.noteId).filter(Boolean) as string[]);
  const out = new Map<string, CallRecordingRow[]>();
  for (const r of items) {
    if (r.id.startsWith('phone:') && noteIds.has(r.id.slice(6))) continue;
    const key = r.agentKey.startsWith('user:') ? r.agentKey.slice(5) : r.agentKey;
    const list = out.get(key) ?? [];
    list.push(r);
    out.set(key, list);
  }
  return out;
}

export function rowSource(r: CallRecordingRow): RecordingSource {
  return r.source === 'whatsapp_group' ? 'whatsapp_group' : 'phone';
}

export function matchesSource(source: RecordingSource | null, filter: SourceFilter): boolean {
  if (filter === 'all') return true;
  return source === filter;
}

export function SourceBadge({ source, row }: { source: RecordingSource | null; row?: CallRecordingRow }) {
  const { t } = useT();
  if (!source) return null;
  const status = row?.groupStatus ? GROUP_STATUS[row.groupStatus] : undefined;
  const label =
    source === 'both'
      ? t('webSales.callReport.both')
      : source === 'phone'
        ? t('webTeamApp.fromPhone')
        : `${t('webTeamApp.fromGroup')}${status ? ` · ${t(status.label)}` : ''}`;
  const tip = [row?.groupName, row?.groupError].filter(Boolean).join(' — ');
  return (
    <Tooltip label={tip} disabled={!tip} withArrow multiline maw={320}>
      <Badge
        size="sm"
        radius="sm"
        variant="light"
        color={source === 'phone' ? 'info' : status?.pending ? 'caution' : 'primary'}
        style={{ textTransform: 'none' }}
        data-testid={`source-${source}`}
      >
        {label}
      </Badge>
    </Tooltip>
  );
}

/** The Call Report totals, as one row of cards above the call list. */
export function RecordingTotals({ report, loading }: { report: CallRecordingsReport | null | undefined; loading: boolean }) {
  const { t } = useT();
  const totals = report?.totals;
  const cards: Array<[string, number | string | undefined, string?]> = [
    [t('webSales.callReport.recordings'), totals?.recordings],
    [t('webSales.callReport.fromPhoneApp'), totals?.phone, t('webSales.callReport.fromPhoneAppHint')],
    [
      t('webSales.callReport.fromGroup'),
      totals?.fromGroup,
      totals ? t('webSales.callReport.fromGroupHint', { attached: totals.groupAttached ?? 0, only: totals.groupOnly ?? 0 }) : undefined,
    ],
    [t('webSales.callReport.groupPending'), totals?.groupPending, t('webSales.callReport.groupPendingHint')],
    [t('webSales.callReport.both'), totals?.groupDuplicates, t('webSales.callReport.bothHint')],
    [t('webSales.callReport.transcriptReady'), totals?.withTranscript],
  ];
  return (
    <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="sm" data-testid="recording-totals">
      {cards.map(([label, value, hint]) => (
        <Card key={label} withBorder padding="sm" radius="md">
          <Text size="xs" c="dimmed">
            {label}
          </Text>
          <Text fw={700} size="xl">
            {loading && !report ? <Loader size="xs" /> : (value ?? '—')}
          </Text>
          {hint && report ? (
            <Text size="xs" c="dimmed" lineClamp={2}>
              {hint}
            </Text>
          ) : null}
        </Card>
      ))}
    </SimpleGrid>
  );
}

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** A recording with no call row (WhatsApp group recording, or a phone recording outside the call list). */
export function RecordingItem({ row }: { row: CallRecordingRow }) {
  const { t } = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const canOpen = !!(row.leadId || row.conversationId || row.formId);
  const go = () => {
    if (row.leadId) router.push(`/dashboard/leads/${row.leadId}`);
    else if (row.conversationId) router.push(`/dashboard/inbox?conversationId=${row.conversationId}`);
    else if (row.formId) router.push(`/dashboard/operations/forms/${row.formId}`);
  };
  return (
    <Paper withBorder radius="md" p="sm" data-testid={`recording-${row.id}`}>
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
          <Group gap="xs" wrap="wrap">
            <Text size="sm" fw={700} lineClamp={1}>
              {row.customerName || row.customerPhone || '—'}
            </Text>
            <Text size="xs" c="dimmed">
              {fmtTime(row.at)}
            </Text>
            <SourceBadge source={rowSource(row)} row={row} />
            <Text size="xs" c="dimmed">
              {formatCallDuration(row.durationSeconds)}
            </Text>
          </Group>
          {row.customerName && row.customerPhone ? (
            <Text size="xs" c="dimmed">
              {row.customerPhone}
            </Text>
          ) : null}
          {row.storageKey ? (
            <Box maw={480}>
              <CallRecordingPlayer storageKey={row.storageKey} fileName={row.fileName} durationSeconds={row.durationSeconds} compact />
            </Box>
          ) : (
            <Text size="xs" c="dimmed">
              {t('webSales.callReport.noAudio')}
            </Text>
          )}
        </Stack>
        <Group gap={4} wrap="nowrap">
          <Button
            size="compact-xs"
            variant="subtle"
            onClick={() => setOpen((v) => !v)}
            disabled={!row.transcript}
            rightSection={open ? <IconChevronUp size={12} /> : <IconChevronDown size={12} />}
          >
            {t('webSales.callReport.transcript')}
          </Button>
          {canOpen && (
            <Tooltip
              label={row.leadId ? t('webSales.callReport.openLead') : row.conversationId ? t('webSales.callReport.openChat') : t('webSales.callReport.openForm')}
              withArrow
            >
              <ActionIcon size="sm" variant="subtle" onClick={go} aria-label={t('app.open')}>
                <IconExternalLink size={14} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </Group>
      {open && row.transcript ? (
        <Box mt="sm" p="sm" bg="var(--color-bg-subtle)" style={{ borderRadius: 8, whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.55 }}>
          {row.transcript}
        </Box>
      ) : null}
    </Paper>
  );
}

