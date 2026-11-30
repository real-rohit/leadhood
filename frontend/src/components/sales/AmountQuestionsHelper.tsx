'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCurrencyRupee } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { SALES_KEYS, SalesValueApi } from '@/services/sales.service';

/**
 * Package S3: "Add rate and amount questions" on a form that records a sale. Shows what is added (rate
 * per unit, amount = quantity × rate when left empty, the org currency), then adds it in one click.
 */
export function AmountQuestionsHelper({ formId, dirty }: { formId: string; dirty: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const plan = useQuery({
    queryKey: SALES_KEYS.amountPlan(formId),
    queryFn: () => SalesValueApi.amountPlan(formId),
    enabled: open,
    retry: false,
  });
  const apply = useMutation({
    mutationFn: () => SalesValueApi.addAmountQuestions(formId),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSalesValue.form.added') });
      qc.invalidateQueries({ queryKey: SALES_KEYS.all });
      qc.invalidateQueries({ queryKey: ['ops-form'] });
      qc.invalidateQueries({ queryKey: ['operations'] });
      setOpen(false);
    },
    onError: (e) => notifications.show({ color: 'red', title: t('webSalesValue.form.addFailed'), message: readableApiErrorMessage(e) }),
  });
  const p = plan.data;
  return (
    <>
      <Group gap="xs">
        <Button size="xs" variant="light" leftSection={<IconCurrencyRupee size={14} />} disabled={dirty} onClick={() => setOpen(true)}>
          {t('webSalesValue.form.addButton')}
        </Button>
        <Text size="xs" c="dimmed">
          {dirty ? t('webSalesValue.form.saveFirst') : t('webSalesValue.form.addHint')}
        </Text>
      </Group>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('webSalesValue.form.addTitle')} centered>
        {plan.isLoading ? (
          <Group justify="center" p="md">
            <Loader size="sm" />
          </Group>
        ) : plan.isError || !p ? (
          <Alert color="red" variant="light">
            {readableApiErrorMessage(plan.error)}
          </Alert>
        ) : (
          <Stack gap="sm">
            {p.add.length === 0 ? (
              <Text size="sm">{t('webSalesValue.form.already')}</Text>
            ) : (
              <>
                <Text size="sm">{t('webSalesValue.form.willAdd', { form: p.formName })}</Text>
                <Stack gap={6}>
                  {p.add.map((q) => (
                    <div key={q.key}>
                      <Text size="sm" fw={500}>
                        {q.label}
                      </Text>
                      {q.helpText && (
                        <Text size="xs" c="dimmed">
                          {q.helpText}
                        </Text>
                      )}
                    </div>
                  ))}
                </Stack>
                {!p.quantityKey && (
                  <Alert variant="light" color="yellow">
                    {t('webSalesValue.form.noQuantity')}
                  </Alert>
                )}
              </>
            )}
            <Text size="xs" c="dimmed">
              {t('webSalesValue.form.currencyNote', { currency: p.currency })}
            </Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setOpen(false)}>
                {t('app.cancel')}
              </Button>
              <Button loading={apply.isPending} disabled={p.nothingToAdd} onClick={() => apply.mutate()}>
                {t('webSalesValue.form.addConfirm')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  );
}
