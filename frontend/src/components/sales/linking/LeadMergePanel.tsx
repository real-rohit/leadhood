'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Button, Group, Loader, Modal, Stack, Table, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { SALES_KEYS } from '@/services/sales.service';
import { SALE_LINK_KEYS, SaleLinkingService, type MergePreview } from '@/services/sale-linking.service';
import { SaleLeadSelect } from '@/components/sales/SaleLeadSelect';
import classes from '@/components/sales/sales.module.css';

/** "sales.lead_id" → "sales"; the table a moved row belongs to, readable enough for a count list. */
const tableOf = (k: string) => k.split('.')[0].replace(/_/g, ' ');

/**
 * Merge two leads of the same person (owner / admin / manager): pick the one that stays, see what moves,
 * merge; every merge has an undo. S4's duplicate report opens the same dialog with two leads filled.
 */
export function LeadMergePanel({ canMerge }: { canMerge: boolean }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [survivor, setSurvivor] = useState<string | null>(null);
  const [merged, setMerged] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const listQ = useQuery({
    queryKey: SALE_LINK_KEYS.merges,
    queryFn: () => SaleLinkingService.merges(),
    enabled: canMerge,
    retry: false,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: SALE_LINK_KEYS.all });
    qc.invalidateQueries({ queryKey: SALES_KEYS.all });
  };
  const fail = (e: unknown) => notifications.show({ color: 'red', title: t('webSaleLinking.error.title'), message: readableApiErrorMessage(e) });
  const look = useMutation({
    mutationFn: () => SaleLinkingService.mergePreview(survivor!, merged!),
    onSuccess: setPreview,
    onError: fail,
  });
  const merge = useMutation({
    mutationFn: () => SaleLinkingService.merge(survivor!, merged!, reason.trim() || undefined),
    onSuccess: (r) => {
      notifications.show({ color: 'green', message: t('webSaleLinking.merge.done', { n: r.movedTotal }) });
      setPreview(null);
      setMerged(null);
      setReason('');
      refresh();
    },
    onError: fail,
  });
  const undo = useMutation({
    mutationFn: (id: string) => SaleLinkingService.undoMerge(id),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSaleLinking.merge.undone') });
      refresh();
    },
    onError: fail,
  });

  if (!canMerge) {
    return (
      <Alert variant="light" color="gray">
        {t('webSaleLinking.merge.noAccess')}
      </Alert>
    );
  }
  const rows = listQ.data?.items ?? [];
  return (
    <Stack gap="sm">
      <div className={classes.panel} style={{ padding: 12 }}>
        <Stack gap="sm">
          <Stack gap={2}>
            <Text size="sm" fw={600}>
              {t('webSaleLinking.merge.title')}
            </Text>
            <Text size="xs" c="dimmed">
              {t('webSaleLinking.merge.hint')}
            </Text>
          </Stack>
          <Group grow wrap="wrap" align="flex-end">
            <SaleLeadSelect label={t('webSaleLinking.merge.survivor')} value={survivor} onChange={setSurvivor} required />
            <SaleLeadSelect label={t('webSaleLinking.merge.merged')} value={merged} onChange={setMerged} required />
          </Group>
          <Group justify="flex-end">
            <Button size="xs" disabled={!survivor || !merged || survivor === merged} loading={look.isPending} onClick={() => look.mutate()}>
              {t('webSaleLinking.merge.preview')}
            </Button>
          </Group>
        </Stack>
      </div>

      <Text size="sm" fw={600}>
        {t('webSaleLinking.merge.history')}
      </Text>
      {listQ.isLoading ? (
        <Group justify="center" p="md">
          <Loader size="sm" />
        </Group>
      ) : listQ.isError ? (
        <Alert color="red" variant="light">
          {readableApiErrorMessage(listQ.error)}
        </Alert>
      ) : rows.length === 0 ? (
        <Text size="xs" c="dimmed">
          {t('webSaleLinking.merge.none')}
        </Text>
      ) : (
        <Stack gap={6}>
          {rows.map((m) => (
            <Group key={m.id} justify="space-between" wrap="nowrap" className={classes.panel} p={10} gap="xs">
              <Stack gap={0} style={{ minWidth: 0 }}>
                <Text size="sm" truncate>
                  {m.mergedName || '—'} →{' '}
                  <Anchor component={Link} href={`/dashboard/leads/${m.survivorLeadId}`} size="sm">
                    {m.survivorName || '—'}
                  </Anchor>
                </Text>
                <Text size="xs" c="dimmed">
                  {new Date(m.createdAt).toLocaleDateString(locale)} · {t('webSaleLinking.merge.moved', { n: m.movedTotal })}
                  {m.mergedBy ? ` · ${m.mergedBy}` : ''}
                </Text>
              </Stack>
              {m.status === 'undone' ? (
                <Badge size="xs" variant="light" color="gray">
                  {t('webSaleLinking.merge.undoneBadge')}
                </Badge>
              ) : (
                <Button size="compact-xs" variant="default" loading={undo.isPending} onClick={() => undo.mutate(m.id)}>
                  {t('webSaleLinking.merge.undo')}
                </Button>
              )}
            </Group>
          ))}
        </Stack>
      )}

      <Modal opened={!!preview} onClose={() => setPreview(null)} title={t('webSaleLinking.merge.confirmTitle')} centered size="lg">
        {preview && (
          <Stack gap="sm">
            <Text size="sm">
              {t('webSaleLinking.merge.confirmBody', {
                merged: preview.merged.name || preview.merged.phone || '—',
                survivor: preview.survivor.name || preview.survivor.phone || '—',
                n: preview.total,
              })}
            </Text>
            {preview.total > 0 && (
              <Table withTableBorder verticalSpacing={4}>
                <Table.Tbody>
                  {Object.entries(preview.counts).map(([k, n]) => (
                    <Table.Tr key={k}>
                      <Table.Td>
                        <Text size="xs">{tableOf(k)}</Text>
                      </Table.Td>
                      <Table.Td className={classes.num}>
                        <Text size="xs">{n}</Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            <TextInput size="xs" label={t('webSaleLinking.merge.reason')} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
            <Group justify="flex-end">
              <Button color="red" loading={merge.isPending} onClick={() => merge.mutate()}>
                {t('webSaleLinking.merge.confirm')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
