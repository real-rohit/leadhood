'use client';

import React, { useState } from 'react';
import {
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  CopyButton,
  Group,
  Modal,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { OpsFormsService, type OpsPurchaseOrder } from '@/services/operations.service';
import { useT } from '@/i18n/app';

const money = (n: number) => `₹ ${Math.round(n).toLocaleString('en-IN')}`;

const STATUS_COLOR: Record<OpsPurchaseOrder['status'], string> = {
  draft: 'gray',
  approved: 'primary',
  partly_received: 'caution',
  received: 'success',
  cancelled: 'gray',
};

/**
 * What to buy and the orders for it. The system never messages a supplier: an approved
 * order shows the text and a WhatsApp link the owner sends from their own phone.
 */
export function OpsStockOrders() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const suggestions = useQuery({ queryKey: ['ops-reorder'], queryFn: () => OpsFormsService.reorderSuggestions() });
  const orders = useQuery({ queryKey: ['ops-purchase-orders'], queryFn: () => OpsFormsService.purchaseOrders() });
  const locations = useQuery({ queryKey: ['ops-stock-locations'], queryFn: () => OpsFormsService.stockLocations() });
  const items = useQuery({ queryKey: ['ops-stock-items'], queryFn: () => OpsFormsService.listStockItems() });

  const [picked, setPicked] = useState<Record<string, { on: boolean; qty: number | string; rate: number | string }>>({});
  const [vendor, setVendor] = useState('');
  const [phone, setPhone] = useState('');
  const [loc, setLoc] = useState<string | null>(null);
  const [needBy, setNeedBy] = useState('');
  const [extraItem, setExtraItem] = useState<string | null>(null);
  const [receiving, setReceiving] = useState<OpsPurchaseOrder | null>(null);
  const [recv, setRecv] = useState<Record<string, number | string>>({});
  const [billNo, setBillNo] = useState('');

  const statusLabel: Record<OpsPurchaseOrder['status'], string> = {
    draft: t('webWork.opsUi.stPoDraft'),
    approved: t('webWork.opsUi.stPoApproved'),
    partly_received: t('webWork.opsUi.stPoPartly'),
    received: t('webWork.opsUi.stPoReceived'),
    cancelled: t('webWork.opsUi.stPoCancelled'),
  };

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['ops-reorder'] });
    queryClient.invalidateQueries({ queryKey: ['ops-purchase-orders'] });
    queryClient.invalidateQueries({ queryKey: ['ops-stock-overview'] });
    queryClient.invalidateQueries({ queryKey: ['ops-stock-items'] });
  };
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) notifications.show({ color: 'success', message: ok });
      refresh();
      return true;
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error).message });
      return false;
    }
  };

  const rowsFromSuggest = (suggestions.data ?? []).map((s) => ({
    ...s,
    sel: picked[s.itemId] ?? { on: false, qty: s.suggestedQty, rate: s.lastRate },
  }));
  const extraRows = Object.entries(picked)
    .filter(([id]) => !(suggestions.data ?? []).some((s) => s.itemId === id))
    .map(([id, sel]) => {
      const it = (items.data ?? []).find((i) => i.id === id);
      return { itemId: id, itemName: it?.name ?? id, unit: it?.unit ?? '', sel };
    });
  const chosen = [
    ...rowsFromSuggest.filter((r) => r.sel.on).map((r) => ({ itemId: r.itemId, qty: Number(r.sel.qty), rate: Number(r.sel.rate) })),
    ...extraRows.filter((r) => r.sel.on).map((r) => ({ itemId: r.itemId, qty: Number(r.sel.qty), rate: Number(r.sel.rate) })),
  ].filter((l) => l.qty > 0);

  const setSel = (id: string, base: { on: boolean; qty: number | string; rate: number | string }, patch: Partial<typeof base>) =>
    setPicked((prev) => ({ ...prev, [id]: { ...(prev[id] ?? base), ...patch } }));

  const firstVendor = rowsFromSuggest.find((r) => r.sel.on && r.vendorName)?.vendorName;
  const locOptions = (locations.data ?? []).filter((l) => !l.archivedAt).map((l) => ({ value: l.id, label: l.name }));

  return (
    <Stack gap="md">
      <Card withBorder p="sm">
        <Text fw={600}>{t('webWork.opsUi.stToBuy')}</Text>
        <Text size="xs" c="dimmed" mb="xs">
          {t('webWork.opsUi.stToBuyHint')}
        </Text>
        {rowsFromSuggest.length === 0 && extraRows.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webWork.opsUi.stNothingToBuy')}
          </Text>
        ) : (
          <Table fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th />
                <Table.Th>{t('webWork.opsUi.stItem')}</Table.Th>
                <Table.Th>{t('webWork.opsUi.stRemaining')}</Table.Th>
                <Table.Th>{t('webWork.opsUi.stOnOrder')}</Table.Th>
                <Table.Th>{t('webWork.opsUi.stQty')}</Table.Th>
                <Table.Th>{t('webWork.opsUi.stAvgRate')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rowsFromSuggest.map((r) => {
                const base = { on: false, qty: r.suggestedQty, rate: r.lastRate };
                return (
                  <Table.Tr key={r.itemId}>
                    <Table.Td>
                      <Checkbox checked={r.sel.on} onChange={(e) => setSel(r.itemId, base, { on: e.currentTarget.checked })} />
                    </Table.Td>
                    <Table.Td>
                      {r.itemName}
                      <Text size="xs" c="dimmed">
                        {r.daysLeft != null ? t('webWork.opsUi.stDays', { n: r.daysLeft }) : ''}
                        {r.vendorName ? ` · ${r.vendorName}` : ''}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {r.onHand} {r.unit}
                      {r.reorderLevel != null && (
                        <Text size="xs" c="dimmed">
                          {t('webWork.opsUi.stMin', { n: r.reorderLevel })}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>{r.pending ? `${r.pending} ${r.unit}` : '—'}</Table.Td>
                    <Table.Td>
                      <NumberInput size="xs" w={100} value={r.sel.qty} onChange={(v) => setSel(r.itemId, base, { qty: v, on: true })} min={0} />
                    </Table.Td>
                    <Table.Td>
                      <NumberInput size="xs" w={100} value={r.sel.rate} onChange={(v) => setSel(r.itemId, base, { rate: v })} min={0} prefix="₹ " />
                    </Table.Td>
                  </Table.Tr>
                );
              })}
              {extraRows.map((r) => (
                <Table.Tr key={r.itemId}>
                  <Table.Td>
                    <Checkbox checked={r.sel.on} onChange={(e) => setSel(r.itemId, r.sel, { on: e.currentTarget.checked })} />
                  </Table.Td>
                  <Table.Td>{r.itemName}</Table.Td>
                  <Table.Td>—</Table.Td>
                  <Table.Td>—</Table.Td>
                  <Table.Td>
                    <NumberInput size="xs" w={100} value={r.sel.qty} onChange={(v) => setSel(r.itemId, r.sel, { qty: v })} min={0} />
                  </Table.Td>
                  <Table.Td>
                    <NumberInput size="xs" w={100} value={r.sel.rate} onChange={(v) => setSel(r.itemId, r.sel, { rate: v })} min={0} prefix="₹ " />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        <Group align="flex-end" mt="xs" wrap="wrap">
          <Select
            label={t('webWork.opsUi.stAddItem')}
            data={(items.data ?? []).map((i) => ({ value: i.id, label: i.name }))}
            value={extraItem}
            onChange={(v) => {
              if (v) {
                const it = (items.data ?? []).find((i) => i.id === v);
                setPicked((prev) => ({ ...prev, [v]: prev[v] ?? { on: true, qty: '', rate: Number(it?.avgRate ?? 0) } }));
              }
              setExtraItem(null);
            }}
            searchable
            w={200}
          />
          <TextInput
            label={t('webWork.opsUi.stVendor')}
            placeholder={firstVendor ?? ''}
            value={vendor}
            onChange={(e) => setVendor(e.currentTarget.value)}
          />
          <TextInput label={t('webWork.opsUi.stVendorPhone')} placeholder="+91…" value={phone} onChange={(e) => setPhone(e.currentTarget.value)} w={150} />
          {locOptions.length > 1 && <Select label={t('webWork.opsUi.stDeliverTo')} data={locOptions} value={loc} onChange={setLoc} clearable w={160} />}
          <TextInput type="date" label={t('webWork.opsUi.stNeedBy')} value={needBy} onChange={(e) => setNeedBy(e.currentTarget.value)} />
          <Button
            disabled={!chosen.length || !(vendor.trim() || firstVendor)}
            onClick={async () => {
              const ok = await run(
                () =>
                  OpsFormsService.createPurchaseOrder({
                    vendorName: vendor.trim() || firstVendor || '',
                    vendorPhone: phone.trim() || undefined,
                    locationId: loc,
                    expectedOn: needBy || null,
                    lines: chosen,
                  }),
                t('webWork.opsUi.stOrderDrafted'),
              );
              if (ok) {
                setPicked({});
                setVendor('');
                setPhone('');
                setNeedBy('');
              }
            }}
          >
            {t('webWork.opsUi.stDraftOrder', { n: chosen.length })}
          </Button>
        </Group>
      </Card>

      <div>
        <Text fw={600} mb="xs">
          {t('webWork.opsUi.stOrders')}
        </Text>
        {(orders.data ?? []).length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webWork.opsUi.stNoOrders')}
          </Text>
        ) : (
          <Stack gap="xs">
            {orders.data!.map((o) => (
              <Card key={o.id} withBorder p="sm">
                <Group justify="space-between" wrap="nowrap">
                  <div>
                    <Group gap={6}>
                      <Text fw={600}>{o.number}</Text>
                      <Badge color={STATUS_COLOR[o.status]} variant="light">
                        {statusLabel[o.status]}
                      </Badge>
                    </Group>
                    <Text size="sm">
                      {o.vendorName} · {money(o.total)}
                      {o.expectedOn ? ` · ${t('webWork.opsUi.stNeedBy')} ${o.expectedOn}` : ''}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {o.lines.map((l) => `${l.itemName} ${l.receivedQty ? `${l.receivedQty}/` : ''}${l.qty} ${l.unit}`).join(' · ')}
                    </Text>
                  </div>
                  <Group gap={6} wrap="nowrap">
                    {o.status === 'draft' && (
                      <Button size="xs" onClick={() => run(() => OpsFormsService.approvePurchaseOrder(o.id), t('webWork.opsUi.stApproved'))}>
                        {t('webWork.opsUi.stApprove')}
                      </Button>
                    )}
                    {o.status !== 'draft' && o.status !== 'cancelled' && (
                      <>
                        {o.whatsappUrl && (
                          <Anchor href={o.whatsappUrl} target="_blank" rel="noreferrer" size="sm">
                            {t('webWork.opsUi.stOpenWhatsapp')}
                          </Anchor>
                        )}
                        <CopyButton value={o.message}>
                          {({ copied, copy }) => (
                            <Button size="xs" variant="subtle" onClick={copy}>
                              {copied ? t('webWork.opsUi.stCopied') : t('webWork.opsUi.stCopyMessage')}
                            </Button>
                          )}
                        </CopyButton>
                      </>
                    )}
                    {(o.status === 'approved' || o.status === 'partly_received') && (
                      <Button
                        size="xs"
                        variant="light"
                        onClick={() => {
                          setReceiving(o);
                          setRecv(Object.fromEntries(o.lines.map((l) => [l.id, Math.max(0, l.qty - l.receivedQty)])));
                          setBillNo('');
                        }}
                      >
                        {t('webWork.opsUi.stReceive')}
                      </Button>
                    )}
                    {['draft', 'approved', 'partly_received'].includes(o.status) && (
                      <Button size="xs" variant="subtle" color="danger" onClick={() => run(() => OpsFormsService.cancelPurchaseOrder(o.id))}>
                        {t('app.cancel')}
                      </Button>
                    )}
                  </Group>
                </Group>
              </Card>
            ))}
          </Stack>
        )}
      </div>

      <Modal opened={!!receiving} onClose={() => setReceiving(null)} title={receiving ? `${t('webWork.opsUi.stReceive')} · ${receiving.number}` : ''}>
        {receiving && (
          <Stack>
            {receiving.lines.map((l) => (
              <NumberInput
                key={l.id}
                label={`${l.itemName} (${t('webWork.opsUi.stOrdered', { n: l.qty, unit: l.unit })})`}
                value={recv[l.id] ?? ''}
                onChange={(v) => setRecv((prev) => ({ ...prev, [l.id]: v }))}
                min={0}
                decimalScale={3}
              />
            ))}
            <TextInput label={t('webWork.opsUi.stBillNo')} value={billNo} onChange={(e) => setBillNo(e.currentTarget.value)} />
            <Button
              onClick={async () => {
                const ok = await run(
                  () =>
                    OpsFormsService.receivePurchaseOrder(receiving.id, {
                      billNo: billNo.trim() || undefined,
                      lines: Object.entries(recv)
                        .map(([lineId, q]) => ({ lineId, qty: Number(q) }))
                        .filter((l) => l.qty > 0),
                    }),
                  t('webWork.opsUi.stMoveSaved'),
                );
                if (ok) setReceiving(null);
              }}
            >
              {t('webWork.opsUi.stAddToStock')}
            </Button>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
