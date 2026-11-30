'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Anchor,
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  Paper,
  Progress,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconListCheck, IconPlus } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { VendorOutreachApi, type VendorOutreachCampaignStatus, type VendorOutreachProgress } from '@/services/vendors.service';
import { useT, type AppT } from '@/i18n/app';
import { errText, formatDate, outcomeLabel } from './vendor-format';

function statusLabel(s: VendorOutreachCampaignStatus, t: AppT): string {
  if (s === 'done') return t('webMore.vendors.campDone');
  if (s === 'cancelled') return t('webMore.vendors.campCancelled');
  return t('webMore.vendors.campActive');
}
const STATUS_COLOR: Record<VendorOutreachCampaignStatus, string> = { active: 'primary', done: 'success', cancelled: 'neutral' };

function ProgressBar({ p }: { p: VendorOutreachProgress }) {
  const { t } = useT();
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  return (
    <Stack gap={2}>
      <Progress value={pct} size="sm" />
      <Text size="xs" c="dimmed">
        {t('webMore.vendors.campProgress', { done: p.done, total: p.total, got: p.outcomes.catalogue_received ?? 0 })}
      </Text>
    </Stack>
  );
}

/** Campaigns tab: outreach campaigns with progress; open one for per-agent numbers and its tasks. */
export function OutreachCampaigns({ onNew, canManage }: { onNew: () => void; canManage: boolean }) {
  const { t } = useT();
  const [status, setStatus] = useState<VendorOutreachCampaignStatus | 'all'>('active');
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['vendor-outreach', 'list', status],
    queryFn: () => VendorOutreachApi.list(status),
  });
  const items = data?.items ?? [];
  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <SegmentedControl
          size="xs"
          value={status}
          onChange={(v) => setStatus(v as VendorOutreachCampaignStatus | 'all')}
          data={[
            { value: 'active', label: t('webMore.vendors.campActive') },
            { value: 'done', label: t('webMore.vendors.campDone') },
            { value: 'cancelled', label: t('webMore.vendors.campCancelled') },
            { value: 'all', label: t('app.all') },
          ]}
        />
        {canManage && (
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={onNew}>
            {t('webMore.vendors.newCampaign')}
          </Button>
        )}
      </Group>
      {isLoading ? (
        <Group justify="center" py="lg">
          <Loader size="sm" />
        </Group>
      ) : items.length === 0 ? (
        <Paper withBorder p="lg" radius="md">
          <Text size="sm" c="dimmed">
            {t('webMore.vendors.noCampaigns')}
          </Text>
        </Paper>
      ) : (
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
          {items.map((c) => (
            <Paper key={c.id} withBorder p="sm" radius="md" style={{ cursor: 'pointer' }} onClick={() => setOpenId(c.id)}>
              <Group justify="space-between" mb={6}>
                <Text fw={600} size="sm" lineClamp={1}>
                  {c.name}
                </Text>
                <Badge size="xs" variant="light" color={STATUS_COLOR[c.status]}>
                  {statusLabel(c.status, t)}
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mb={6}>
                {[
                  c.goal === 'rates' ? t('webMore.vendors.goalRates') : c.goal === 'custom' ? t('webMore.vendors.goalCustom') : t('webMore.vendors.goalCatalogue'),
                  c.dueAt ? t('webMore.vendors.dueOn', { date: formatDate(c.dueAt) }) : null,
                  c.repeatDays ? t('webMore.vendors.repeatsEvery', { n: c.repeatDays }) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              <ProgressBar p={c.progress} />
            </Paper>
          ))}
        </SimpleGrid>
      )}
      <CampaignModal campaignId={openId} onClose={() => setOpenId(null)} canManage={canManage} />
    </Stack>
  );
}

