'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Alert, Button, Card, Group, NumberInput, Select, Skeleton, Stack, Switch, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { SALES_KEYS, SalesValueApi, type SalesValueSettings } from '@/services/sales.service';

const cardStyle = { background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' };
const CUR = /^[A-Z]{3}$/;

/**
 * Settings → Sales → Sale values (package S3): estimates, the group bot's question, the confirm
 * reminder, the reporting currency and its exchange rates. All off by default.
 */
export function SalesValueSettingsCard({ canAdmin }: { canAdmin: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SALES_KEYS.valueSettings, queryFn: () => SalesValueApi.settings(), retry: false });
  const [draft, setDraft] = useState<SalesValueSettings | null>(null);
  const [rates, setRates] = useState<Array<{ currency: string; rate: number | '' }>>([]);
  useEffect(() => {
    if (q.data) {
      setDraft(q.data);
      setRates(Object.entries(q.data.fxRates).map(([currency, rate]) => ({ currency, rate })));
    }
  }, [q.data]);
  const reminderQ = useQuery({
    queryKey: SALES_KEYS.reminder,
    queryFn: () => SalesValueApi.reminder(),
    enabled: canAdmin && !!q.data?.moduleOn,
    retry: false,
  });

  const save = useMutation({
    mutationFn: () => {
      const d = draft!;
      const fx = Object.fromEntries(rates.filter((r) => CUR.test(r.currency) && typeof r.rate === 'number' && r.rate > 0).map((r) => [r.currency, r.rate as number]));
      const removed = Object.keys(q.data?.fxRates ?? {}).filter((c) => !(c in fx));
      return SalesValueApi.updateSettings({
        estimateMissing: d.estimateMissing,
        askInGroup: d.askInGroup,
        digest: d.digest,
        digestToSalesperson: d.digestToSalesperson,
        digestToOwner: d.digestToOwner,
        reportingCurrency: d.reportingCurrency || null,
        fxRates: fx,
        ...(removed.length ? { fxRatesRemove: removed } : {}),
      });
    },
    onSuccess: (next) => {
      qc.setQueryData(SALES_KEYS.valueSettings, next);
      qc.invalidateQueries({ queryKey: SALES_KEYS.all });
      notifications.show({ color: 'green', message: t('webSalesLedger.settings.saved') });
    },
    onError: (e) => notifications.show({ color: 'red', title: t('webSalesLedger.settings.saveFailed'), message: readableApiErrorMessage(e) }),
  });

  if (q.isLoading || (!draft && !q.isError)) return <Skeleton h={200} radius="md" />;
  if (q.isError || !draft)
    return (
      <Alert color="red" variant="light" title={t('webSalesLedger.settings.loadFailed')}>
        {readableApiErrorMessage(q.error)}
      </Alert>
    );

  const reportingOk = !draft.reportingCurrency || CUR.test(draft.reportingCurrency);
  const ratesOk = rates.every((r) => CUR.test(r.currency) && typeof r.rate === 'number' && r.rate > 0);
  const set = (p: Partial<SalesValueSettings>) => setDraft({ ...draft, ...p });

  return (
    <Card padding="lg" radius="md" style={cardStyle}>
      <Stack gap="md">
        <div>
          <Text fw={600}>{t('webSalesValue.settings.title')}</Text>
          <Text size="sm" c="dimmed">
            {t('webSalesValue.settings.intro')}
          </Text>
        </div>
        <Switch
          checked={draft.estimateMissing}
          disabled={!canAdmin}
          onChange={(e) => set({ estimateMissing: e.currentTarget.checked })}
          label={t('webSalesValue.settings.estimate')}
          description={t('webSalesValue.settings.estimateHint')}
        />
        <Switch
          checked={draft.askInGroup}
          disabled={!canAdmin}
          onChange={(e) => set({ askInGroup: e.currentTarget.checked })}
          label={t('webSalesValue.settings.ask')}
          description={t('webSalesValue.settings.askHint')}
        />
        <Stack gap="xs">
          <Select
            label={t('webSalesValue.settings.digest')}
            description={t('webSalesValue.settings.digestHint')}
            data={[
              { value: 'off', label: t('webSalesValue.settings.digestOff') },
              { value: 'daily', label: t('webSalesValue.settings.digestDaily') },
              { value: 'weekly', label: t('webSalesValue.settings.digestWeekly') },
            ]}
            value={draft.digest}
            onChange={(v) => set({ digest: (v as SalesValueSettings['digest']) || 'off' })}
            disabled={!canAdmin}
            allowDeselect={false}
            maw={320}
          />
          {draft.digest !== 'off' && (
            <Group gap="lg">
              <Switch
                size="sm"
                checked={draft.digestToSalesperson}
                disabled={!canAdmin}
                onChange={(e) => set({ digestToSalesperson: e.currentTarget.checked })}
                label={t('webSalesValue.settings.digestSalesperson')}
              />
              <Switch
                size="sm"
                checked={draft.digestToOwner}
                disabled={!canAdmin}
                onChange={(e) => set({ digestToOwner: e.currentTarget.checked })}
                label={t('webSalesValue.settings.digestOwner')}
              />
            </Group>
          )}
          {reminderQ.data && (
            <Text size="xs" c="dimmed">
              {t('webSalesValue.settings.reminderNow', {
                estimated: reminderQ.data.total.estimated,
                missing: reminderQ.data.total.missing,
              })}
            </Text>
          )}
        </Stack>
        <Stack gap="xs">
          <TextInput
            label={t('webSalesValue.settings.reporting')}
            description={t('webSalesValue.settings.reportingHint')}
            placeholder={t('webSalesValue.settings.reportingNone')}
            value={draft.reportingCurrency ?? ''}
            onChange={(e) => set({ reportingCurrency: e.currentTarget.value.toUpperCase().slice(0, 3) || null })}
            maxLength={3}
            disabled={!canAdmin}
            error={!reportingOk ? 'INR' : undefined}
            maw={320}
          />
          {draft.reportingCurrency && (
            <Stack gap={6}>
              <Text size="sm" fw={500}>
                {t('webSalesValue.settings.rates', { currency: draft.reportingCurrency })}
              </Text>
              {rates.length === 0 && (
                <Text size="xs" c="dimmed">
                  {t('webSalesValue.settings.ratesNone')}
                </Text>
              )}
              {rates.map((r, i) => (
                <Group key={i} gap="xs" wrap="nowrap">
                  <Text size="sm">1</Text>
                  <TextInput
                    size="xs"
                    w={80}
                    placeholder="USD"
                    aria-label={t('webSalesValue.settings.rateCurrency')}
                    value={r.currency}
                    onChange={(e) => setRates(rates.map((x, j) => (j === i ? { ...x, currency: e.currentTarget.value.toUpperCase().slice(0, 3) } : x)))}
                    disabled={!canAdmin}
                    error={r.currency && !CUR.test(r.currency) ? ' ' : undefined}
                  />
                  <Text size="sm">=</Text>
                  <NumberInput
                    size="xs"
                    w={120}
                    min={0}
                    decimalScale={6}
                    hideControls
                    aria-label={t('webSalesValue.settings.rateValue')}
                    value={r.rate}
                    onChange={(v) => setRates(rates.map((x, j) => (j === i ? { ...x, rate: typeof v === 'number' ? v : '' } : x)))}
                    disabled={!canAdmin}
                  />
                  <Text size="sm">{draft.reportingCurrency}</Text>
                  {canAdmin && (
                    <ActionIcon variant="subtle" color="gray" aria-label={t('webSalesValue.settings.rateRemove')} onClick={() => setRates(rates.filter((_, j) => j !== i))}>
                      <IconTrash size={14} />
                    </ActionIcon>
                  )}
                </Group>
              ))}
              {canAdmin && (
                <Group>
                  <Button size="xs" variant="subtle" leftSection={<IconPlus size={14} />} onClick={() => setRates([...rates, { currency: '', rate: '' }])}>
                    {t('webSalesValue.settings.rateAdd')}
                  </Button>
                </Group>
              )}
            </Stack>
          )}
        </Stack>
        {canAdmin && (
          <Group justify="flex-end">
            <Button disabled={!reportingOk || !ratesOk} loading={save.isPending} onClick={() => save.mutate()}>
              {t('webSalesLedger.settings.save')}
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}
