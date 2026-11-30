'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Group, Loader, NumberInput, SegmentedControl, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { SALES_KEYS, SalesValueApi, type SaleListItem } from '@/services/sales.service';
import { customerOf, itemsSummary, saleDay, saleMoney } from './sales-format';
import { ValueHow } from './SaleValueParts';
import classes from './sales.module.css';

type Standing = 'all' | 'estimated' | 'missing';

/** One tap: the estimate becomes the sale's value (exact, locked). */
export function ConfirmEstimateButton({ saleId }: { saleId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => SalesValueApi.confirm(saleId),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSalesValue.confirm.done') });
      qc.invalidateQueries({ queryKey: SALES_KEYS.all });
    },
    onError: (e) => notifications.show({ color: 'red', title: t('webSalesValue.confirm.failed'), message: readableApiErrorMessage(e) }),
  });
  return (
    <Group>
      <Button size="xs" variant="light" leftSection={<IconCheck size={14} />} loading={m.isPending} onClick={() => m.mutate()}>
        {t('webSalesValue.confirm.thisValue')}
      </Button>
    </Group>
  );
}

/** One sale to confirm: the estimate in one tap, or a value typed in. */
function ConfirmRow({ s, onOpen }: { s: SaleListItem; onOpen: (id: string) => void }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [value, setValue] = useState<number | ''>('');
  const typed = typeof value === 'number' && value > 0;
  const confirm = useMutation({
    mutationFn: () => SalesValueApi.confirm(s.id, typed ? { value: value as number } : {}),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSalesValue.confirm.done') });
      qc.invalidateQueries({ queryKey: SALES_KEYS.all });
    },
    onError: (e) => notifications.show({ color: 'red', title: t('webSalesValue.confirm.failed'), message: readableApiErrorMessage(e) }),
  });
  const estimated = s.valueStanding === 'estimated' && s.value !== null;
  return (
    <div className={classes.cardRow} onClick={() => onOpen(s.id)}>
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <Stack gap={2} style={{ minWidth: 0, flex: '1 1 240px' }}>
          <Text size="sm" fw={500} truncate>
            {customerOf(s)}
          </Text>
          <Text size="xs" c="dimmed" truncate>
            {itemsSummary(t, s.items) || t('webSalesLedger.items.none')}
          </Text>
          <Text size="xs" c="dimmed">
            {saleDay(s.saleDate, locale)}
            {s.salespersonDisplayName ? ` · ${s.salespersonDisplayName}` : ''}
          </Text>
          <ValueHow sale={s} />
        </Stack>
        <Stack gap={6} align="flex-end" onClick={(e) => e.stopPropagation()} style={{ flex: '0 0 auto' }}>
          {estimated ? (
            <Group gap={6} wrap="nowrap">
              <Badge size="xs" variant="light" color="yellow">
                {t('webSalesLedger.badge.estimated')}
              </Badge>
              <Text size="sm" fw={600} className={classes.num}>
                {saleMoney(s.value, s.currency)}
              </Text>
            </Group>
          ) : (
            <Badge size="xs" variant="light" color="gray">
              {t('webSalesLedger.badge.noValue')}
            </Badge>
          )}
          <Group gap={6} wrap="nowrap">
            <NumberInput
              size="xs"
              w={140}
              min={0}
              thousandSeparator=","
              hideControls
              placeholder={estimated ? t('webSalesValue.confirm.otherValue') : t('webSalesValue.confirm.enterValue', { currency: s.currency })}
              aria-label={t('webSalesValue.confirm.enterValue', { currency: s.currency })}
              value={value}
              onChange={(v) => setValue(typeof v === 'number' ? v : '')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (typed || estimated)) confirm.mutate();
              }}
            />
            <Button
              size="xs"
              leftSection={<IconCheck size={14} />}
              loading={confirm.isPending}
              disabled={!typed && !estimated}
              onClick={() => confirm.mutate()}
            >
              {typed || !estimated ? t('webSalesValue.confirm.save') : t('webSalesValue.confirm.confirm')}
            </Button>
          </Group>
        </Stack>
      </Group>
    </div>
  );
}

/** Sales → To confirm: sales whose value is estimated or missing, each confirmable in one tap. */
export function SalesValueConfirmList({ salespersonId, onOpen }: { salespersonId?: string; onOpen: (id: string) => void }) {
  const { t } = useT();
  const [standing, setStanding] = useState<Standing>('all');
  const [offset, setOffset] = useState(0);
  const PAGE = 50;
  const f = { standing: standing === 'all' ? undefined : standing, salespersonId, limit: PAGE, offset } as const;
  const q = useQuery({
    queryKey: SALES_KEYS.toConfirm(f),
    queryFn: () => SalesValueApi.toConfirm(f),
    retry: false,
  });
  const rows = q.data?.items ?? [];
  return (
    <Stack gap="sm">
      <Group justify="space-between" wrap="wrap" gap="xs">
        <SegmentedControl
          size="xs"
          value={standing}
          onChange={(v) => {
            setStanding(v as Standing);
            setOffset(0);
          }}
          data={[
            { value: 'all', label: t('webSalesValue.list.all') },
            { value: 'estimated', label: t('webSalesValue.list.estimated', { n: q.data?.estimatedValue ?? '…' }) },
            { value: 'missing', label: t('webSalesValue.list.missing', { n: q.data?.missingValue ?? '…' }) },
          ]}
        />
        <Text size="xs" c="dimmed">
          {t('webSalesValue.list.hint')}
        </Text>
      </Group>
      <div className={classes.panel}>
        {q.isLoading ? (
          <Group justify="center" p="lg">
            <Loader size="sm" />
          </Group>
        ) : q.isError ? (
          <Alert m="sm" color="red" variant="light" title={t('webSalesLedger.page.loadFailed')}>
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{readableApiErrorMessage(q.error)}</Text>
              <Button size="xs" variant="default" onClick={() => q.refetch()}>
                {t('webSalesLedger.page.retry')}
              </Button>
            </Stack>
          </Alert>
        ) : rows.length === 0 ? (
          <Stack p="lg" gap={4}>
            <Text size="sm" fw={500}>
              {t('webSalesValue.list.emptyTitle')}
            </Text>
            <Text size="xs" c="dimmed">
              {t('webSalesValue.list.emptyHint')}
            </Text>
          </Stack>
        ) : (
          <>
            {rows.map((s) => (
              <ConfirmRow key={s.id} s={s} onOpen={onOpen} />
            ))}
            {q.data && q.data.total > PAGE && (
              <Group justify="space-between" p="sm" style={{ borderTop: '1px solid var(--color-border-default)' }}>
                <Text size="xs" c="dimmed">
                  {t('webSalesLedger.page.showing', { from: offset + 1, to: Math.min(offset + PAGE, q.data.total), total: q.data.total })}
                </Text>
                <Group gap="xs">
                  <Button size="xs" variant="default" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                    {t('webSalesLedger.page.prev')}
                  </Button>
                  <Button size="xs" variant="default" disabled={offset + PAGE >= q.data.total} onClick={() => setOffset(offset + PAGE)}>
                    {t('webSalesLedger.page.next')}
                  </Button>
                </Group>
              </Group>
            )}
          </>
        )}
      </div>
    </Stack>
  );
}
