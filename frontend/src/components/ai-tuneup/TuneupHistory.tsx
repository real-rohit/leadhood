'use client';

import React from 'react';
import { Badge, Card, Group, Loader, Table, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { AiTuneupService } from '@/services/ai-tuneup.service';
import { formatDateRange, weekLabel } from './tuneup-text';

const STATUS_COLOR: Record<string, string> = { open: 'info', done: 'success', skipped: 'neutral' };

/** Past weeks (`GET /ai/tuneup/history`): theme, how many cards closed, who ran it. */
export function TuneupHistory({ weeks = 8 }: { weeks?: number }) {
  const { t, locale } = useT();
  const history = useQuery({ queryKey: ['aiTuneupHistory', weeks], queryFn: () => AiTuneupService.history(weeks) });

  return (
    <Card withBorder radius="md" p="lg">
      <Title order={4} mb="sm">
        {t('webTuneup.history.title')}
      </Title>
      {history.isLoading ? (
        <Group justify="center" py="md">
          <Loader size="sm" />
        </Group>
      ) : history.isError ? (
        <Text size="sm" c="danger">
          {t('webTuneup.history.loadFailed')}
        </Text>
      ) : !history.data?.length ? (
        <Text size="sm" c="dimmed">
          {t('webTuneup.history.empty')}
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={520}>
          <Table fz="sm" verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webTuneup.history.week')}</Table.Th>
                <Table.Th>{t('webTuneup.history.theme')}</Table.Th>
                <Table.Th>{t('webTuneup.history.closed')}</Table.Th>
                <Table.Th>{t('webTuneup.history.status')}</Table.Th>
                <Table.Th ta="right">{t('webTuneup.history.agent')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {history.data.map((run) => {
                const end = run.weekEnd ?? new Date(new Date(run.weekStart).getTime() + 6 * 86_400_000).toISOString();
                const closed = run.counts.done + run.counts.nothingToDo + run.counts.skipped;
                return (
                  <Table.Tr key={run.id}>
                    <Table.Td>{formatDateRange(run.weekStart, end, locale)}</Table.Td>
                    <Table.Td>
                      {run.weekNo} · {weekLabel(t, run.weekNo, run.weekLabel ?? String(run.weekNo))}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">
                        {closed}/{run.counts.total}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {t('webTuneup.history.closedCounts', {
                          done: run.counts.done,
                          nothing: run.counts.nothingToDo,
                          skipped: run.counts.skipped,
                        })}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge size="sm" variant="light" color={STATUS_COLOR[run.status] ?? 'neutral'}>
                        {t(`webTuneup.history.status.${run.status}` as 'webTuneup.history.status.open')}
                      </Badge>
                    </Table.Td>
                    <Table.Td ta="right">{run.agentRuns}</Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Card>
  );
}
