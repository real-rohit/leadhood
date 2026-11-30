'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Divider,
  Group,
  Loader,
  Modal,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
} from '@mantine/core';
import dayjs from 'dayjs';
import AgentHealthService, {
  CHECK_LABELS,
  type AgentHealthRow,
  type MobileDiagnostic,
} from '@/services/agent-health.service';
import { useT, type AppT } from '@/i18n/app';

function when(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = dayjs(iso);
  return d.isValid() ? d.format('D MMM, h:mm A') : '—';
}

function ago(t: AppT, iso: string | null | undefined) {
  if (!iso) return '';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(mins) || mins < 0) return '';
  if (mins < 1) return t('webSales.calls.justNow');
  if (mins < 60) return t('webSales.calls.minAgo', { n: mins });
  const h = Math.round(mins / 60);
  return h < 48 ? t('webSales.calls.hAgo', { n: h }) : t('webSales.calls.daysAgo', { n: Math.round(h / 24) });
}

const STATUS_COLOR = { pass: 'primary', fail: 'danger', unknown: 'neutral' } as const;

/** One-line, human summary of a phone report. */
function summarize(t: AppT, d: MobileDiagnostic): string {
  const p = d.payload || {};
  switch (d.kind) {
    case 'upload_complete':
      return t('webSales.calls.dxUploaded', { s: ((Number(p.totalMs) || 0) / 1000).toFixed(1) }) +
        (p.bytes ? ` · ${Math.round(Number(p.bytes) / 1024)} KB` : '') +
        (p.requestMs ? ` · ${t('webSales.calls.dxServer', { s: ((Number(p.requestMs) || 0) / 1000).toFixed(1) })}` : '');
    case 'queue_health': {
      const q = (p.queue || {}) as Record<string, number>;
      const parts = Object.entries(q).map(([k, v]) => `${k} ${v}`);
      return t('webSales.calls.dxQueue', { parts: parts.join(', ') || t('webSales.calls.dxEmpty'), n: String(p.callsWaiting ?? 0) });
    }
    case 'reconcile':
      return t('webSales.calls.dxReconcile', { due: String(p.due ?? 0), files: String(p.filesReturned ?? 0) });
    case 'call_feed':
      return t('webSales.calls.dxCallFeed', { n: String(p.rendered ?? 0) });
    case 'app_crash':
      return t(p.fatal ? 'webSales.calls.dxCrash' : 'webSales.calls.dxAppError', {
        error: `${p.type ? `${p.type}: ` : ''}${String(p.error ?? '')}`.slice(0, 160),
      });
    default:
      if (typeof p.error === 'string') return p.error;
      return JSON.stringify(p).slice(0, 160);
  }
}

function isProblem(d: MobileDiagnostic) {
  return d.kind.endsWith('_error') || d.kind === 'reconcile' || d.kind === 'app_crash';
}

