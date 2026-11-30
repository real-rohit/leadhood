'use client';

import { useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Group, MultiSelect, Popover, Select, Skeleton, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { IconArrowBackUp, IconDownload } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';
import { AssistantService, BRAIN_KEYS, type HistoryItem as HistoryItemData, type HistoryKind, type HistoryOutcome, type HistoryQuery } from '@/services/assistant.service';
import { whenLabel } from './brainFormat';

const KINDS: HistoryKind[] = [
  'message_sent', 'task_done', 'followup_created', 'call_logged', 'lead_updated', 'note_added', 'template_sent', 'proforma', 'products_sent',
  'confirm', 'draft', 'autopilot', 'quote', 'directive', 'suggestion',
  'memory_added', 'memory_edited', 'memory_deleted', 'memory_restored', 'memory_evicted', 'setting_changed', 'schedule_toggled', 'undo', 'other',
];
const OUTCOMES: HistoryOutcome[] = ['done', 'proposed', 'declined', 'failed', 'undone', 'sent'];
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const outcomeColor: Record<HistoryOutcome, string> = { done: 'success', sent: 'success', proposed: 'info', declined: 'neutral', failed: 'danger', undone: 'warning' };

export function HistoryFilters({ value, onChange, kindLabel }: { value: HistoryQuery; onChange: (q: HistoryQuery) => void; kindLabel: (k: HistoryKind) => string }) {
  const { t } = useT();
  return (
    <Group gap={8} wrap="wrap" align="flex-end">
      <MultiSelect
        size="xs"
        w={240}
        label={t('webAgent.brain.history.filters.kind')}
        data={KINDS.map((k) => ({ value: k, label: kindLabel(k) }))}
        value={value.kinds ?? []}
        onChange={(v) => onChange({ ...value, kinds: v as HistoryKind[] })}
        clearable
        searchable
      />
      <Select
        size="xs"
        w={150}
        label={t('webAgent.brain.history.filters.outcome')}
        data={OUTCOMES.map((o) => ({ value: o, label: t(`webAgent.brain.history.outcome.${o}` as AppKey) }))}
        value={value.outcome ?? null}
        onChange={(v) => onChange({ ...value, outcome: (v as HistoryOutcome) || undefined })}
        clearable
      />
      <TextInput size="xs" type="date" label={t('webAgent.brain.history.filters.dates')} value={value.from?.slice(0, 10) ?? ''} onChange={(e) => onChange({ ...value, from: e.currentTarget.value ? new Date(e.currentTarget.value).toISOString() : undefined })} />
      <TextInput size="xs" type="date" aria-label={t('webAgent.brain.history.filters.dates')} value={value.to?.slice(0, 10) ?? ''} onChange={(e) => onChange({ ...value, to: e.currentTarget.value ? new Date(`${e.currentTarget.value}T23:59:59`).toISOString() : undefined })} />
    </Group>
  );
}

/** One timeline row with Undo (confirm popover; `reason` shown when able:false). */
export function HistoryItemRow({ item, onUndo, busy, kindLabel }: { item: HistoryItemData; onUndo: () => void; busy?: boolean; kindLabel: (k: HistoryKind) => string }) {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="vq-brain-hist-row">
      <Text size="xs" c="dimmed">
        {whenLabel(item.at, locale)}
      </Text>
      <div style={{ minWidth: 0 }}>
        <Group gap={6} wrap="wrap">
          <Text size="sm" fw={500}>
            {item.title}
          </Text>
          <Badge size="xs" variant="light" color={outcomeColor[item.outcome]}>
            {t(`webAgent.brain.history.outcome.${item.outcome}` as AppKey)}
          </Badge>
          {item.orgLevel ? (
            <Badge size="xs" variant="outline" color="neutral">
              {t('webAgent.brain.history.orgSetting')}
            </Badge>
          ) : null}
          {item.kind === 'other' ? null : (
            <Text size="xs" c="dimmed">
              {kindLabel(item.kind)}
            </Text>
          )}
        </Group>
        {item.detail ? (
          <Text size="xs" c="dimmed" lineClamp={2}>
            {item.detail}
          </Text>
        ) : null}
        {item.leadName || item.leadId ? (
          <Text size="xs" component="a" href={item.leadId ? `/dashboard/leads/${item.leadId}` : undefined}>
            {item.leadName || item.leadId}
          </Text>
        ) : null}
      </div>
      <div>
        {item.undo ? (
          item.undo.able ? (
            <Popover opened={open} onChange={setOpen} withArrow position="bottom-end" shadow="md">
              <Popover.Target>
                <Button size="compact-xs" variant="light" leftSection={<IconArrowBackUp size={14} />} onClick={() => setOpen((o) => !o)} loading={busy}>
                  {t('webAgent.brain.history.undo')}
                </Button>
              </Popover.Target>
              <Popover.Dropdown>
                <Stack gap={6}>
                  <Text size="sm">{t('webAgent.brain.history.undoConfirm')}</Text>
                  <Group gap={6} justify="flex-end">
                    <Button size="compact-xs" variant="subtle" onClick={() => setOpen(false)}>
                      {t('webAgent.brain.common.cancel')}
                    </Button>
                    <Button
                      size="compact-xs"
                      color="danger"
                      onClick={() => {
                        setOpen(false);
                        onUndo();
                      }}
                    >
                      {t('webAgent.brain.history.undo')}
                    </Button>
                  </Group>
                </Stack>
              </Popover.Dropdown>
            </Popover>
          ) : (
            <Tooltip label={t('webAgent.brain.history.cannotUndo', { reason: item.undo.reason || '' })} withArrow>
              <Button size="compact-xs" variant="subtle" disabled leftSection={<IconArrowBackUp size={14} />} style={{ pointerEvents: 'auto' }}>
                {t('webAgent.brain.history.undo')}
              </Button>
            </Tooltip>
          )
        ) : null}
      </div>
    </div>
  );
}

