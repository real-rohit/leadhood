'use client';

import React, { useMemo, useState } from 'react';
import {
  Autocomplete,
  Badge,
  Button,
  Card,
  Center,
  Drawer,
  Group,
  Loader,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { Bar, BarChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import api from '@/utils/api';
import {
  OpsFormsService,
  type OpsStockMove,
  type OpsStockOverviewItem,
} from '@/services/operations.service';
import { useT } from '@/i18n/app';

const money = (n: number) => `₹ ${Math.round(n).toLocaleString('en-IN')}`;
const qtyText = (n: number | string) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 3 });

type Status = 'empty' | 'low' | 'watch' | 'ok' | 'idle';

function statusOf(item: OpsStockOverviewItem): Status {
  const onHand = Number(item.onHand);
  if (onHand <= 0) return 'empty';
  // The owner's reorder level wins over the days-left guess.
  if (item.reorderLevel != null && item.reorderLevel !== '') {
    const level = Number(item.reorderLevel);
    if (onHand <= level) return 'low';
    if (onHand <= level * 1.5) return 'watch';
    if (item.daysLeft == null) return 'idle';
    return 'ok';
  }
  if (item.daysLeft == null) return 'idle';
  if (item.daysLeft < 7) return 'low';
  if (item.daysLeft < 15) return 'watch';
  return 'ok';
}

const STATUS_COLOR: Record<Status, string> = {
  empty: 'danger',
  low: 'danger',
  watch: 'caution',
  ok: 'success',
  idle: 'gray',
};

