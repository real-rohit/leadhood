'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Card,
  Group,
  Loader,
  SegmentedControl,
  Table,
  Text,
} from '@mantine/core';
import AgentReportsService, {
  type LeadAssignmentReport,
} from '@/services/agent-reports.service';
import { isAbortError } from '@/utils/api';
import { useT } from '@/i18n/app';

type SourceFilter = 'all' | 'import' | 'auto' | 'manual';

export function AssignmentReport({
  fromIso,
  toIso,
  agentId,
  refreshToken,
}: {
  fromIso: string | null;
  toIso: string | null;
  agentId?: string | null;
  refreshToken?: number;
}) {
  const { t } = useT();
  const [data, setData] = useState<LeadAssignmentReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<SourceFilter>('all');

  useEffect(() => {
    if (!fromIso || !toIso) return;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    AgentReportsService.getLeadAssignments(
      fromIso,
      toIso,
      agentId || undefined,
      ac.signal,
    )
      .then((res) => {
        if (ac.signal.aborted) return;
        // An odd answer must not crash the whole screen: keep the lists as lists.
        setData(res ? { ...res, agents: Array.isArray(res.agents) ? res.agents : [], byDate: Array.isArray(res.byDate) ? res.byDate : [], totals: res.totals ?? ({} as typeof res.totals) } : res);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setError(err?.message || t('webSales.agentReports.assignLoadFailed'));
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [fromIso, toIso, agentId, refreshToken, t]);

  const agents = useMemo(() => {
    if (!data) return [];
    return data.agents
      .map((a) => {
        const newly =
          source === 'import'
            ? a.fromImport
            : source === 'auto'
              ? a.fromAuto
              : source === 'manual'
                ? a.fromManual
                : a.newlyAssigned;
        return { ...a, newlyAssigned: newly };
      })
      .filter((a) => a.newlyAssigned > 0 || source === 'all');
  }, [data, source]);

  return (
    <Card withBorder radius="md" padding="md">
      <Group justify="space-between" mb="sm" wrap="wrap">
        <div>
          <Text fw={700} size="sm">
            {t('webSales.agentReports.newlyAssignedLeads')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webSales.agentReports.newlyAssignedHint')}
          </Text>
        </div>
        <SegmentedControl
          size="xs"
          aria-label={t('webSales.agentReports.assignSource')}
          value={source}
          onChange={(v) => setSource(v as SourceFilter)}
          data={[
            { value: 'all', label: t('app.all') },
            { value: 'import', label: t('webSales.agentReports.srcImport') },
            { value: 'auto', label: t('webSales.agentReports.srcAuto') },
            { value: 'manual', label: t('webSales.agentReports.srcManual') },
          ]}
        />
      </Group>

      {loading && (
        <Group justify="center" py="md">
          <Loader size="sm" />
        </Group>
      )}
      {error && (
        <Text size="sm" c="danger">
          {error}
        </Text>
      )}
      {!loading && data && (
        <>
          <Group gap="xs" mb="sm">
            <Badge variant="light" color="primary">
              {t('webSales.agentReports.newlyAssigned')} {data.totals.newlyAssigned}
            </Badge>
            <Badge variant="light" color="neutral">
              {t('webSales.agentReports.unassignedImports')} {data.totals.unassignedCreated}
            </Badge>
            <Badge variant="light" color="warning">
              {t('webSales.agentReports.reassigned')} {data.totals.reassigned}
            </Badge>
          </Group>
          <Table striped highlightOnHover withTableBorder>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webSales.agentReports.colAgent')}</Table.Th>
                <Table.Th>{t('webSales.agentReports.newAssigned')}</Table.Th>
                <Table.Th>{t('webSales.agentReports.srcImport')}</Table.Th>
                <Table.Th>{t('webSales.agentReports.srcAuto')}</Table.Th>
                <Table.Th>{t('webSales.agentReports.srcManual')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {agents.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={5}>
                    <Text size="sm" c="dimmed">
                      {t('webSales.agentReports.noNewlyAssigned')}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ) : (
                agents.map((a) => (
                  <Table.Tr key={a.userId}>
                    <Table.Td>{a.name}</Table.Td>
                    <Table.Td>{a.newlyAssigned}</Table.Td>
                    <Table.Td>{a.fromImport}</Table.Td>
                    <Table.Td>{a.fromAuto}</Table.Td>
                    <Table.Td>{a.fromManual}</Table.Td>
                  </Table.Tr>
                ))
              )}
            </Table.Tbody>
          </Table>
          {data.byDate.length > 0 && (
            <Table mt="md" striped withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('app.date')}</Table.Th>
                  <Table.Th>{t('webSales.agentReports.newlyAssigned')}</Table.Th>
                  <Table.Th>{t('webSales.agentReports.unassignedImports')}</Table.Th>
                  <Table.Th>{t('webSales.agentReports.reassigned')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.byDate.map((d) => (
                  <Table.Tr key={d.date}>
                    <Table.Td>{d.date}</Table.Td>
                    <Table.Td>{d.newlyAssigned}</Table.Td>
                    <Table.Td>{d.unassignedCreated}</Table.Td>
                    <Table.Td>{d.reassigned}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </>
      )}
    </Card>
  );
}