export function HistoryTab({ userId }: { userId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [filters, setFilters] = useState<HistoryQuery>({});
  const kindLabel = (k: HistoryKind) => t(`webAgent.brain.history.kind.${k}` as AppKey);
  const baseQuery = useMemo(() => ({ ...filters, limit: 50 }), [filters]);
  const q = useInfiniteQuery({
    queryKey: BRAIN_KEYS.history(userId, baseQuery),
    queryFn: ({ pageParam }) => AssistantService.brainHistory(userId, { ...baseQuery, cursor: pageParam || undefined }),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const undo = useMutation({
    mutationFn: (id: string) => AssistantService.undoHistory(userId, id),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webAgent.brain.history.undone') });
      void qc.invalidateQueries({ queryKey: ['assistant', 'brain', userId] });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errText(err) }),
  });
  const exportCsv = async () => {
    try {
      const csv = await AssistantService.brainHistoryCsv(userId, filters);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ai-brain-history.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notifications.show({ color: 'danger', message: errText(err) });
    }
  };
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Stack gap={12} className="vq-brain-fade">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <HistoryFilters value={filters} onChange={setFilters} kindLabel={kindLabel} />
        <Button size="xs" variant="light" leftSection={<IconDownload size={14} />} onClick={() => void exportCsv()}>
          {t('webAgent.brain.history.export')}
        </Button>
      </Group>
      {q.isLoading ? (
        <Stack gap={8}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} h={48} radius={10} />
          ))}
        </Stack>
      ) : q.isError ? (
        <Alert color="danger" title={t('webAgent.common.errorTitle')}>
          {errText(q.error)}
        </Alert>
      ) : items.length ? (
        <Stack gap={6}>
          {items.map((it) => (
            <HistoryItemRow key={it.id} item={it} kindLabel={kindLabel} busy={undo.isPending} onUndo={() => undo.mutate(it.id)} />
          ))}
          {q.hasNextPage ? (
            <Button size="xs" variant="subtle" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>
              {t('webAgent.brain.history.loadMore')}
            </Button>
          ) : null}
        </Stack>
      ) : (
        <Text size="sm" c="dimmed">
          {t('webAgent.brain.history.empty')}
        </Text>
      )}
    </Stack>
  );
}
