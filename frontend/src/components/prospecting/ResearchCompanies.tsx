'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Button, Card, Group, Loader, Select, Stack, Table, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBuildingFactory2, IconCheck, IconX } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { errorMessage } from '@/components/email-marketing/types';
import { BASE, type ResearchCompany } from './shared';

const STATUS_COLOR: Record<string, string> = { found: 'neutral', approved: 'success', rejected: 'danger', researched: 'info' };
const fitColor = (n: number) => (n >= 75 ? 'success' : n >= 50 ? 'caution' : 'neutral');
const GOOD_FIT = 70;

/** A research list's companies: fit, reason, sources; the owner approves or rejects them. */
export function ResearchCompanies({ listId, building }: { listId: string; building: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [status, setStatus] = useState<string | null>(null);
  const companies = useQuery<{ companies: ResearchCompany[] }>({
    queryKey: ['research-companies', listId, status],
    queryFn: () => api.get(`${BASE}/lists/${listId}/companies${status ? `?status=${status}` : ''}`),
    refetchInterval: building ? 5_000 : false,
  });
  const review = useMutation({
    mutationFn: (v: { ids: string[]; status: 'approved' | 'rejected' | 'found' }) => api.post(`${BASE}/lists/${listId}/companies/review`, v),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['research-companies', listId] });
      qc.invalidateQueries({ queryKey: ['prospect-list', listId] });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const rows = companies.data?.companies || [];
  const goodFound = rows.filter((c) => c.status === 'found' && c.fitScore >= GOOD_FIT);

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Select
          clearable
          placeholder={t('webProspecting.research.allCompanies')}
          value={status}
          onChange={setStatus}
          data={['found', 'approved', 'rejected', 'researched'].map((s) => ({ value: s, label: t(`webProspecting.company.${s}` as any) }))}
        />
        <Button
          variant="light"
          leftSection={<IconCheck size={16} />}
          disabled={!goodFound.length}
          loading={review.isPending}
          onClick={() => review.mutate({ ids: goodFound.map((c) => c.id), status: 'approved' })}
        >
          {t('webProspecting.research.approveGood', { n: goodFound.length, fit: GOOD_FIT })}
        </Button>
      </Group>

      {companies.error ? (
        <Alert color="danger">{(companies.error as Error).message}</Alert>
      ) : companies.isLoading ? (
        <Group justify="center" p="xl"><Loader /></Group>
      ) : !rows.length ? (
        <Card withBorder padding="xl" radius="md" ta="center">
          <IconBuildingFactory2 size={36} style={{ margin: '0 auto', opacity: 0.5 }} />
          <Text fw={600} mt="sm">{t('webProspecting.research.noCompanies')}</Text>
          <Text size="sm" c="dimmed">{building ? t('webProspecting.research.searching') : t('webProspecting.research.noCompaniesHelp')}</Text>
        </Card>
      ) : (
        <Card withBorder padding={0} radius="md">
          <Table.ScrollContainer minWidth={900}>
            <Table striped highlightOnHover verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webProspecting.col.company')}</Table.Th>
                  <Table.Th>{t('webProspecting.col.place')}</Table.Th>
                  <Table.Th>{t('webProspecting.research.fit')}</Table.Th>
                  <Table.Th>{t('webProspecting.research.sources')}</Table.Th>
                  <Table.Th miw={130}>{t('webProspecting.col.stage')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((c) => (
                  <Table.Tr key={c.id}>
                    <Table.Td>
                      <Text size="sm" fw={500}>{c.name}</Text>
                      {c.domain && (
                        <Anchor size="xs" href={`https://${c.domain}/`} target="_blank" rel="noopener noreferrer">{c.domain}</Anchor>
                      )}
                      {c.purchaseEmail && <Text size="xs" c="dimmed">{t('webProspecting.research.purchaseEmail', { email: c.purchaseEmail })}</Text>}
                      {c.phone && <Text size="xs" c="dimmed">{t('webProspecting.research.phone', { phone: c.phone })}</Text>}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{c.city}</Text>
                      {c.industry && <Text size="xs" c="dimmed">{c.industry}</Text>}
                    </Table.Td>
                    <Table.Td maw={320}>
                      <Badge variant="light" color={fitColor(c.fitScore)}>{c.fitScore}</Badge>
                      {c.fitReason && <Text size="xs" c="dimmed">{c.fitReason}</Text>}
                    </Table.Td>
                    <Table.Td>
                      <Stack gap={0}>
                        {c.evidence.slice(0, 3).map((e) => (
                          <Anchor key={e.url} size="xs" href={e.url} target="_blank" rel="noopener noreferrer" lineClamp={1}>{e.title || e.url}</Anchor>
                        ))}
                      </Stack>
                    </Table.Td>
                    <Table.Td style={{ whiteSpace: 'nowrap' }}>
                      <Badge variant="light" color={STATUS_COLOR[c.status] || 'neutral'}>{t(`webProspecting.company.${c.status}` as any)}</Badge>
                    </Table.Td>
                    <Table.Td>
                      <Group gap="xs" wrap="nowrap">
                        {c.status !== 'approved' && c.status !== 'researched' && (
                          <Button size="xs" variant="light" leftSection={<IconCheck size={14} />} onClick={() => review.mutate({ ids: [c.id], status: 'approved' })}>
                            {t('webProspecting.research.approve')}
                          </Button>
                        )}
                        {c.status !== 'rejected' && c.status !== 'researched' && (
                          <Button size="xs" variant="subtle" color="danger" leftSection={<IconX size={14} />} onClick={() => review.mutate({ ids: [c.id], status: 'rejected' })}>
                            {t('webProspecting.research.reject')}
                          </Button>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
    </Stack>
  );
}