function CampaignModal({ campaignId, onClose, canManage }: { campaignId: string | null; onClose: () => void; canManage: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ['vendor-outreach', 'campaign', campaignId],
    queryFn: () => VendorOutreachApi.get(campaignId!),
    enabled: !!campaignId,
  });
  const update = useMutation({
    mutationFn: (status: VendorOutreachCampaignStatus) => VendorOutreachApi.update(campaignId!, { status }),
    onSuccess: () => {
      setConfirmCancel(false);
      notifications.show({ color: 'success', title: t('app.saved'), message: '' });
      qc.invalidateQueries({ queryKey: ['vendor-outreach'] });
      qc.invalidateQueries({ queryKey: ['vendors'] });
    },
    onError: (err) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) }),
  });
  const c = data?.campaign;
  return (
    <Modal opened={!!campaignId} onClose={onClose} title={c?.name || t('webMore.vendors.campaign')} size="xl">
      {isLoading || !data || !c ? (
        <Group justify="center" py="lg">
          <Loader size="sm" />
        </Group>
      ) : (
        <Stack gap="md">
          <Group justify="space-between" wrap="wrap">
            <Badge variant="light" color={STATUS_COLOR[c.status]}>
              {statusLabel(c.status, t)}
            </Badge>
            <Group gap={6}>
              <Button
                component={Link}
                href={`/dashboard/tasks?view=agent&campaignId=${c.id}`}
                size="xs"
                variant="light"
                leftSection={<IconListCheck size={14} />}
              >
                {t('webMore.vendors.openInTasks')}
              </Button>
              {canManage && c.status === 'active' && (
                <>
                  <Button size="xs" variant="default" loading={update.isPending && update.variables === 'done'} onClick={() => update.mutate('done')}>
                    {t('webMore.vendors.markCampaignDone')}
                  </Button>
                  <Button size="xs" color="danger" variant="subtle" onClick={() => setConfirmCancel(true)}>
                    {t('webMore.vendors.cancelCampaign')}
                  </Button>
                </>
              )}
            </Group>
          </Group>
          <ProgressBar p={data.progress} />
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
            {(['catalogue_received', 'no_answer', 'not_interested', 'wrong_number'] as const).map((o) => (
              <Paper key={o} withBorder p="xs" radius="md">
                <Text size="xs" c="dimmed">
                  {outcomeLabel(o, t)}
                </Text>
                <Text fw={700}>{data.progress.outcomes[o] ?? 0}</Text>
              </Paper>
            ))}
          </SimpleGrid>
          <Stack gap={4}>
            <Text size="sm" fw={600}>
              {t('webMore.vendors.perAgent')}
            </Text>
            <Table withTableBorder fz="sm" verticalSpacing={4}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webMore.vendors.agent')}</Table.Th>
                  <Table.Th>{t('webMore.vendors.total')}</Table.Th>
                  <Table.Th>{t('webMore.vendors.taskDone')}</Table.Th>
                  <Table.Th>{t('webMore.vendors.ocCatalogue')}</Table.Th>
                  <Table.Th>{t('webMore.vendors.pending')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.progress.perAgent.map((a) => (
                  <Table.Tr key={a.userId}>
                    <Table.Td>{a.name || '—'}</Table.Td>
                    <Table.Td>{a.total}</Table.Td>
                    <Table.Td>{a.done}</Table.Td>
                    <Table.Td>{a.catalogueReceived}</Table.Td>
                    <Table.Td>{a.pending}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Stack>
          <Stack gap={4}>
            <Text size="sm" fw={600}>
              {t('webMore.vendors.tabTasks')} ({data.tasks.length})
            </Text>
            <ScrollArea h={300}>
              <Table fz="sm" verticalSpacing={4} striped>
                <Table.Tbody>
                  {data.tasks.map((task) => (
                    <Table.Tr key={task.taskId}>
                      <Table.Td>
                        <Anchor component={Link} href={`/dashboard/vendors/${task.vendorId}`} size="sm">
                          {task.vendorName || t('webMore.vendors.unknownVendor')}
                        </Anchor>
                      </Table.Td>
                      <Table.Td>{task.assigneeName || '—'}</Table.Td>
                      <Table.Td>
                        {task.outcome ? (
                          <Badge size="xs" variant="light" color={task.outcome === 'catalogue_received' ? 'success' : 'neutral'}>
                            {outcomeLabel(task.outcome, t)}
                          </Badge>
                        ) : task.completedAt ? (
                          t('webMore.vendors.taskDone')
                        ) : (
                          t('webMore.vendors.taskOpen')
                        )}
                      </Table.Td>
                      <Table.Td>
                        {task.conversationId && (
                          <Anchor component={Link} href={`/dashboard/inbox?conversationId=${task.conversationId}`} size="xs">
                            {t('webMore.vendors.openChat')}
                          </Anchor>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          </Stack>
        </Stack>
      )}
      <Modal opened={confirmCancel} onClose={() => setConfirmCancel(false)} title={t('webMore.vendors.cancelCampaignQ')} size="sm">
        <Stack gap="sm">
          <Text size="sm">{t('webMore.vendors.cancelCampaignWarn')}</Text>
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setConfirmCancel(false)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" size="xs" loading={update.isPending} onClick={() => update.mutate('cancelled')}>
              {t('webMore.vendors.cancelCampaign')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Modal>
  );
}
