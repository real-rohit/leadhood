'use client';

import { useState } from 'react';
import { Alert, Card, Group, Loader, SimpleGrid, Stack, Table, Text, TextInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { AiEmployeesV2Service, V2_KEYS } from '@/services/ai-employees-v2.service';
import { readableApiErrorMessage } from '@/utils/api';

/** The owner's daily AI team report (system-built from each diary; default yesterday). */
export function DailyReport() {
  const { t } = useT();
  const [date, setDate] = useState('');
  const q = useQuery({ queryKey: V2_KEYS.digest(date || 'yesterday'), queryFn: () => AiEmployeesV2Service.dailyDigest(date || undefined) });
  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          {t('webEmployeesV2.digest.help')}
        </Text>
        <TextInput type="date" size="xs" value={date || q.data?.date || ''} onChange={(e) => setDate(e.currentTarget.value)} aria-label={t('webEmployeesV2.diary.date')} />
      </Group>
      {q.isLoading ? (
        <Group justify="center" py="md">
          <Loader size="sm" type="dots" />
        </Group>
      ) : q.isError || !q.data ? (
        <Alert color="danger">{readableApiErrorMessage(q.error)}</Alert>
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4 }}>
            {(['problems', 'held', 'done'] as const).map((k) => (
              <Card key={k} withBorder radius="md" padding="sm">
                <Text size="lg" fw={700}>
                  {q.data.totals[k]}
                </Text>
                <Text size="xs" c="dimmed">
                  {t(`webEmployeesV2.digest.${k}` as never)}
                </Text>
              </Card>
            ))}
            <Card withBorder radius="md" padding="sm">
              <Text size="lg" fw={700}>
                {q.data.totals.spentCredits != null ? t('webAiCredits.credits', { n: q.data.totals.spentCredits.toLocaleString('en-IN') }) : '…'}
              </Text>
              <Text size="xs" c="dimmed">
                {t('webEmployeesV2.digest.spent')}
              </Text>
            </Card>
          </SimpleGrid>
          {!q.data.lines.length ? (
            <Text size="sm" c="dimmed">
              {t('webEmployeesV2.digest.empty')}
            </Text>
          ) : (
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webEmployeesV2.digest.employee')}</Table.Th>
                  <Table.Th>{t('webEmployeesV2.digest.problems')}</Table.Th>
                  <Table.Th>{t('webEmployeesV2.digest.held')}</Table.Th>
                  <Table.Th>{t('webEmployeesV2.digest.done')}</Table.Th>
                  <Table.Th>{t('webEmployeesV2.digest.spent')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {q.data.lines.map((l) => (
                  <Table.Tr key={l.employeeId}>
                    <Table.Td>{l.name}</Table.Td>
                    <Table.Td>{l.problems}</Table.Td>
                    <Table.Td>{l.held}</Table.Td>
                    <Table.Td>{l.done}</Table.Td>
                    <Table.Td>{l.spentCredits != null ? t('webAiCredits.credits', { n: l.spentCredits.toLocaleString('en-IN') }) : '…'}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </>
      )}
    </Stack>
  );
}