export function AgentPhoneDetailModal({
  agent,
  minBuild,
  allowedVersionCodes,
  onClose,
}: {
  agent: AgentHealthRow | null;
  minBuild: number;
  allowedVersionCodes: number[];
  onClose: () => void;
}) {
  const { t } = useT();
  const [reports, setReports] = useState<MobileDiagnostic[] | null>(null);
  const [showScreenRefresh, setShowScreenRefresh] = useState(false);

  const agentId = agent?.userId ?? null;

  // Keyed on the id: the table polls every 30s and hands in a fresh object.
  useEffect(() => {
    if (!agentId) return;
    let cancelled = false;
    setReports(null);
    AgentHealthService.getDiagnostics(agentId)
      .then((res) => {
        if (!cancelled) setReports(res.items || []);
      })
      .catch(() => {
        if (!cancelled) setReports([]);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  const visibleReports = useMemo(
    () => (reports || []).filter((r) => showScreenRefresh || r.kind !== 'call_feed'),
    [reports, showScreenRefresh],
  );

  if (!agent) return null;
  const m = agent.meta;
  const build = m.buildNumber;
  const versionOk =
    build != null &&
    (allowedVersionCodes.length ? allowedVersionCodes.includes(build) : build >= minBuild);
  const failing = agent.checks.filter((c) => c.status === 'fail');

  return (
    <Modal opened={!!agent} onClose={onClose} title={agent.name} size="xl" centered>
      <Stack gap="md">
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
          <Info label={t('app.phone')} value={m.deviceLabel || '—'} sub={m.platform || undefined} />
          <Info
            label={t('webSales.calls.colInstalledApp')}
            value={build != null ? t('webSales.calls.buildN', { n: build }) : t('webSales.calls.notReported')}
            sub={m.appVersion || undefined}
            badge={
              build == null
                ? undefined
                : versionOk
                  ? { label: t('webSales.calls.allowed'), color: 'primary' }
                  : { label: t('webSales.calls.outdated'), color: 'danger' }
            }
          />
          <Info
            label={t('webSales.calls.appNow')}
            value={
              {
                active: t('webSales.calls.openOnScreen'),
                background: t('webSales.calls.inBackground'),
                away: t('webSales.calls.statusAway'),
                offline: t('webSales.calls.statusOffline'),
                unreported: t('webSales.calls.notReporting'),
              }[m.liveStatus]
            }
            sub={m.presenceAt ? t('webSales.calls.seenAgo', { ago: ago(t, m.presenceAt) }) : undefined}
          />
          <Info
            label={t('webSales.calls.lastCrmActivity')}
            value={when(m.lastActivityAt)}
            sub={m.lastActivityAt ? ago(t, m.lastActivityAt) : t('webSales.calls.noneIn3Days')}
          />
          <Info label={t('webSales.calls.lastHealthReport')} value={when(m.healthReportedAt)} sub={ago(t, m.healthReportedAt)} />
          <Info
            label={t('webSales.calls.defaultDialer')}
            value={m.defaultDialer ? m.defaultDialer.replace(/^com\./, '') : '—'}
          />
          <Info
            label={t('webSales.calls.healthGate')}
            value={m.skipDeviceHealthGate ? t('webSales.calls.skippedByOwner') : t('webSales.calls.enforced')}
          />
          <Info label={t('webSales.calls.overall')} value={agent.overall.toUpperCase()} sub={t('webSales.calls.nIssues', { n: failing.length })} />
        </SimpleGrid>

        <Divider label={t('webSales.calls.checks')} labelPosition="left" />
        <Table verticalSpacing={4}>
          <Table.Tbody>
            {agent.checks.map((c) => (
              <Table.Tr key={c.id}>
                <Table.Td w={110}>
                  <Badge size="xs" variant="light" color={STATUS_COLOR[c.status]}>
                    {c.status}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{CHECK_LABELS[c.id] || c.id}</Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {c.reason || ''}
                  </Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>

        <Divider label={t('webSales.calls.permissions')} labelPosition="left" />
        {m.permissions ? (
          <Group gap={6}>
            {Object.entries(m.permissions).map(([k, v]) => (
              <Badge key={k} size="sm" variant="light" color={v ? 'primary' : 'danger'}>
                {k} {v ? t('webSales.calls.on') : t('webSales.calls.off')}
              </Badge>
            ))}
          </Group>
        ) : (
          <Text size="sm" c="dimmed">
            {t('webSales.calls.notReportedByVersion')}
          </Text>
        )}

        <Divider label={t('webSales.calls.logsAndRecordings')} labelPosition="left" />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
          <Info label={t('webSales.calls.recordingsFolder')} value={m.folder || t('webSales.calls.notSet')} />
          <Info
            label={t('webSales.calls.autoUpload')}
            value={m.autoUpload == null ? t('webSales.calls.notReported') : m.autoUpload ? t('webSales.calls.on') : t('webSales.calls.off')}
          />
          <Info
            label={t('webSales.calls.lastCallLogSync')}
            value={when(m.journalSyncedAt)}
            sub={
              m.journalRowsSent == null
                ? t('webSales.calls.noSyncYet')
                : `${t('webSales.calls.nSent', { n: m.journalRowsSent })}${m.journalRowsDropped ? ` · ${t('webSales.calls.nDropped', { n: m.journalRowsDropped })}` : ''}${m.journalLastError ? ` · ${m.journalLastError}` : ''}`
            }
          />
          <Info
            label={t('webSales.calls.colLastRecordingScan')}
            value={when(m.recordingScannedAt)}
            sub={m.recordingFilesSeen == null ? t('webSales.calls.noScanYet') : t('webSales.calls.nFilesSeen', { n: m.recordingFilesSeen })}
          />
          <Info
            label={t('webSales.calls.uploadQueue')}
            value={t('webSales.calls.waitingFailed', { waiting: m.uploadsWaiting ?? 0, failed: m.uploadsFailed ?? 0 })}
            sub={m.unmatchedCount ? t('webSales.calls.nKeptOnPhone', { n: m.unmatchedCount }) : undefined}
          />
          <Info label={t('webSales.calls.lastRecordingUploaded')} value={when(m.lastUploadedAt)} sub={ago(t, m.lastUploadedAt)} />
        </SimpleGrid>

        <Divider
          label={
            <Group gap="xs">
              <span>{t('webSales.calls.recentPhoneReports')}</span>
              <Switch
                size="xs"
                checked={showScreenRefresh}
                onChange={(e) => setShowScreenRefresh(e.currentTarget.checked)}
                label={t('webSales.calls.showScreenRefreshes')}
              />
            </Group>
          }
          labelPosition="left"
        />
        {reports === null ? (
          <Loader size="sm" />
        ) : visibleReports.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSales.calls.noPhoneReports')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={560} mah={320}>
            <Table verticalSpacing={4} stickyHeader>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSales.calls.when')}</Table.Th>
                  <Table.Th>{t('webSales.calls.report')}</Table.Th>
                  <Table.Th>{t('webSales.calls.build')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {visibleReports.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td style={{ whiteSpace: 'nowrap' }}>
                      <Text size="xs">{when(r.payload?.at || r.createdAt)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c={isProblem(r) ? 'danger' : undefined}>
                        <Text span fw={600} size="xs">
                          {r.kind.replace(/_/g, ' ')}
                        </Text>{' '}
                        · {summarize(t, r)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{r.appBuild ?? '—'}</Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>
    </Modal>
  );
}

function Info({
  label,
  value,
  sub,
  badge,
}: {
  label: string;
  value: string;
  sub?: string;
  badge?: { label: string; color: string };
}) {
  return (
    <div style={{ minWidth: 0 }}>
      <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
        {label}
      </Text>
      <Group gap={6} wrap="nowrap">
        <Text size="sm" fw={600} style={{ wordBreak: 'break-word' }}>
          {value}
        </Text>
        {badge ? (
          <Badge size="xs" variant="light" color={badge.color}>
            {badge.label}
          </Badge>
        ) : null}
      </Group>
      {sub ? (
        <Text size="xs" c="dimmed">
          {sub}
        </Text>
      ) : null}
    </div>
  );
}
