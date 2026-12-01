'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Button,
  Checkbox,
  Divider,
  Drawer,
  Group,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { TeamService } from '@/services/team.service';
import { readableApiErrorMessage } from '@/utils/api';
import {
  SalesService,
  type Sale,
  type SaleInput,
  type SaleItem,
  type SaleStatus,
} from '@/services/sales.service';
import { SALE_STATUS, saleMoney, todayIso, useSalesSettings } from './sales-format';
import { SaleLeadSelect } from './SaleLeadSelect';
import classes from './sales.module.css';

type ItemDraft = {
  name: string;
  lotRef: string;
  family: string;
  quantity: number | '';
  unit: string;
  rate: number | '';
  amount: number | '';
  productId?: string | null;
};

const blankItem = (): ItemDraft => ({ name: '', lotRef: '', family: '', quantity: '', unit: '', rate: '', amount: '' });

const toDraft = (i: SaleItem): ItemDraft => ({
  name: i.name ?? '',
  lotRef: i.lotRef ?? '',
  family: i.family ?? '',
  quantity: i.quantity ?? '',
  unit: i.unit ?? '',
  rate: i.rate ?? '',
  amount: i.amount ?? '',
  productId: i.productId ?? null,
});

const num = (v: number | '' | string): number | null => (v === '' || v === null || v === undefined ? null : Number(v));
const txt = (v: string) => (v.trim() ? v.trim() : null);

function itemTotal(items: ItemDraft[]): number | null {
  let total = 0;
  let known = false;
  for (const it of items) {
    const amount = num(it.amount);
    const q = num(it.quantity);
    const r = num(it.rate);
    if (amount !== null && amount > 0) {
      total += amount;
      known = true;
    } else if (q !== null && r !== null && q > 0 && r > 0) {
      total += q * r;
      known = true;
    }
  }
  return known ? Math.round(total * 100) / 100 : null;
}

