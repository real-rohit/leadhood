'use client';

import React, { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TaskEngineAdmin, type GoLiveResult, type GoLiveStatus } from '@/services/task-engine.service';
import { useTe, type TeKey } from '@/i18n/task-engine';
import { ChainPicker } from './ChainEditor';

const STATUS_COLOR: Record<GoLiveStatus, string> = {
  start: 'info',
  continue: 'primary',
  done: 'success',
  stopped: 'neutral',
  split: 'neutral',
  stale: 'warning',
  no_next: 'danger',
  has_chain: 'neutral',
};

/**
 * Settings → Go-live: report every block in the factory today, let the owner leave
 * some out, then start their chains with deadlines from today (nothing turns red on day one).
 */
export function GoLivePanel({
  canEdit,
  chainId,
  onChainChange,
}: {
  canEdit: boolean;
  chainId: string | null;
  onChainChange: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const { t, locale } = useTe();
  const dayLabel = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '—';
  const known = (status: string): status is GoLiveStatus => status in STATUS_COLOR;
  const label = (status: string) => (known(status) ? t(`goLive.status.${status}` as TeKey) : status);
  const help = (status: string) => (known(status) ? t(`goLive.help.${status}` as TeKey) : '');
  const { data: templates } = useQuery({ queryKey: ['task-engine-templates'], queryFn: () => TaskEngineAdmin.templates() });
  const template = templates?.find((x) => x.id === chainId) ?? templates?.[0];
  const [staleDays, setStaleDays] = useState<number | ''>(60);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<GoLiveResult | null>(null);
  const [filter, setFilter] = useState<'opens' | 'all'>('opens');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const run = async (apply: boolean) => {
    if (!template) return;
    setBusy(true);
    try {
      const r = await TaskEngineAdmin.goLive(
        template.id,
        { staleDays: staleDays === '' ? null : Number(staleDays), excludeBlockIds: [...excluded] },
        apply,
      );
      setResult(r);
      if (apply) {
        notifications.show({ color: 'success', title: t('goLive.done'), message: t('goLive.created', { n: r.created }) });
        setExcluded(new Set());
        void queryClient.invalidateQueries({ queryKey: ['task-engine-board'] });
      }
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  const rows = useMemo(() => {
    const all = result?.rows ?? [];
    return filter === 'all' ? all : all.filter((r) => r.status === 'start' || r.status === 'continue');
  }, [result, filter]);
  const opening = (result?.rows ?? []).filter(
    (r) => (r.status === 'start' || r.status === 'continue') && !excluded.has(r.blockSubmissionId),
  ).length;

  if (!template) {
    return <Alert color="info">{t('goLive.noChain')}</Alert>;
  }

  return (
    <Stack gap="lg">
      {(templates?.length ?? 0) > 1 && (
        <ChainPicker
          chains={(templates ?? []).map((c) => ({ id: c.id, name: c.name, active: c.active, groupIds: c.groupIds ?? [] }))}
          value={template.id}
          onChange={(id) => {
            setResult(null);
            setExcluded(new Set());
            onChainChange(id);
          }}
          label={t('chain.pick')}
        />
      )}
      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Title order={5}>{t('goLive.title')}</Title>
          <Text size="sm">{t('goLive.intro')}</Text>
          <Group align="flex-end">
            <NumberInput
              label={t('goLive.staleDays')}
              description={t('goLive.staleDaysHint')}
              w={260}
              min={1}
              value={staleDays}
              onChange={(v) => setStaleDays(v === '' ? '' : Number(v))}
            />
            <Button variant="default" onClick={() => void run(false)} loading={busy}>
              {t('goLive.report')}
            </Button>
            <Button onClick={() => setConfirm(true)} disabled={!result || !canEdit || opening === 0} loading={busy}>
              {t('goLive.apply', { n: opening })}
            </Button>
          </Group>
          {!template.active && (
            <Text size="sm" c="dimmed">
              {t('goLive.afterApply')}
            </Text>
          )}
        </Stack>
      </Card>

      {result && (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
            {Object.entries(result.summary.byStatus).map(([status, n]) => (
              <Card key={status} withBorder p="sm" radius="md">
                <Text fz={22} fw={800}>
                  {n}
                </Text>
                <Badge color={known(status) ? STATUS_COLOR[status] : 'neutral'} variant="light">
                  {label(status)}
                </Badge>
                <Text size="xs" c="dimmed" mt={4}>
                  {help(status)}
                </Text>
              </Card>
            ))}
          </SimpleGrid>
          {(result.summary.stepsWithoutPeople.length > 0 || result.summary.stepsWithoutForm.length > 0) && (
            <Alert color="warning" title={t('goLive.gaps')}>
              {result.summary.stepsWithoutPeople.length > 0 && (
                <Text size="sm">{t('goLive.noPerson', { list: result.summary.stepsWithoutPeople.join(', ') })}</Text>
              )}
              {result.summary.stepsWithoutForm.length > 0 && (
                <Text size="sm">{t('goLive.noForm', { list: result.summary.stepsWithoutForm.join(', ') })}</Text>
              )}
            </Alert>
          )}
          <Card withBorder radius="md" p="md">
            <Group justify="space-between" mb="sm">
              <Text fw={700}>
                {t('goLive.opensAt')}{' '}
                {Object.entries(result.summary.opensByStep)
                  .map(([s, n]) => `${s} ${n}`)
                  .join(' · ') || '—'}
              </Text>
              <SegmentedControl
                size="xs"
                value={filter}
                onChange={(v) => setFilter(v as 'opens' | 'all')}
                data={[
                  { value: 'opens', label: t('goLive.filterOpens') },
                  { value: 'all', label: t('goLive.filterAll') },
                ]}
              />
            </Group>
            <Table.ScrollContainer minWidth={760}>
              <Table verticalSpacing={6} striped>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('goLive.colInclude')}</Table.Th>
                    <Table.Th>{t('board.item')}</Table.Th>
                    <Table.Th>{t('goLive.colQuality')}</Table.Th>
                    <Table.Th>{t('goLive.colLastForm')}</Table.Th>
                    <Table.Th>{t('goLive.colLastEntry')}</Table.Th>
                    <Table.Th>{t('goLive.colNext')}</Table.Th>
                    <Table.Th>{t('assign.who')}</Table.Th>
                    <Table.Th>{t('assign.byWhen')}</Table.Th>
                    <Table.Th>{t('goLive.colState')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((r) => {
                    const opens = r.status === 'start' || r.status === 'continue';
                    return (
                      <Table.Tr key={r.blockSubmissionId} opacity={excluded.has(r.blockSubmissionId) ? 0.5 : 1}>
                        <Table.Td>
                          {opens && (
                            <Checkbox
                              checked={!excluded.has(r.blockSubmissionId)}
                              onChange={(e) => {
                                const next = new Set(excluded);
                                if (e.currentTarget.checked) next.delete(r.blockSubmissionId);
                                else next.add(r.blockSubmissionId);
                                setExcluded(next);
                              }}
                            />
                          )}
                        </Table.Td>
                        <Table.Td fw={600}>{r.blockNumber || '—'}</Table.Td>
                        <Table.Td>{r.quality ?? '—'}</Table.Td>
                        <Table.Td>{r.lastStepName ?? t('goLive.onlyArrived')}</Table.Td>
                        <Table.Td>{dayLabel(r.lastActivityAt)}</Table.Td>
                        <Table.Td>{r.nextStepName ?? '—'}</Table.Td>
                        <Table.Td>{r.nextPeople.join(', ') || (opens ? t('common.none') : '—')}</Table.Td>
                        <Table.Td>{opens ? (r.nextDueAt ? dayLabel(r.nextDueAt) : t('work.noDeadline')) : '—'}</Table.Td>
                        <Table.Td>
                          <Badge color={STATUS_COLOR[r.status]} variant="light">
                            {label(r.status)}
                          </Badge>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        </>
      )}

      <Modal opened={confirm} onClose={() => setConfirm(false)} title={t('goLive.confirmTitle')} centered>
        <Stack>
          <Text size="sm">{t('goLive.confirmText', { n: opening, excluded: excluded.size })}</Text>
          <Button onClick={() => void run(true)} loading={busy}>
            {t('goLive.confirmYes')}
          </Button>
        </Stack>
      </Modal>
    </Stack>
  );
}
