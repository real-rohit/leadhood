'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button, Card, MultiSelect, Select, SimpleGrid, Stack, Switch, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { searchLeads } from '@/components/assistant/leadPicks';
import { TradingService, isRouteMissing, type TradingOpsSettings } from '@/services/trading.service';
import { NotLive, errText, tradeCard } from './trading-format';

const OPS_KEY = ['trading', 'ops-settings'] as const;
const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }));

/**
 * Settings → Trading: the owners' daily brief (on / off, hour) and the transporters asked for
 * transport rates (settings.tradingOps, GET/PATCH /trading/ops-settings). Its own save button.
 */
export function TradingOpsSettingsSection({ readOnly }: { readOnly: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const ops = useQuery({ queryKey: OPS_KEY, queryFn: TradingService.opsSettings, retry: false });
  const [form, setForm] = useState<Pick<TradingOpsSettings, 'briefEnabled' | 'briefHour' | 'transporterLeadIds'> | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 300);

  useEffect(() => {
    if (!ops.data) return;
    setForm({ briefEnabled: ops.data.briefEnabled, briefHour: ops.data.briefHour, transporterLeadIds: ops.data.transporterLeadIds });
    setLabels((l) => ({ ...l, ...Object.fromEntries((ops.data.transporters ?? []).map((x) => [x.leadId, x.name || x.leadId])) }));
  }, [ops.data]);

  const leads = useQuery({ queryKey: ['trading', 'transporter-pick', debounced], queryFn: () => searchLeads(debounced, 20), enabled: !readOnly, staleTime: 30_000 });
  useEffect(() => {
    if (leads.data?.length) setLabels((l) => ({ ...l, ...Object.fromEntries(leads.data.map((x) => [x.id, x.phone ? `${x.name} · ${x.phone}` : x.name])) }));
  }, [leads.data]);

  const options = useMemo(() => {
    const ids = new Set([...(form?.transporterLeadIds ?? []), ...(leads.data ?? []).map((x) => x.id)]);
    return [...ids].map((id) => ({ value: id, label: labels[id] || id }));
  }, [form?.transporterLeadIds, leads.data, labels]);

  const save = useMutation({
    mutationFn: () => TradingService.updateOpsSettings(form!),
    onSuccess: (res) => {
      qc.setQueryData(OPS_KEY, res);
      notifications.show({ color: 'green', message: t('app.saved') });
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });

  return (
    <Card padding="lg" radius="md" style={tradeCard}>
      <Stack gap="sm">
        <div>
          <Text fw={700}>{t('webTrading.ops.title')}</Text>
          {!readOnly ? (
            <Text size="xs" c="dimmed">
              {t('webTrading.ops.hint')}
            </Text>
          ) : null}
        </div>
        {ops.isError ? (
          isRouteMissing(ops.error) ? (
            <NotLive t={t} />
          ) : (
            <Text size="sm" c="red">
              {errText(ops.error, t)}
            </Text>
          )
        ) : !form ? (
          <Text size="sm" c="dimmed">
            {t('app.loading')}
          </Text>
        ) : (
          <>
            <Switch label={t('webTrading.ops.briefOn')} checked={form.briefEnabled} onChange={(e) => setForm({ ...form, briefEnabled: e.currentTarget.checked })} disabled={readOnly} />
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <Select
                label={t('webTrading.ops.briefHour')}
                description={t('webTrading.ops.briefHourHint', { tz: ops.data?.timezone || 'Asia/Kolkata' })}
                data={HOURS}
                value={String(form.briefHour)}
                onChange={(v) => v !== null && setForm({ ...form, briefHour: Number(v) })}
                allowDeselect={false}
                disabled={readOnly || !form.briefEnabled}
              />
            </SimpleGrid>
            <MultiSelect
              label={t('webTrading.ops.transporters')}
              description={t('webTrading.ops.transportersHint')}
              placeholder={form.transporterLeadIds.length ? undefined : t('webTrading.ops.transportersPh')}
              data={options}
              value={form.transporterLeadIds}
              onChange={(v) => setForm({ ...form, transporterLeadIds: v.slice(0, 10) })}
              searchable
              searchValue={search}
              onSearchChange={setSearch}
              filter={({ options: o }) => o}
              maxValues={10}
              nothingFoundMessage={t('app.noResults')}
              clearable
              disabled={readOnly}
            />
            {!readOnly ? (
              <Button w="fit-content" variant="light" loading={save.isPending} onClick={() => save.mutate()}>
                {t('webTrading.ops.save')}
              </Button>
            ) : null}
          </>
        )}
      </Stack>
    </Card>
  );
}