/** Add a sale by hand or edit one (fields changed here stay locked against later re-syncs). */
export function SaleEditor({
  opened,
  onClose,
  sale,
  defaultLeadId,
  leadLabel,
  onSaved,
}: {
  opened: boolean;
  onClose: () => void;
  sale?: Sale | null;
  defaultLeadId?: string | null;
  leadLabel?: string | null;
  onSaved?: (s: Sale) => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const settingsQ = useSalesSettings();
  const teamQ = useQuery({ queryKey: ['team', 'users'], queryFn: () => TeamService.listUsers(), staleTime: 5 * 60_000, retry: false });
  const editing = Boolean(sale);

  const [leadId, setLeadId] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [city, setCity] = useState('');
  const [saleDate, setSaleDate] = useState(todayIso());
  const [status, setStatus] = useState<SaleStatus>('booked');
  const [salespersonId, setSalespersonId] = useState<string | null>(null);
  const [value, setValue] = useState<number | ''>('');
  const [estimated, setEstimated] = useState(false);
  const [currency, setCurrency] = useState('INR');
  const [items, setItems] = useState<ItemDraft[]>([blankItem()]);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!opened) return;
    setLeadId(sale ? sale.leadId : defaultLeadId ?? null);
    setCustomerName(sale?.customerName ?? '');
    setCustomerPhone(sale?.customerPhone ?? '');
    setCity(sale?.city ?? '');
    setSaleDate(sale?.saleDate ?? todayIso());
    setStatus(sale?.status && sale.status !== 'cancelled' ? sale.status : 'booked');
    setSalespersonId(sale?.salespersonId ?? null);
    setValue(sale?.value ?? '');
    setEstimated(sale?.valueStanding === 'estimated');
    setCurrency(sale?.currency ?? settingsQ.data?.defaultCurrency ?? 'INR');
    setItems(sale?.items?.length ? sale.items.map(toDraft) : [blankItem()]);
    setNotes(sale?.notes ?? '');
    // Reset once per open; the settings currency only fills a new sale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, sale?.id]);

  const total = useMemo(() => itemTotal(items), [items]);
  const members = (teamQ.data ?? []).filter((u) => u.status !== 'suspended').map((u) => ({ value: u.id, label: u.name }));
  if (salespersonId && !members.some((m) => m.value === salespersonId)) {
    members.unshift({ value: salespersonId, label: sale?.salespersonName || salespersonId });
  }

  const save = useMutation({
    mutationFn: () => {
      const cleanItems: SaleItem[] = items
        .filter((i) => i.name.trim() || i.lotRef.trim() || i.family.trim() || num(i.amount) !== null || num(i.quantity) !== null)
        .map((i) => ({
          ...(i.productId ? { productId: i.productId } : {}),
          name: txt(i.name),
          lotRef: txt(i.lotRef),
          family: txt(i.family),
          quantity: num(i.quantity),
          unit: txt(i.unit),
          rate: num(i.rate),
          amount: num(i.amount),
        }));
      const body: SaleInput = {
        saleDate,
        status,
        salespersonId: salespersonId || null,
        customerName: txt(customerName),
        customerPhone: txt(customerPhone),
        city: txt(city),
        notes: txt(notes),
        currency: currency.trim().toUpperCase() || undefined,
        items: cleanItems,
        valueEstimated: estimated,
      };
      // Empty value: the server takes the items total (or marks the sale "no value").
      if (value !== '') body.value = Number(value);
      if (!editing) {
        if (leadId) body.leadId = leadId;
        return SalesService.create(body);
      }
      if (leadId !== sale!.leadId) body.leadId = leadId;
      return SalesService.update(sale!.id, body);
    },
    onSuccess: (s) => {
      notifications.show({ color: 'green', message: t('webSalesLedger.editor.saved') });
      qc.invalidateQueries({ queryKey: ['sales'] });
      onSaved?.(s);
      onClose();
    },
    onError: (e) =>
      notifications.show({ color: 'red', title: t('webSalesLedger.editor.saveFailed'), message: readableApiErrorMessage(e) }),
  });

  const setItem = (idx: number, patch: Partial<ItemDraft>) =>
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size="lg"
      title={<Text fw={600}>{editing ? t('webSalesLedger.editor.editTitle') : t('webSalesLedger.editor.addTitle')}</Text>}
    >
      <Stack gap="md">
        <SaleLeadSelect
          value={leadId}
          onChange={setLeadId}
          description={t('webSalesLedger.editor.leadHint')}
          fallbackLabel={leadLabel}
        />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <TextInput label={t('webSalesLedger.editor.customerName')} value={customerName} onChange={(e) => setCustomerName(e.currentTarget.value)} maxLength={255} />
          <TextInput label={t('webSalesLedger.editor.customerPhone')} value={customerPhone} onChange={(e) => setCustomerPhone(e.currentTarget.value)} maxLength={50} inputMode="tel" />
          <TextInput label={t('webSalesLedger.editor.city')} value={city} onChange={(e) => setCity(e.currentTarget.value)} maxLength={120} />
          <TextInput type="date" label={t('webSalesLedger.editor.date')} value={saleDate} onChange={(e) => setSaleDate(e.currentTarget.value)} required />
          <Select
            label={t('webSalesLedger.editor.status')}
            data={(['booked', 'dispatched', 'paid'] as SaleStatus[]).map((s) => ({ value: s, label: t(SALE_STATUS[s].label) }))}
            value={status}
            onChange={(v) => v && setStatus(v as SaleStatus)}
            allowDeselect={false}
          />
          <Select
            label={t('webSalesLedger.editor.salesperson')}
            data={members}
            value={salespersonId}
            onChange={setSalespersonId}
            searchable
            clearable
          />
        </SimpleGrid>

        <Divider label={t('webSalesLedger.editor.items')} labelPosition="left" />
        <Stack gap="xs">
          {items.map((it, idx) => (
            <div key={idx} className={classes.itemRow}>
              <Group gap="xs" align="flex-end" wrap="nowrap">
                <TextInput
                  style={{ flex: 1 }}
                  size="xs"
                  label={t('webSalesLedger.editor.itemName')}
                  value={it.name}
                  onChange={(e) => setItem(idx, { name: e.currentTarget.value })}
                  maxLength={255}
                />
                <Tooltip label={t('webSalesLedger.editor.removeItem')}>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    aria-label={t('webSalesLedger.editor.removeItem')}
                    onClick={() => setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : [blankItem()]))}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Tooltip>
              </Group>
              <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs" mt={6}>
                <TextInput size="xs" label={t('webSalesLedger.editor.lotRef')} value={it.lotRef} onChange={(e) => setItem(idx, { lotRef: e.currentTarget.value })} maxLength={120} />
                <TextInput size="xs" label={t('webSalesLedger.editor.family')} value={it.family} onChange={(e) => setItem(idx, { family: e.currentTarget.value })} maxLength={160} />
                <NumberInput size="xs" label={t('webSalesLedger.editor.qty')} value={it.quantity} onChange={(v) => setItem(idx, { quantity: v === '' ? '' : Number(v) })} min={0} decimalScale={3} />
                <TextInput size="xs" label={t('webSalesLedger.editor.unit')} value={it.unit} onChange={(e) => setItem(idx, { unit: e.currentTarget.value })} maxLength={24} />
                <NumberInput size="xs" label={t('webSalesLedger.editor.rate')} value={it.rate} onChange={(v) => setItem(idx, { rate: v === '' ? '' : Number(v) })} min={0} decimalScale={2} thousandSeparator="," />
                <NumberInput size="xs" label={t('webSalesLedger.editor.amount')} value={it.amount} onChange={(v) => setItem(idx, { amount: v === '' ? '' : Number(v) })} min={0} decimalScale={2} thousandSeparator="," />
              </SimpleGrid>
            </div>
          ))}
          <Group justify="space-between">
            <Button
              variant="subtle"
              size="xs"
              leftSection={<IconPlus size={14} />}
              onClick={() => setItems((prev) => [...prev, blankItem()])}
              disabled={items.length >= 50}
            >
              {t('webSalesLedger.editor.addItem')}
            </Button>
            {total !== null && (
              <Text size="xs" c="dimmed">
                {t('webSalesLedger.editor.itemsTotal', { value: saleMoney(total, currency || 'INR') })}
              </Text>
            )}
          </Group>
        </Stack>

        <Divider />
        <Group grow align="flex-start">
          <NumberInput
            label={t('webSalesLedger.editor.value')}
            description={t('webSalesLedger.editor.valueHint')}
            value={value}
            onChange={(v) => setValue(v === '' ? '' : Number(v))}
            min={0}
            decimalScale={2}
            thousandSeparator=","
            placeholder={total !== null ? String(total) : undefined}
          />
          <TextInput
            label={t('webSalesLedger.editor.currency')}
            value={currency}
            onChange={(e) => setCurrency(e.currentTarget.value.toUpperCase().slice(0, 3))}
            maxLength={3}
            maw={110}
          />
        </Group>
        <Checkbox label={t('webSalesLedger.editor.estimated')} checked={estimated} onChange={(e) => setEstimated(e.currentTarget.checked)} />
        <Textarea label={t('webSalesLedger.editor.notes')} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} autosize minRows={2} maxLength={2000} />
        {editing && sale?.source !== 'manual' && (
          <Text size="xs" c="dimmed">
            {t('webSalesLedger.editor.lockNote')}
          </Text>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)}>
            {t('webSalesLedger.editor.save')}
          </Button>
        </Group>
      </Stack>
    </Drawer>
  );
}
