'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Group, Loader, Select, SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { readableApiErrorMessage } from '@/utils/api';
import {
  SALES_KEYS,
  SALE_MAPPING_KEYS,
  SalesService,
  isSalesModuleOff,
  type SaleFormMapping,
} from '@/services/sales.service';
import { SALE_STATUS, useSalesSettings } from './sales-format';
import { AmountQuestionsHelper } from './AmountQuestionsHelper';

/**
 * Form editor → "Records a sale": entries of this form become sales, with each sale part read from a
 * question. Nothing is pre-selected. Owner / admin change it; hidden while the sales ledger is off.
 */
export function FormSaleMappingCard({ formId, readOnly }: { formId?: string | null; readOnly?: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const role = useAuthStore((s) => s.userProfile?.role);
  const isSuperAdmin = useAuthStore((s) => !!s.userProfile?.isSuperAdmin);
  const canAdmin = (isSuperAdmin || role === 'owner' || role === 'admin') && !readOnly;
  const settingsQ = useSalesSettings();
  const on = Boolean(settingsQ.data?.moduleOn);
  const formsQ = useQuery({
    queryKey: SALES_KEYS.forms,
    queryFn: () => SalesService.forms(),
    enabled: on && Boolean(formId),
    retry: false,
  });
  const form = formsQ.data?.find((f) => f.formId === formId) ?? null;
  const [recordsSale, setRecordsSale] = useState(false);
  const [mapping, setMapping] = useState<SaleFormMapping>({});
  useEffect(() => {
    if (form) {
      setRecordsSale(form.recordsSale);
      setMapping(form.mapping ?? {});
    }
    // Reset when the saved mapping changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form?.formId, form?.recordsSale, JSON.stringify(form?.mapping ?? {})]);

  const save = useMutation({
    mutationFn: () => SalesService.saveForm(formId!, { recordsSale, mapping }),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSalesLedger.form.saved') });
      qc.invalidateQueries({ queryKey: SALES_KEYS.forms });
    },
    onError: (e) => notifications.show({ color: 'red', title: t('webSalesLedger.form.saveFailed'), message: readableApiErrorMessage(e) }),
  });

  if (!on || (formsQ.isError && isSalesModuleOff(formsQ.error))) return null;

  const header = (
    <div>
      <Text fw={600}>{t('webSalesLedger.form.title')}</Text>
      <Text size="xs" c="dimmed">
        {t('webSalesLedger.form.hint')}
      </Text>
    </div>
  );

  if (!formId) {
    return (
      <Card withBorder p="lg">
        <Stack gap="xs">
          {header}
          <Text size="sm" c="dimmed">
            {t('webSalesLedger.form.saveFirst')}
          </Text>
        </Stack>
      </Card>
    );
  }

  const questions = (form?.questions ?? []).map((q) => ({ value: q.key, label: q.label || q.key }));
  const dirty =
    !!form && (recordsSale !== form.recordsSale || JSON.stringify(mapping) !== JSON.stringify(form.mapping ?? {}));
  const set = (key: keyof SaleFormMapping, v: string | null) =>
    setMapping((prev) => {
      const next = { ...prev } as Record<string, string>;
      if (v) next[key] = v;
      else delete next[key];
      return next as SaleFormMapping;
    });

  return (
    <Card withBorder p="lg">
      <Stack gap="md">
        {header}
        {formsQ.isLoading ? (
          <Loader size="sm" />
        ) : formsQ.isError ? (
          <Alert color="red" variant="light" title={t('webSalesLedger.form.loadFailed')}>
            {readableApiErrorMessage(formsQ.error)}
          </Alert>
        ) : !form ? (
          <Text size="sm" c="dimmed">
            {t('webSalesLedger.form.saveFirst')}
          </Text>
        ) : (
          <>
            {!canAdmin && (
              <Text size="xs" c="dimmed">
                {t('webSalesLedger.form.readOnly')}
              </Text>
            )}
            <Switch
              checked={recordsSale}
              onChange={(e) => setRecordsSale(e.currentTarget.checked)}
              disabled={!canAdmin}
              label={t('webSalesLedger.form.switch')}
            />
            {recordsSale && (
              <>
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  {SALE_MAPPING_KEYS.map((k) => (
                    <Select
                      key={k}
                      size="xs"
                      label={t(`webSalesLedger.map.${k}` as AppKey)}
                      placeholder={t('webSalesLedger.form.pickQuestion')}
                      data={questions}
                      value={mapping[k] ?? null}
                      onChange={(v) => set(k, v)}
                      clearable
                      searchable
                      disabled={!canAdmin}
                    />
                  ))}
                  <TextInput
                    size="xs"
                    label={t('webSalesLedger.form.fixedUnit')}
                    description={t('webSalesLedger.form.fixedUnitHint')}
                    value={mapping.fixedUnit ?? ''}
                    onChange={(e) => set('fixedUnit', e.currentTarget.value.slice(0, 24) || null)}
                    disabled={!canAdmin}
                  />
                  <TextInput
                    size="xs"
                    label={t('webSalesValue.form.fixedCurrency')}
                    description={t('webSalesValue.form.fixedCurrencyHint')}
                    placeholder={settingsQ.data?.defaultCurrency || 'INR'}
                    value={mapping.fixedCurrency ?? ''}
                    onChange={(e) => set('fixedCurrency', e.currentTarget.value.toUpperCase().slice(0, 3) || null)}
                    maxLength={3}
                    disabled={!canAdmin}
                  />
                  <Select
                    size="xs"
                    label={t('webSalesLedger.form.status')}
                    placeholder={t(SALE_STATUS.booked.label)}
                    data={(['booked', 'dispatched', 'paid'] as const).map((s) => ({ value: s, label: t(SALE_STATUS[s].label) }))}
                    value={mapping.status ?? null}
                    onChange={(v) => set('status', v)}
                    clearable
                    disabled={!canAdmin}
                  />
                </SimpleGrid>
                <Text size="xs" c="dimmed">
                  {t('webSalesLedger.form.newQuestions')}
                </Text>
                {canAdmin && form.recordsSale && <AmountQuestionsHelper formId={formId} dirty={dirty} />}
              </>
            )}
            {canAdmin && (
              <Group justify="flex-end">
                <Button size="xs" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
                  {t('webSalesLedger.form.save')}
                </Button>
              </Group>
            )}
          </>
        )}
      </Stack>
    </Card>
  );
}
