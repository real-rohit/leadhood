'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Card, Group, Loader, Table, Text } from '@mantine/core';
import dayjs from 'dayjs';
import AgentHealthService, {
  AgentHealthRow,
} from '@/services/agent-health.service';
import { AgentPhoneDetailModal } from './AgentPhoneDetailModal';
import { getSocket, onSocketReconnect } from '@/utils/socket';
import { useT, type AppT } from '@/i18n/app';

function statusBadge(status: AgentHealthRow['meta']['liveStatus'], t: AppT) {
  if (status === 'active') return { label: t('webSales.calls.statusActive'), color: 'primary' };
  if (status === 'background') return { label: t('webSales.calls.statusBackground'), color: 'caution' };
  if (status === 'away') return { label: t('webSales.calls.statusAway'), color: 'neutral' };
  if (status === 'offline') return { label: t('webSales.calls.statusOffline'), color: 'danger' };
  return { label: t('webSales.calls.statusNotReporting'), color: 'neutral' };
}

/** Table badges keep their whole word: a squeezed column cut "Phone not reporting" to "PHONE NOT REP…". */
const FULL_BADGE = {
  root: { maxWidth: 'none', flexShrink: 0, overflow: 'visible' },
  label: { overflow: 'visible' },
} as const;

function when(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = dayjs(iso);
  return d.isValid() ? d.format('D MMM, h:mm A') : '—';
}

export function LiveAgentSync() {
  const { t } = useT();
  const [agents, setAgents] = useState<AgentHealthRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [minBuild, setMinBuild] = useState(0);
  const [allowedCodes, setAllowedCodes] = useState<number[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await AgentHealthService.getHealth();
      setAgents(data.agents || []);
      setUpdatedAt(data.generatedAt);
      setMinBuild(data.minMobileBuildNumber || 0);
      setAllowedCodes(data.allowedVersionCodes || []);
    } catch {
      /* Keep the last good snapshot. A failed poll is not zero calls. */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // Calls/recordings push `call:updated`; phone health reports have no
    // event, so a slow check runs only while this tab is visible.
    const socket = getSocket();
    let debounce: number | undefined;
    const soon = () => {
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => void load(), 5_000);
    };
    socket.on('call:updated', soon);
    const offReconnect = onSocketReconnect(soon);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 60_000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(debounce);
      socket.off('call:updated', soon);
      offReconnect();
    };
  }, [load]);

  const versionOk = (build: number | null) =>
    build != null && (allowedCodes.length ? allowedCodes.includes(build) : build >= minBuild);
  const openAgent = agents.find((a) => a.userId === openId) || null;

  return (
    <Card withBorder radius="md" padding="md">
      <Group justify="space-between" mb="xs">
        <div>
          <Text size="sm" fw={700} tt="uppercase" c="dimmed">
            {t('webSales.calls.livePhoneSync')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webSales.calls.livePhoneSyncHint')}
          </Text>
        </div>
        {loading && agents.length === 0 ? <Loader size="xs" /> : null}
      </Group>
      {updatedAt ? (
        <Text size="xs" c="dimmed" mb="sm">
          {t('webSales.calls.refreshedAt', { time: dayjs(updatedAt).format('h:mm:ss A') })}
        </Text>
      ) : null}
      {agents.length === 0 && !loading ? (
        <Text size="sm" c="dimmed">
          {t('webSales.calls.noAgentsToTrack')}
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={1080}>
          <Table verticalSpacing="xs" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webSales.calls.colAgent')}</Table.Th>
                <Table.Th>{t('webSales.calls.colPhoneModel')}</Table.Th>
                <Table.Th>{t('webSales.calls.colInstalledApp')}</Table.Th>
                <Table.Th>{t('webSales.calls.colStatusNow')}</Table.Th>
                <Table.Th>{t('webSales.calls.colLastActive')}</Table.Th>
                <Table.Th>{t('webSales.calls.colLastLogFetch')}</Table.Th>
                <Table.Th>{t('webSales.calls.colLastRecordingScan')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {agents.map((agent) => {
                const m = agent.meta;
                const badge = statusBadge(m.liveStatus, t);
                const sent = m.journalRowsSent;
                const dropped = m.journalRowsDropped;
                const issues = agent.checks.filter((c) => c.status === 'fail').length;
                return (
                  <Table.Tr
                    key={agent.userId}
                    onClick={() => setOpenId(agent.userId)}
                    style={{ cursor: 'pointer' }}
                  >
                    <Table.Td>
                      <Text size="sm" fw={600}>
                        {agent.name}
                      </Text>
                      {issues ? (
                        <Badge size="xs" variant="light" styles={FULL_BADGE} color="danger">
                          {t('webSales.calls.nIssues', { n: issues })}
                        </Badge>
                      ) : (
                        <Badge size="xs" variant="light" styles={FULL_BADGE} color="primary">
                          {t('webSales.calls.allChecksOk')}
                        </Badge>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{m.deviceLabel || '—'}</Text>
                    </Table.Td>
                    <Table.Td>
                      {m.buildNumber == null ? (
                        <Text size="sm" c="dimmed">
                          {t('webSales.calls.notReported')}
                        </Text>
                      ) : (
                        <Group gap={6} wrap="nowrap">
                          <Text size="sm" style={{ whiteSpace: 'nowrap' }}>
                            {t('webSales.calls.buildN', { n: m.buildNumber })}
                          </Text>
                          {versionOk(m.buildNumber) ? null : (
                            <Badge size="xs" variant="light" styles={FULL_BADGE} color="danger">
                              {t('webSales.calls.outdated')}
                            </Badge>
                          )}
                        </Group>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Badge size="sm" variant="light" styles={FULL_BADGE} color={badge.color}>
                        {badge.label}
                      </Badge>
                      {m.presenceAt ? (
                        <Text size="xs" c="dimmed">
                          {when(m.presenceAt)}
                        </Text>
                      ) : null}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{when(m.lastActivityAt)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{when(m.journalSyncedAt)}</Text>
                      <Text size="xs" c="dimmed">
                        {sent == null
                          ? t('webSales.calls.noLogSyncYet')
                          : `${t('webSales.calls.nSent', { n: sent })}${dropped ? ` · ${t('webSales.calls.nDumpDropped', { n: dropped })}` : ''}`}
                        {m.journalLastError ? ` · ${m.journalLastError}` : ''}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{when(m.recordingScannedAt)}</Text>
                      <Text size="xs" c="dimmed">
                        {m.recordingFilesSeen == null
                          ? t('webSales.calls.noScanYet')
                          : t('webSales.calls.scanSummary', { seen: m.recordingFilesSeen, waiting: m.uploadsWaiting ?? 0, failed: m.uploadsFailed ?? 0 })}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <AgentPhoneDetailModal
        agent={openAgent}
        minBuild={minBuild}
        allowedVersionCodes={allowedCodes}
        onClose={() => setOpenId(null)}
      />
    </Card>
  );
}
