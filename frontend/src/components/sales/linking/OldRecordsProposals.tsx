'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Chip, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { SALES_KEYS } from '@/services/sales.service';
import { SALE_LINK_KEYS, SaleLinkingService, type BackfillSummary, type SaleLinkBand } from '@/services/sale-linking.service';
import { saleDay } from '@/components/sales/sales-format';
import classes from '@/components/sales/sales.module.css';
import { BandBadge, SaleCandidates } from './SaleCandidates';

const BANDS: SaleLinkBand[] = ['high', 'medium', 'low', 'none'];

/**
 * Owner / admin: link proposals for old records (backfill). "Find proposals" runs the matcher over old
 * sale-form entries and unlinked sales (no AI, nothing linked); then approve all high ones, or one by one.
 */
export function OldRecordsProposals() {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [band, setBand] = useState<SaleLinkBand>('high');
  const [confirmAll, setConfirmAll] = useState(false);
  const [lastRun, setLastRun] = useState<BackfillSummary | null>(null);
  const filters = { origin: 'backfill', band, status: 'open', limit: 100 };
  const listQ = useQuery({
    queryKey: SALE_LINK_KEYS.proposals(filters),
    queryFn: () => SaleLinkingService.proposals(filters),
    retry: false,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: SALE_LINK_KEYS.all });
    qc.invalidateQueries({ queryKey: SALES_KEYS.all });
  };
  const fail = (e: unknown) => notifications.show({ color: 'red', title: t('webSaleLinking.error.title'), message: readableApiErrorMessage(e) });

  const run = useMutation({
    mutationFn: () => SaleLinkingService.backfill(false),
    onSuccess: (s) => {
      setLastRun(s);
      refresh();
    },
    onError: fail,
  });
  const approve = useMutation({
    mutationFn: (input: { ids?: string[]; band?: 'high' | 'medium' | 'low' }) => SaleLinkingService.approve({ ...input, origin: 'backfill' }),
    onSuccess: (r) => {
      notifications.show({
        color: r.failed ? 'yellow' : 'green',
        message: t('webSaleLinking.old.approved', { approved: r.approved, skipped: r.skipped, failed: r.failed }),
      });
      setConfirmAll(false);
      refresh();
    },
    onError: fail,
  });
  const reject = useMutation({
    mutationFn: (id: string) => SaleLinkingService.reject(id),
    onSuccess: refresh,
    onError: fail,
  });

  const counts = listQ.data?.bands ?? {};
  const rows = listQ.data?.items ?? [];

  return (
    <Stack gap="sm">
      <div className={classes.panel} style={{ padding: 12 }}>
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Stack gap={2} style={{ maxWidth: 560 }}>
            <Text size="sm" fw={600}>
              {t('webSaleLinking.old.title')}
            </Text>
            <Text size="xs" c="dimmed">
              {t('webSaleLinking.old.hint')}
            </Text>
            {lastRun && (
              <Text size="xs">
                {t('webSaleLinking.old.lastRun', {
                  entries: lastRun.formEntries,
                  sales: lastRun.unlinkedSales,
                  high: lastRun.bands.high,
                  medium: lastRun.bands.medium,
                  low: lastRun.bands.low,
                  none: lastRun.bands.none,
                })}
              </Text>
            )}
          </Stack>
          <Button size="xs" variant="default" loading={run.isPending} onClick={() => run.mutate()}>
            {t('webSaleLinking.old.run')}
          </Button>
        </Group>
      </div>

      <Group justify="space-between" wrap="wrap" gap="xs">
        <Chip.Group value={band} onChange={(v) => setBand(v as SaleLinkBand)}>
          <Group gap={6}>
            {BANDS.map((b) => (
              <Chip key={b} value={b} size="xs" variant="outline">
                {t(`webSaleLinking.band.${b}` as AppKey)}
                {counts[b] !== undefined ? ` (${counts[b]})` : ''}
              </Chip>
            ))}
          </Group>
        </Chip.Group>
        {band !== 'none' && rows.length > 0 && (
          <Button size="xs" onClick={() => setConfirmAll(true)}>
            {t('webSaleLinking.old.approveAll', { n: counts[band] ?? rows.length })}
          </Button>
        )}
      </Group>

      {listQ.isLoading ? (
        <Group justify="center" p="lg">
          <Loader size="sm" />
        </Group>
      ) : listQ.isError ? (
        <Alert color="red" variant="light" title={t('webSaleLinking.error.load')}>
          <Text size="sm">{readableApiErrorMessage(listQ.error)}</Text>
        </Alert>
      ) : rows.length === 0 ? (
        <div className={classes.panel}>
          <Text size="sm" c="dimmed" p="lg">
            {t('webSaleLinking.old.empty')}
          </Text>
        </div>
      ) : (
        <Stack gap="sm">
          {rows.map((p) => (
            <div key={p.id} className={classes.panel} style={{ padding: 12 }}>
              <Stack gap="xs">
                <Group justify="space-between" wrap="nowrap" gap="xs">
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Group gap={6} wrap="nowrap">
                      <Text size="sm" fw={600} truncate>
                        {p.customerName || t('webSaleLinking.old.entry')}
                      </Text>
                      <BandBadge band={p.band} />
                    </Group>
                    <Text size="xs" c="dimmed">
                      {[p.formName, p.saleDate ? saleDay(p.saleDate, locale) : null].filter(Boolean).join(' · ')}
                    </Text>
                  </Stack>
                  <Group gap={6} wrap="nowrap">
                    {p.bestLeadId && (
                      <Button size="compact-xs" variant="light" loading={approve.isPending} onClick={() => approve.mutate({ ids: [p.id] })}>
                        {t('webSaleLinking.old.approve')}
                      </Button>
                    )}
                    <Button size="compact-xs" variant="subtle" color="gray" onClick={() => reject.mutate(p.id)}>
                      {t('webSaleLinking.old.reject')}
                    </Button>
                  </Group>
                </Group>
                <SaleCandidates candidates={p.candidates} max={2} />
              </Stack>
            </div>
          ))}
        </Stack>
      )}

      <Modal opened={confirmAll} onClose={() => setConfirmAll(false)} title={t('webSaleLinking.old.confirmTitle')} centered>
        <Stack gap="sm">
          <Text size="sm">{t('webSaleLinking.old.confirmBody', { n: counts[band] ?? rows.length })}</Text>
          <Group justify="flex-end">
            <Button
              loading={approve.isPending}
              onClick={() => band !== 'none' && approve.mutate({ band })}
            >
              {t('webSaleLinking.old.confirm')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
