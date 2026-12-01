'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Group, Modal, NumberInput, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import api, { readableApiErrorMessage } from '@/utils/api';

/**
 * "Mark as customer" asks for the sale amount, or the person skips it on purpose (package S3). Used
 * where a lead moves to a Won stage outside the lead pages (the chat's lead card).
 */
export function MarkCustomerValueModal({
  leadId,
  opened,
  onClose,
  onDone,
}: {
  leadId: string | null;
  opened: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useT();
  const [amount, setAmount] = useState<number | ''>('');
  useEffect(() => {
    if (opened) setAmount('');
  }, [opened]);
  const mark = useMutation({
    mutationFn: (value: number | null) =>
      api.post(`/leads/${leadId}/mark-customer`, value === null ? { valueSkipped: true } : { value }),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSales.leadDetail.markedCustomer') });
      onDone();
    },
    onError: (e) => notifications.show({ color: 'red', title: t('webSales.leadDetail.markCustomerFailed'), message: readableApiErrorMessage(e) }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={t('webSales.leadDetail.markCustomerTitle')} centered>
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t('webSales.leadDetail.saleAmountHint')}
        </Text>
        <NumberInput
          label={t('webSalesValue.markCustomer.amount')}
          placeholder={t('webSales.leadDetail.eg250000')}
          min={1}
          thousandSeparator=","
          value={amount}
          onChange={(v) => setAmount(typeof v === 'number' ? v : '')}
          data-autofocus
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button variant="subtle" color="gray" disabled={mark.isPending} onClick={() => mark.mutate(null)}>
            {t('webSalesValue.markCustomer.skip')}
          </Button>
          <Button
            loading={mark.isPending}
            disabled={!(typeof amount === 'number' && amount > 0)}
            onClick={() => typeof amount === 'number' && mark.mutate(amount)}
          >
            {t('webSales.leadDetail.markCustomer')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