/** Owner view of stock: value, money in and out, and how long each item will last. */
export function OpsStockOverview() {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<string>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const overview = useQuery({
    queryKey: ['ops-stock-overview'],
    queryFn: () => OpsFormsService.stockOverview(),
  });
  const orgSettings = useQuery({
    queryKey: ['organization-settings'],
    queryFn: () => api.get<Record<string, unknown>>('/organizations/settings'),
    staleTime: 5 * 60_000,
  });
  const waOn = (orgSettings.data as Record<string, unknown> | undefined)?.opsStockAlertWhatsapp !== false;
  const toggleWa = useMutation({
    mutationFn: (on: boolean) => api.patch('/organizations/settings', { opsStockAlertWhatsapp: on }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['organization-settings'] }),
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });

  const statusLabel: Record<Status, string> = {
    empty: t('webWork.opsUi.stStatusEmpty'),
    low: t('webWork.opsUi.stStatusLow'),
    watch: t('webWork.opsUi.stStatusWatch'),
    ok: t('webWork.opsUi.stStatusOk'),
    idle: t('webWork.opsUi.stStatusIdle'),
  };

  const items = overview.data?.items ?? [];
  const lowCount = items.filter((i) => ['empty', 'low'].includes(statusOf(i))).length;
  const topUse = [...items].sort((a, b) => b.outAmount30 - a.outAmount30)[0];
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items
      .filter((item) => {
        if (needle) {
          const hay = [item.name, ...(item.aliases ?? [])].join(' ').toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        const s = statusOf(item);
        if (filter === 'low') return s === 'empty' || s === 'low' || s === 'watch';
        if (filter === 'idle') return s === 'idle';
        return true;
      })
      .sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
  }, [items, q, filter]);

  if (overview.isLoading) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (overview.isError) {
    return <Text c="danger">{(overview.error as Error).message}</Text>;
  }
  const totals = overview.data!.totals;

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {t('webWork.opsUi.stOverviewIntro')}
      </Text>
      <SimpleGrid cols={{ base: 2, md: 5 }}>
        <Stat label={t('webWork.opsUi.stStockValue')} value={money(totals.stockValue)} hint={t('webWork.opsUi.stItemsCount', { n: totals.items })} />
        <Stat label={t('webWork.opsUi.stInMonth')} value={money(totals.inMonth)} hint={t('webWork.opsUi.stThisMonth')} />
        <Stat label={t('webWork.opsUi.stOutMonth')} value={money(totals.outMonth)} hint={t('webWork.opsUi.stThisMonth')} />
        <Stat
          label={t('webWork.opsUi.stWasteMonth')}
          value={money(totals.wasteMonth)}
          hint={
            totals.outMonth > 0
              ? t('webWork.opsUi.stWasteShare', { pct: ((totals.wasteMonth / totals.outMonth) * 100).toFixed(1) })
              : t('webWork.opsUi.stThisMonth')
          }
          danger={totals.wasteMonth > 0}
        />
        <Stat
          label={t('webWork.opsUi.stRunningLow')}
          value={String(lowCount)}
          hint={topUse && topUse.outAmount30 > 0 ? t('webWork.opsUi.stTopUse', { name: topUse.name }) : '—'}
          danger={lowCount > 0}
        />
      </SimpleGrid>

      <Group justify="space-between">
        <Group gap="md">
        <TextInput placeholder={t('webWork.opsUi.stSearchItems')} value={q} onChange={(e) => setQ(e.currentTarget.value)} w={260} />
          <Switch
            label={t('webWork.opsUi.stWaAlerts')}
            description={t('webWork.opsUi.stWaAlertsHelp')}
            checked={waOn}
            disabled={orgSettings.isLoading || toggleWa.isPending}
            onChange={(e) => toggleWa.mutate(e.currentTarget.checked)}
          />
        </Group>
        <SegmentedControl
          value={filter}
          onChange={setFilter}
          data={[
            { value: 'all', label: t('webWork.opsUi.stFilterAll') },
            { value: 'low', label: t('webWork.opsUi.stFilterLow') },
            { value: 'idle', label: t('webWork.opsUi.stFilterIdle') },
          ]}
        />
      </Group>

      {items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webWork.opsUi.stNoItemsYet')}
        </Text>
      ) : (
        <Table highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webWork.opsUi.stItem')}</Table.Th>
              <Table.Th>{t('webWork.opsUi.stRemaining')}</Table.Th>
              <Table.Th>{t('webWork.opsUi.stValue')}</Table.Th>
              <Table.Th>{t('webWork.opsUi.stUsed30')}</Table.Th>
              <Table.Th>{t('webWork.opsUi.stDaysLeft')}</Table.Th>
              <Table.Th>{t('webWork.opsUi.stStatus')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {shown.map((item) => {
              const s = statusOf(item);
              return (
                <Table.Tr key={item.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(item.id)}>
                  <Table.Td>
                    <Text fw={500}>{item.name}</Text>
                    <Text size="xs" c="dimmed">
                      ₹ {item.avgRate} / {item.unit}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {qtyText(item.onHand)} {item.unit}
                  </Table.Td>
                  <Table.Td>{money(item.value)}</Table.Td>
                  <Table.Td>
                    {qtyText(item.out30)} {item.unit}
                    {item.outAmount30 > 0 && (
                      <Text size="xs" c="dimmed">
                        {money(item.outAmount30)}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>{item.daysLeft == null ? '—' : t('webWork.opsUi.stDays', { n: item.daysLeft })}</Table.Td>
                  <Table.Td>
                    <Badge color={STATUS_COLOR[s]} variant="light">
                      {statusLabel[s]}
                    </Badge>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      )}

      <OpsStockItemDrawer itemId={openId} onClose={() => setOpenId(null)} />
    </Stack>
  );
}

function Stat({ label, value, hint, danger }: { label: string; value: string; hint?: string; danger?: boolean }) {
  return (
    <Card withBorder p="sm">
      <Text size="xs" c="dimmed" tt="uppercase">
        {label}
      </Text>
      <Text size="xl" fw={700} c={danger ? 'danger' : undefined}>
        {value}
      </Text>
      {hint && (
        <Text size="xs" c="dimmed" truncate>
          {hint}
        </Text>
      )}
    </Card>
  );
}

/** One item: its ledger, last 30 days of use, and the owner's own changes. */
export function OpsStockItemDrawer({ itemId, onClose }: { itemId: string | null; onClose: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<'in' | 'out' | 'waste' | 'count'>('in');
  const [vendor, setVendor] = useState('');
  const [billNo, setBillNo] = useState('');
  const [loc, setLoc] = useState<string | null>(null);
  const [lotPick, setLotPick] = useState<string | null>(null);
  const [lotCode, setLotCode] = useState('');
  const [tFrom, setTFrom] = useState<string | null>(null);
  const [tTo, setTTo] = useState<string | null>(null);
  const [tQty, setTQty] = useState<number | string>('');
  const [editLead, setEditLead] = useState<number | string | null>(null);
  const [qty, setQty] = useState<number | string>('');
  const [rate, setRate] = useState<number | string>('');
  const [reason, setReason] = useState('');
  const [editName, setEditName] = useState<string | null>(null);
  const [editUnit, setEditUnit] = useState<string | null>(null);
  const [editRate, setEditRate] = useState<number | string>('');
  const [editLevel, setEditLevel] = useState<number | string | null>(null);

  const ledger = useQuery({
    queryKey: ['ops-stock-ledger', itemId],
    queryFn: () => OpsFormsService.stockLedger(itemId!),
    enabled: !!itemId,
  });
  const units = useQuery({ queryKey: ['ops-units'], queryFn: () => OpsFormsService.listUnits() });
  const places = useQuery({
    queryKey: ['ops-stock-places', itemId],
    queryFn: () => OpsFormsService.stockPlaces(itemId!),
    enabled: !!itemId,
  });
  const locations = useQuery({ queryKey: ['ops-stock-locations'], queryFn: () => OpsFormsService.stockLocations() });
  const locOptions = (locations.data ?? [])
    .filter((l) => !l.archivedAt)
    .map((l) => ({ value: l.id, label: l.isDefault ? `${l.name} ★` : l.name }));
  const rates = useQuery({
    queryKey: ['ops-stock-rates', itemId],
    queryFn: () => OpsFormsService.stockRateHistory(itemId!),
    enabled: !!itemId,
  });
  const item = ledger.data?.item;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['ops-stock-ledger', itemId] });
    queryClient.invalidateQueries({ queryKey: ['ops-stock-overview'] });
    queryClient.invalidateQueries({ queryKey: ['ops-stock-items'] });
    queryClient.invalidateQueries({ queryKey: ['ops-stock-rates', itemId] });
    queryClient.invalidateQueries({ queryKey: ['ops-stock-places', itemId] });
    queryClient.invalidateQueries({ queryKey: ['ops-stock-locations'] });
  };

  const move = useMutation({
    mutationFn: () =>
      OpsFormsService.manualStockMove(itemId!, {
        kind,
        qty: Number(qty),
        rate: kind === 'in' && rate !== '' ? Number(rate) : undefined,
        reason: reason.trim(),
        vendorName: kind === 'in' ? vendor.trim() || undefined : undefined,
        billNo: kind === 'in' ? billNo.trim() || undefined : undefined,
        locationId: loc,
        lotId: kind === 'out' || kind === 'waste' ? lotPick : undefined,
        lotCode: kind === 'in' ? lotCode.trim() || undefined : undefined,
      }),
    onSuccess: () => {
      setQty('');
      setRate('');
      setReason('');
      setVendor('');
      setBillNo('');
      setLotPick(null);
      setLotCode('');
      notifications.show({ color: 'success', message: t('webWork.opsUi.stMoveSaved') });
      refresh();
    },
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });

  const save = useMutation({
    mutationFn: () =>
      OpsFormsService.updateStockItem(itemId!, {
        name: (editName ?? item!.name).trim(),
        unit: (editUnit ?? item!.unit).trim(),
        onHand: Number(item!.onHand),
        avgRate: editRate === '' ? Number(item!.avgRate) : Number(editRate),
        reorderLevel:
          editLevel === null
            ? undefined
            : editLevel === ''
              ? null
              : Number(editLevel),
        leadDays: editLead === null ? undefined : editLead === '' ? null : Number(editLead),
      }),
    onSuccess: () => {
      setEditName(null);
      setEditUnit(null);
      setEditRate('');
      setEditLevel(null);
      setEditLead(null);
      notifications.show({ color: 'success', message: t('webWork.opsUi.stMoveSaved') });
      refresh();
    },
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });

  const [today] = useState(() => Date.now());
  const chart = useMemo(() => {
    const days: { day: string; used: number }[] = [];
    const byDay = new Map<string, number>();
    for (const m of ledger.data?.moves ?? []) {
      if (m.direction !== 'out') continue;
      const key = new Date(m.createdAt).toISOString().slice(0, 10);
      byDay.set(key, (byDay.get(key) ?? 0) + Number(m.qty));
    }
    for (let i = 29; i >= 0; i--) {
      const d = new Date(today - i * 86400000);
      const key = d.toISOString().slice(0, 10);
      days.push({ day: key.slice(5), used: Math.round((byDay.get(key) ?? 0) * 1000) / 1000 });
    }
    return days;
  }, [ledger.data, today]);

  const source = (m: OpsStockMove) => {
    const bits = [
      m.formName,
      m.vendorName,
      m.billNo ? `#${m.billNo}` : null,
      m.reason || (m.formName ? m.note : m.note || null),
      ...Object.entries(m.dimensions ?? {}).map(([k, v]) => `${k}: ${v}`),
    ].filter(Boolean);
    return bits.join(' · ') || '—';
  };

  return (
    <Drawer opened={!!itemId} onClose={onClose} position="right" size="xl" title={item?.name ?? ''}>
      {ledger.isLoading || !item ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : (
        <Stack gap="md">
          <SimpleGrid cols={3}>
            <Stat label={t('webWork.opsUi.stRemaining')} value={`${qtyText(item.onHand)} ${item.unit}`} />
            <Stat label={t('webWork.opsUi.stAvgRate')} value={`₹ ${item.avgRate}`} />
            <Stat label={t('webWork.opsUi.stValue')} value={money(Number(item.onHand) * Number(item.avgRate))} />
          </SimpleGrid>

          <div>
            <Text fw={600} size="sm" mb={4}>
              {t('webWork.opsUi.stUseChart')}
            </Text>
            <div style={{ width: '100%', height: 140 }}>
              <ResponsiveContainer>
                <BarChart data={chart}>
                  <XAxis dataKey="day" fontSize={10} interval={4} />
                  <YAxis fontSize={10} width={40} />
                  <Tooltip formatter={(v) => `${v} ${item.unit}`} />
                  <Bar dataKey="used" fill="var(--mantine-color-primary-6)" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {(rates.data?.points ?? []).length > 0 && (
            <div>
              <Group justify="space-between" mb={4}>
                <Text fw={600} size="sm">
                  {t('webWork.opsUi.stRateHistory')}
                </Text>
                {rates.data?.lastChangePct != null && rates.data.lastChangePct !== 0 && (
                  <Badge color={rates.data.lastChangePct > 0 ? 'danger' : 'success'} variant="light">
                    {t('webWork.opsUi.stRateChange', {
                      pct: `${rates.data.lastChangePct > 0 ? '+' : ''}${rates.data.lastChangePct}`,
                    })}
                  </Badge>
                )}
              </Group>
              <div style={{ width: '100%', height: 120 }}>
                <ResponsiveContainer>
                  <LineChart
                    data={rates.data!.points.map((p) => ({
                      day: new Date(p.createdAt).toISOString().slice(5, 10),
                      rate: p.rate,
                      vendor: p.vendorName || '—',
                    }))}
                  >
                    <XAxis dataKey="day" fontSize={10} />
                    <YAxis fontSize={10} width={48} />
                    <Tooltip formatter={(v) => `₹ ${v}`} />
                    <Line type="monotone" dataKey="rate" stroke="var(--mantine-color-primary-6)" dot />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <Group gap={6} mt={4}>
                {rates.data!.vendors.map((v) => (
                  <Badge key={v.vendor} variant="outline">
                    {v.vendor}: ₹{v.rate}
                  </Badge>
                ))}
              </Group>
            </div>
          )}

          <Card withBorder p="sm">
            <Group justify="space-between" mb="xs">
              <Text fw={600} size="sm">
                {t('webWork.opsUi.stWhere')}
              </Text>
              <Switch
                label={t('webWork.opsUi.stTrackLots')}
                description={t('webWork.opsUi.stTrackLotsHelp')}
                checked={!!item.trackLots}
                onChange={async (e) => {
                  const on = e.currentTarget.checked;
                  try {
                    await OpsFormsService.setTrackLots(item.id, on);
                    refresh();
                  } catch (err) {
                    notifications.show({ color: 'danger', message: (err as Error).message });
                  }
                }}
              />
            </Group>
            <Group gap={6} mb="xs">
              {(places.data?.balances ?? []).map((b) => (
                <Badge key={b.locationId} variant="light" size="lg">
                  {b.name}: {qtyText(b.onHand)} {item.unit}
                </Badge>
              ))}
            </Group>
            {item.trackLots && (places.data?.lots ?? []).length > 0 && (
              <Table fz="xs" mb="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webWork.opsUi.stLot')}</Table.Th>
                    <Table.Th>{t('webWork.opsUi.stRemaining')}</Table.Th>
                    <Table.Th>{t('webWork.opsUi.stAvgRate')}</Table.Th>
                    <Table.Th>{t('webWork.opsUi.stVendor')}</Table.Th>
                    <Table.Th>{t('webWork.opsUi.stLocation')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {places.data!.lots.map((l) => (
                    <Table.Tr key={l.id}>
                      <Table.Td>
                        {l.code}
                        <Text size="xs" c="dimmed">
                          {new Date(l.receivedAt).toLocaleDateString('en-IN')}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        {qtyText(l.onHand)} / {qtyText(l.qtyIn)}
                      </Table.Td>
                      <Table.Td>₹ {l.rate}</Table.Td>
                      <Table.Td>{l.vendorName ?? '—'}</Table.Td>
                      <Table.Td>{(places.data?.balances ?? []).find((b) => b.locationId === l.locationId)?.name ?? '—'}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            {locOptions.length <= 1 && (
              <Text size="xs" c="dimmed">
                {t('webWork.opsUi.stOneLocation')}
              </Text>
            )}
            {locOptions.length > 1 && (
              <Group align="flex-end" grow>
                <Select label={t('webWork.opsUi.stFromLoc')} data={locOptions} value={tFrom} onChange={setTFrom} />
                <Select label={t('webWork.opsUi.stToLoc')} data={locOptions.filter((l) => l.value !== tFrom)} value={tTo === tFrom ? null : tTo} onChange={setTTo} />
                <NumberInput label={t('webWork.opsUi.stQtyIn', { unit: item.unit })} value={tQty} onChange={setTQty} min={0} decimalScale={3} />
                <Button
                  variant="light"
                  disabled={!tFrom || !tTo || tFrom === tTo || tQty === ''}
                  onClick={async () => {
                    try {
                      await OpsFormsService.transferStock(item.id, { fromLocationId: tFrom!, toLocationId: tTo!, qty: Number(tQty) });
                      setTQty('');
                      notifications.show({ color: 'success', message: t('webWork.opsUi.stMoveSaved') });
                      refresh();
                    } catch (err) {
                      notifications.show({ color: 'danger', message: (err as Error).message });
                    }
                  }}
                >
                  {t('webWork.opsUi.stTransfer')}
                </Button>
              </Group>
            )}
          </Card>

          <Card withBorder p="sm">
            <Text fw={600} size="sm" mb="xs">
              {t('webWork.opsUi.stChangeStock')}
            </Text>
            <Stack gap="xs">
              <SegmentedControl
                value={kind}
                onChange={(v) => setKind(v as 'in' | 'out' | 'waste' | 'count')}
                data={[
                  { value: 'in', label: t('webWork.opsUi.stKindIn') },
                  { value: 'out', label: t('webWork.opsUi.stKindOut') },
                  { value: 'waste', label: t('webWork.opsUi.stKindWaste') },
                  { value: 'count', label: t('webWork.opsUi.stKindCount') },
                ]}
              />
              <Group grow align="flex-end">
                <NumberInput
                  label={kind === 'count' ? t('webWork.opsUi.stCountedQty', { unit: item.unit }) : t('webWork.opsUi.stQtyIn', { unit: item.unit })}
                  value={qty}
                  onChange={setQty}
                  min={0}
                  decimalScale={3}
                />
                {kind === 'in' && (
                  <NumberInput label={t('webWork.opsUi.stRatePer', { unit: item.unit })} value={rate} onChange={setRate} min={0} decimalScale={2} prefix="₹ " placeholder={item.avgRate} />
                )}
              </Group>
              {locOptions.length > 1 && (
                <Select
                  label={t('webWork.opsUi.stLocation')}
                  data={locOptions}
                  value={loc}
                  onChange={setLoc}
                  placeholder={t('webWork.opsUi.stDefaultLocation')}
                  clearable
                />
              )}
              {item.trackLots && kind === 'in' && (
                <TextInput label={t('webWork.opsUi.stLotCode')} placeholder={t('webWork.opsUi.stLotCodeHint')} value={lotCode} onChange={(e) => setLotCode(e.currentTarget.value)} />
              )}
              {item.trackLots && (kind === 'out' || kind === 'waste') && (places.data?.lots ?? []).length > 0 && (
                <Select
                  label={t('webWork.opsUi.stLotFirst')}
                  data={places.data!.lots.map((l) => ({ value: l.id, label: `${l.code} · ${l.onHand} ${item.unit} @ ₹${l.rate}` }))}
                  value={lotPick}
                  onChange={setLotPick}
                  placeholder={t('webWork.opsUi.stOldestFirst')}
                  clearable
                />
              )}
              {kind === 'in' && (
                <Group grow>
                  <Autocomplete
                    label={t('webWork.opsUi.stVendor')}
                    data={(rates.data?.vendors ?? []).map((v) => v.vendor).filter((v) => v !== 'No vendor')}
                    value={vendor}
                    onChange={setVendor}
                  />
                  <TextInput label={t('webWork.opsUi.stBillNo')} value={billNo} onChange={(e) => setBillNo(e.currentTarget.value)} />
                </Group>
              )}
              <Autocomplete
                label={t('webWork.opsUi.stReason')}
                placeholder={t('webWork.opsUi.stReasonHint')}
                data={
                  kind === 'waste'
                    ? ['Damaged', 'Broken', 'Expired', 'Spilled', 'Rejected', 'Other']
                    : kind === 'in'
                      ? ['Purchase', 'Opening stock', 'Returned from site']
                      : kind === 'out'
                        ? ['Sent to site', 'Sample', 'Sold as is', 'Other']
                        : ['Monthly count', 'Audit']
                }
                value={reason}
                onChange={setReason}
              />
              <Button onClick={() => move.mutate()} loading={move.isPending} disabled={qty === '' || !reason.trim()}>
                {t('app.save')}
              </Button>
            </Stack>
          </Card>

          <Card withBorder p="sm">
            <Text fw={600} size="sm" mb="xs">
              {t('webWork.opsUi.stEditItem')}
            </Text>
            <Group grow align="flex-end">
              <TextInput label={t('webWork.opsUi.stItem')} value={editName ?? item.name} onChange={(e) => setEditName(e.currentTarget.value)} />
              <Select
                label={t('webWork.opsUi.stUnit')}
                data={(units.data ?? []).map((row) => ({ value: row.label, label: row.label }))}
                value={editUnit ?? item.unit}
                onChange={(v) => setEditUnit(v || '')}
                searchable
              />
              <NumberInput label={t('webWork.opsUi.stAvgRate')} value={editRate === '' ? Number(item.avgRate) : editRate} onChange={setEditRate} decimalScale={2} prefix="₹ " />
              <NumberInput
                label={t('webWork.opsUi.stReorderLevel', { unit: item.unit })}
                description={t('webWork.opsUi.stReorderHelp')}
                value={editLevel ?? (item.reorderLevel == null ? '' : Number(item.reorderLevel))}
                onChange={setEditLevel}
                min={0}
                decimalScale={3}
                placeholder={t('webWork.opsUi.stReorderNone')}
              />
              <NumberInput
                label={t('webWork.opsUi.stLeadDays')}
                description={t('webWork.opsUi.stLeadHelp')}
                value={editLead ?? (item.leadDays == null ? '' : item.leadDays)}
                onChange={setEditLead}
                min={0}
                decimalScale={0}
                placeholder="7"
              />
              <Button variant="light" onClick={() => save.mutate()} loading={save.isPending}>
                {t('app.save')}
              </Button>
            </Group>
            <Text size="xs" c="dimmed" mt={4}>
              {t('webWork.opsUi.stEditHint')} {t('webWork.opsUi.stReorderHint')}
            </Text>
          </Card>

          <div>
            <Text fw={600} size="sm" mb={4}>
              {t('webWork.opsUi.stLedger')}
            </Text>
            {(ledger.data?.moves ?? []).length === 0 ? (
              <Text size="sm" c="dimmed">
                {t('webWork.opsUi.stNoMoves')}
              </Text>
            ) : (
              <Table striped fz="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webWork.opsUi.stDate')}</Table.Th>
                    <Table.Th>{t('webWork.opsUi.stSource')}</Table.Th>
                    <Table.Th>{t('webWork.opsUi.stQty')}</Table.Th>
                    <Table.Th>{t('webWork.opsUi.stAmount')}</Table.Th>
                    <Table.Th>{t('webWork.opsUi.stBalance')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(ledger.data?.moves ?? []).map((m) => (
                    <Table.Tr key={m.id}>
                      <Table.Td>{new Date(m.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</Table.Td>
                      <Table.Td>{source(m)}</Table.Td>
                      <Table.Td c={m.kind === 'waste' ? 'caution' : m.direction === 'in' ? 'success' : 'danger'}>
                        {m.direction === 'in' ? '+' : '−'}
                        {qtyText(m.qty)} @ ₹{m.rate}
                      </Table.Td>
                      <Table.Td>{money(Number(m.amount))}</Table.Td>
                      <Table.Td>{qtyText(m.balanceAfter)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </div>
        </Stack>
      )}
    </Drawer>
  );
}
