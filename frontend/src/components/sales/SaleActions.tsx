'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Group, Modal, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { SalesService } from '@/services/sales.service';
import { SaleLeadSelect } from './SaleLeadSelect';

/** "Confirm Won" / "Dismiss" for a sale whose lead is not Won yet (winState = proposed). */
export function WonButtons({ saleId, size = 'xs' }: { saleId: string; size?: 'xs' | 'compact-xs' | 'sm' }) {
  const { t } = useT();
  const qc = useQueryClient();
  const done = (key: 'webSalesLedger.won.confirmed' | 'webSalesLedger.won.dismissed') => {
    notifications.show({ color: 'green', message: t(key) });
    qc.invalidateQueries({ queryKey: ['sales'] });
    qc.invalidateQueries({ queryKey: ['lead'] });
    qc.invalidateQueries({ queryKey: ['leads'] });
  };
  const fail = (e: unknown) =>
    notifications.show({ color: 'red', title: t('webSalesLedger.won.failed'), message: readableApiErrorMessage(e) });
  const confirm = useMutation({
    mutationFn: () => SalesService.confirmWon(saleId),
    onSuccess: () => done('webSalesLedger.won.confirmed'),
    onError: fail,
  });
  const dismiss = useMutation({
    mutationFn: () => SalesService.dismissWon(saleId),
    onSuccess: () => done('webSalesLedger.won.dismissed'),
    onError: fail,
  });
  return (
    <Group gap={6} wrap="nowrap" onClick={(e) => e.stopPropagation()}>
      <Button size={size} color="green" variant="light" loading={confirm.isPending} disabled={dismiss.isPending} onClick={() => confirm.mutate()}>
        {t('webSalesLedger.won.confirm')}
      </Button>
      <Button size={size} variant="subtle" color="gray" loading={dismiss.isPending} disabled={confirm.isPending} onClick={() => dismiss.mutate()}>
        {t('webSalesLedger.won.dismiss')}
      </Button>
    </Group>
  );
}

/** Asks before cancelling a sale (it stays listed as cancelled). */
export function CancelSaleModal({ saleId, opened, onClose }: { saleId: string; opened: boolean; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => SalesService.cancel(saleId, reason.trim() || undefined),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSalesLedger.cancel.done') });
      qc.invalidateQueries({ queryKey: ['sales'] });
      setReason('');
      onClose();
    },
    onError: (e) => notifications.show({ color: 'red', title: t('webSalesLedger.cancel.failed'), message: readableApiErrorMessage(e) }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={<Text fw={600}>{t('webSalesLedger.cancel.title')}</Text>} centered>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t('webSalesLedger.cancel.body')}
        </Text>
        <Textarea label={t('webSalesLedger.cancel.reason')} value={reason} onChange={(e) => setReason(e.currentTarget.value)} maxLength={2000} autosize minRows={2} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('webSalesLedger.cancel.keep')}
          </Button>
          <Button color="red" loading={cancel.isPending} onClick={() => cancel.mutate()}>
            {t('webSalesLedger.detail.cancel')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Links an unlinked sale (or moves a sale) to a lead; the server runs every effect (Won, customer, value). */
export function LinkSaleModal({ saleId, opened, onClose }: { saleId: string; opened: boolean; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [leadId, setLeadId] = useState<string | null>(null);
  const link = useMutation({
    mutationFn: () => SalesService.link(saleId, leadId!),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSalesLedger.link.done') });
      qc.invalidateQueries({ queryKey: ['sales'] });
      setLeadId(null);
      onClose();
    },
    onError: (e) => notifications.show({ color: 'red', title: t('webSalesLedger.link.failed'), message: readableApiErrorMessage(e) }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={<Text fw={600}>{t('webSalesLedger.link.title')}</Text>} centered>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t('webSalesLedger.link.body')}
        </Text>
        <SaleLeadSelect value={leadId} onChange={setLeadId} required />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button disabled={!leadId} loading={link.isPending} onClick={() => link.mutate()}>
            {t('webSalesLedger.link.confirm')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
