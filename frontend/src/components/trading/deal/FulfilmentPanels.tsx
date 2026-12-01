'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Alert, Anchor, Badge, Button, Checkbox, Divider, FileButton, Group, NumberInput, Paper, Select, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconEye, IconFileInvoice, IconPhotoPlus, IconPlus, IconRefresh, IconSend, IconTruckDelivery, IconUpload } from '@tabler/icons-react';
import { compressImageFile } from '@/utils/file';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { GuideVideoSlot } from '@/components/guide-videos/GuideVideoSlot';
import {
  TRADING_KEYS,
  TradingService,
  num,
  type CloseDealResult,
  type ReconfirmResult,
  type TradeComplaint,
  type TradeDealDetail,
  type TradeMediaRef,
  type TradeShipmentAction,
  type TradeShipmentInput,
  type TradeShipmentResult,
} from '@/services/trading.service';
import { EmptyLine, NotLive, Panel, SideBadge, codeLabel, dateTime, errText, money } from '../trading-format';
import { Photos } from './SourcingPanels';
import { useDealPart } from './useDealPart';

const QC_CHECKS = ['numberedSlabs', 'tapeOnEdge', 'daylight', 'fullLot', 'referenceCard'] as const;
const FAULTS: TradeComplaint['fault'][] = ['vendor', 'transport', 'customer', 'unknown'];

function MessagePreview({ text, note }: { text?: string | null; note?: string | null }) {
  if (!text && !note) return null;
  return (
    <Paper withBorder p="xs" radius="sm">
      {text ? (
        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
          {text}
        </Text>
      ) : null}
      {note ? (
        <Text size="xs" c="dimmed" mt={4}>
          {note}
        </Text>
      ) : null}
    </Paper>
  );
}

/** Close: vendor reconfirm, PI + payment link (dry run first), payment status from Razorpay, PO. */
export function ClosePanel({ deal }: { deal: TradeDealDetail }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const payments = useDealPart(deal.id, 'payments', () => TradingService.payments(deal.id), { refetchInterval: 60_000 });
  const [reconfirmPreview, setReconfirmPreview] = useState<ReconfirmResult | null>(null);
  const [preview, setPreview] = useState<CloseDealResult | null>(null);
  const [reply, setReply] = useState<{ rate: number | ''; stock: number | '' }>({ rate: '', stock: '' });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: TRADING_KEYS.deal(deal.id) });
    void qc.invalidateQueries({ queryKey: TRADING_KEYS.part(deal.id, 'payments') });
    void qc.invalidateQueries({ queryKey: TRADING_KEYS.part(deal.id, 'approvals') });
  };
  const fail = (err: unknown) => notifications.show({ color: 'red', message: errText(err, t) });
  const reconfirm = useMutation({
    mutationFn: (dryRun: boolean) => TradingService.reconfirm(deal.id, { dryRun }),
    onSuccess: (res, dryRun) => {
      setReconfirmPreview(res);
      if (!dryRun) {
        notifications.show({ color: res?.sent === false ? 'yellow' : 'green', message: res?.blocked ? t('webTrading.quote.blocked', { reason: res.blocked }) : t('webTrading.close.reconfirmAsked') });
        refresh();
      }
    },
    onError: fail,
  });
  const reconfirmReply = useMutation({
    mutationFn: (confirmed: boolean) =>
      TradingService.reconfirmReply(deal.id, { confirmed, rate: reply.rate === '' ? null : reply.rate, stockQty: reply.stock === '' ? null : reply.stock }),
    onSuccess: (res) => {
      notifications.show({ color: 'green', message: codeLabel(t, 'reconfirmStatus', res?.status) });
      refresh();
    },
    onError: fail,
  });
  const close = useMutation({
    mutationFn: (dryRun: boolean) => TradingService.close(deal.id, { dryRun }),
    onSuccess: (res, dryRun) => {
      setPreview(res);
      if (!dryRun) {
        notifications.show({ color: res?.approvalRequested ? 'blue' : 'green', message: res?.approvalRequested ? t('webTrading.quote.waitingApproval') : t('webTrading.close.done') });
        refresh();
      }
    },
    onError: fail,
  });
  const po = useMutation({
    mutationFn: () => TradingService.sendPo(deal.id, {}),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webTrading.close.poSent') });
      refresh();
    },
    onError: fail,
  });
  const rows = payments.data ?? [];
  const p = preview?.preview;
  const triggers = preview?.needsApproval ?? preview?.reasons ?? [];
  const afterAdvance = ['ADVANCE_PAID', 'PO_SENT', 'QC_PENDING', 'QC_APPROVED', 'DISPATCHED', 'DELIVERED'].includes(deal.stage);

  return (
    <Panel title={t('webTrading.deal.close')} side={<SideBadge t={t} side="internal" />} right={<GuideVideoSlot featureKey="trading-close" />}>
      <Text size="xs" c="dimmed">
        {t('webTrading.close.hint')}
      </Text>

      <Text size="sm" fw={600} component="div">
        {t('webTrading.close.step1')} <SideBadge t={t} side="vendor" />
      </Text>
      <Group gap="xs" wrap="wrap">
        <Button size="xs" variant="default" leftSection={<IconEye size={14} />} loading={reconfirm.isPending && reconfirm.variables === true} onClick={() => reconfirm.mutate(true)}>
          {t('webTrading.close.reconfirmPreview')}
        </Button>
        <Button size="xs" variant="light" leftSection={<IconRefresh size={14} />} disabled={!reconfirmPreview} loading={reconfirm.isPending && reconfirm.variables === false} onClick={() => reconfirm.mutate(false)}>
          {t('webTrading.close.reconfirm')}
        </Button>
      </Group>
      {reconfirmPreview?.dryRun ? <MessagePreview text={reconfirmPreview.text} note={t('webTrading.quote.notSent')} /> : null}
      {deal.stage === 'AGREED' ? (
        <Group gap="xs" align="flex-end" wrap="wrap">
          <NumberInput size="xs" w={130} label={t('webTrading.close.vendorSaidRate')} min={0} value={reply.rate} onChange={(v) => setReply({ ...reply, rate: typeof v === 'number' ? v : '' })} />
          <NumberInput size="xs" w={130} label={t('webTrading.close.vendorSaidStock')} min={0} value={reply.stock} onChange={(v) => setReply({ ...reply, stock: typeof v === 'number' ? v : '' })} />
          <Button size="xs" color="green" variant="light" loading={reconfirmReply.isPending && reconfirmReply.variables === true} onClick={() => reconfirmReply.mutate(true)}>
            {t('webTrading.close.vendorConfirmed')}
          </Button>
          <Button size="xs" color="red" variant="subtle" loading={reconfirmReply.isPending && reconfirmReply.variables === false} onClick={() => reconfirmReply.mutate(false)}>
            {t('webTrading.close.vendorBackedOut')}
          </Button>
        </Group>
      ) : null}

      <Divider />
      <Text size="sm" fw={600} component="div">
        {t('webTrading.close.step2')} <SideBadge t={t} side="customer" />
      </Text>
      <Group gap="xs" wrap="wrap">
        <Button size="xs" variant="default" leftSection={<IconEye size={14} />} loading={close.isPending && close.variables === true} onClick={() => close.mutate(true)}>
          {t('webTrading.close.preview')}
        </Button>
        <Button size="xs" leftSection={<IconFileInvoice size={14} />} disabled={!preview?.dryRun} loading={close.isPending && close.variables === false} onClick={() => close.mutate(false)}>
          {triggers.length ? t('webTrading.close.askApproval') : t('webTrading.close.createPi')}
        </Button>
        {deal.proformaId || preview?.proformaId ? (
          <Anchor component={Link} href={`/dashboard/proformas?open=${preview?.proformaId ?? deal.proformaId}`} size="sm">
            {t('webTrading.close.openPi')}
          </Anchor>
        ) : null}
      </Group>
      {p ? (
        <Paper withBorder p="xs" radius="sm">
          <Text size="sm" fw={600}>
            {p.title} · {p.qty} {p.unit} × {money(p.rate, deal.currency, locale)}
          </Text>
          {p.specLines?.length ? (
            <Text size="xs" c="dimmed">
              {p.specLines.join(' · ')}
            </Text>
          ) : null}
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs" mt={4}>
            <div>
              <Text size="xs" c="dimmed">
                HSN / GST
              </Text>
              <Text size="sm">
                {p.hsn ?? '—'} · {p.gstPct}%
              </Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                {t('webTrading.deal.freight')}
              </Text>
              <Text size="sm">{money(p.freight, deal.currency, locale)}</Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                {t('webTrading.close.total')}
              </Text>
              <Text size="sm" fw={600}>
                {money(p.estimatedTotal, deal.currency, locale)}
              </Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                {t('webTrading.close.advanceDue', { n: p.advancePct })}
              </Text>
              <Text size="sm" fw={600}>
                {money(p.estimatedAdvance, deal.currency, locale)}
              </Text>
            </div>
          </SimpleGrid>
          {!p.razorpay ? (
            <Text size="xs" c="orange" mt={4}>
              {t('webTrading.close.noRazorpay')}
            </Text>
          ) : null}
        </Paper>
      ) : null}
      {triggers.length ? (
        <Alert color="orange" variant="light" p="xs">
          <Text size="xs" fw={600}>
            {t('webTrading.close.needsApproval')}
          </Text>
          {triggers.map((h) => (
            <Text key={h.trigger} size="xs">
              {codeLabel(t, 'trigger', h.trigger)}: {h.reason}
            </Text>
          ))}
        </Alert>
      ) : null}
      {preview && !preview.dryRun && !preview.approvalRequested ? (
        <Paper withBorder p="xs" radius="sm">
          <Text size="sm">
            {preview.number ? `PI ${preview.number} · ` : ''}
            {money(preview.grandTotal, deal.currency, locale)} · {t('webTrading.close.advanceAmount')} {money(preview.advance, deal.currency, locale)}
          </Text>
          {preview.paymentLink ? (
            <Anchor href={preview.paymentLink} target="_blank" size="sm">
              {preview.paymentLink}
            </Anchor>
          ) : null}
          <Text size="xs" c="dimmed">
            {preview.blocked ? t('webTrading.quote.blocked', { reason: preview.blocked }) : preview.sent ? t('webTrading.quote.sent') : t('webTrading.quote.notSent')}
          </Text>
        </Paper>
      ) : null}

      <SimpleGrid cols={{ base: 2 }} spacing="xs">
        <div>
          <Text size="xs" c="dimmed">
            {t('webTrading.close.customerAdvance')}
          </Text>
          <Text size="sm">{money(deal.customerAdvanceReceived, deal.currency, locale)}</Text>
        </div>
        <div>
          <Text size="xs" c="dimmed">
            {t('webTrading.close.vendorAdvance')}
          </Text>
          <Text size="sm">{money(deal.vendorAdvancePaid, deal.currency, locale)}</Text>
        </div>
      </SimpleGrid>
      <Text size="sm" fw={600}>
        {t('webTrading.close.payments')}
      </Text>
      {payments.isLoading ? (
        <EmptyLine>{t('app.loading')}</EmptyLine>
      ) : payments.missing ? (
        <NotLive t={t} />
      ) : payments.isError ? (
        <Alert color="red" variant="light">
          {errText(payments.error, t)}
        </Alert>
      ) : !rows.length ? (
        <EmptyLine>{t('webTrading.close.noPayments')}</EmptyLine>
      ) : (
        <Stack gap={4}>
          {rows.map((pay) => (
            <Group key={pay.id} justify="space-between" gap="xs" wrap="wrap">
              <Text size="sm">
                {codeLabel(t, 'paymentKind', pay.kind)} · {money(pay.amountPaid, deal.currency, locale)} / {money(pay.amount, deal.currency, locale)}
              </Text>
              <Group gap={6}>
                <Badge size="sm" color={pay.status === 'paid' ? 'green' : pay.status === 'partially_paid' ? 'yellow' : 'gray'} variant="light" tt="none">
                  {codeLabel(t, 'paymentStatus', pay.status)}
                </Badge>
                {pay.shortUrl ? (
                  <Anchor href={pay.shortUrl} target="_blank" size="xs">
                    {t('webTrading.close.link')}
                  </Anchor>
                ) : null}
              </Group>
            </Group>
          ))}
        </Stack>
      )}
      <Text size="xs" c="dimmed">
        {t('webTrading.close.webhookNote')}
      </Text>
      {afterAdvance ? (
        <Group gap="xs">
          <Button size="xs" variant="light" leftSection={<IconSend size={14} />} loading={po.isPending} onClick={() => po.mutate()}>
            {deal.purchaseOrderId ? t('webTrading.close.resendPo') : t('webTrading.close.sendPo')}
          </Button>
          <SideBadge t={t} side="vendor" />
        </Group>
      ) : null}
    </Panel>
  );
}

/** QC (protocol to the vendor, photos, match, customer OK), transport, dispatch, tracking, delivery. */
export function ShipmentPanel({ deal }: { deal: TradeDealDetail }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const view = useDealPart(deal.id, 'shipment', () => TradingService.shipment(deal.id));
  const s = view.data?.shipment ?? null;
  const [form, setForm] = useState<Omit<TradeShipmentInput, 'action'>>({});
  const [last, setLast] = useState<TradeShipmentResult | null>(null);
  const [delivery, setDelivery] = useState<number | ''>('');
  useEffect(() => {
    if (!s) return;
    setForm({ transporterName: s.transporterName, transportRate: num(s.transportRate), lrNo: s.lrNo, vehicleNo: s.vehicleNo, driverPhone: s.driverPhone, ewayBillNo: s.ewayBillNo });
  }, [s]);
  const act = useMutation({
    mutationFn: (body: TradeShipmentInput) => TradingService.updateShipment(deal.id, { ...body }),
    onSuccess: (res, body) => {
      setLast(res);
      if (!body.dryRun) {
        notifications.show({ color: 'green', message: res?.note ? String(res.note) : t('app.saved') });
        if (body.action === 'tracking') setForm((f) => ({ ...f, note: '' }));
        void qc.invalidateQueries({ queryKey: TRADING_KEYS.part(deal.id, 'shipment') });
        void qc.invalidateQueries({ queryKey: TRADING_KEYS.deal(deal.id) });
      }
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });
  const set = (patch: Partial<TradeShipmentInput>) => setForm((f) => ({ ...f, ...patch }));
  const busy = (a: TradeShipmentAction, dry?: boolean) => act.isPending && act.variables?.action === a && !!act.variables?.dryRun === !!dry;
  const run = (action: TradeShipmentAction, extra: Partial<TradeShipmentInput> = {}) => act.mutate({ action, ...extra });

  // QC photos from the web (the vendor sent them by mail, a pen drive, another phone…).
  const qcOpen = deal.stage === 'QC_PENDING';
  const [qcFiles, setQcFiles] = useState<File[]>([]);
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [thickness, setThickness] = useState<number | ''>('');
  const [uploading, setUploading] = useState(false);
  useEffect(() => {
    if (s?.qcChecklist) setChecks({ ...s.qcChecklist });
  }, [s?.qcChecklist]);
  const uploadQc = async () => {
    if (!qcFiles.length) return;
    setUploading(true);
    const refs: TradeMediaRef[] = [];
    let failed = 0;
    try {
      for (const f of qcFiles) {
        try {
          refs.push(await TradingService.uploadQcPhoto(deal.id, await compressImageFile(f)));
        } catch {
          failed++;
        }
      }
      if (failed) notifications.show({ color: 'orange', message: t('webTrading.qc.uploadFailed', { n: failed }) });
      if (refs.length) {
        await act.mutateAsync({ action: 'qc_photos', photos: refs, checklist: checks, thicknessMm: thickness === '' ? null : thickness });
        setQcFiles([]);
        setThickness('');
      }
    } catch {
      // act.onError already showed the reason
    } finally {
      setUploading(false);
    }
  };

  return (
    <Panel title={t('webTrading.deal.shipment')} side={<SideBadge t={t} side="vendor" />} right={<GuideVideoSlot featureKey="trading-qc" />}>
      {view.isLoading ? (
        <EmptyLine>{t('app.loading')}</EmptyLine>
      ) : view.missing ? (
        <NotLive t={t} />
      ) : view.isError ? (
        <Alert color="red" variant="light">
          {errText(view.error, t)}
        </Alert>
      ) : (
        <Stack gap="xs">
          {s ? (
            <Group gap="xs" wrap="wrap">
              <Badge variant="light" tt="none">
                {codeLabel(t, 'shipmentStatus', s.status)}
              </Badge>
              {s.qcMatchPct != null ? <Text size="sm">{t('webTrading.qc.match', { n: Math.round(s.qcMatchPct) })}</Text> : null}
              {s.customerQcOkAt ? (
                <Badge color="green" variant="light" leftSection={<IconCheck size={12} />} tt="none">
                  {t('webTrading.qc.customerOk')}
                </Badge>
              ) : null}
            </Group>
          ) : (
            <EmptyLine>{t('webTrading.qc.none')}</EmptyLine>
          )}

          <Text size="sm" fw={600}>
            {t('webTrading.qc.title')}
          </Text>
          <Group gap="xs" wrap="wrap">
            <Button size="xs" variant="default" leftSection={<IconEye size={14} />} loading={busy('request_qc', true)} onClick={() => run('request_qc', { dryRun: true })}>
              {t('webTrading.qc.requestPreview')}
            </Button>
            <Button size="xs" variant="light" leftSection={<IconSend size={14} />} loading={busy('request_qc')} onClick={() => run('request_qc')}>
              {t('webTrading.qc.request')}
            </Button>
            {s && !s.customerQcOkAt ? (
              <Button size="xs" variant="light" color="green" leftSection={<IconCheck size={14} />} loading={busy('customer_qc_ok')} onClick={() => run('customer_qc_ok')}>
                {t('webTrading.qc.markCustomerOk')}
              </Button>
            ) : null}
          </Group>
          {s?.qcPhotos?.length ? (
            <>
              <Text size="xs" c="dimmed">
                {t('webTrading.qc.photos')}
              </Text>
              <Photos photos={s.qcPhotos} />
            </>
          ) : null}
          {s || qcOpen ? (
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing={4}>
              {QC_CHECKS.map((k) =>
                qcOpen ? (
                  <Checkbox key={k} size="xs" label={t(`webTrading.qc.check.${k}`)} checked={!!checks[k]} onChange={(e) => setChecks((c) => ({ ...c, [k]: e.currentTarget.checked }))} />
                ) : (
                  <Checkbox key={k} size="xs" readOnly label={t(`webTrading.qc.check.${k}`)} checked={!!s?.qcChecklist?.[k]} />
                ),
              )}
            </SimpleGrid>
          ) : null}
          {qcOpen ? (
            <Paper withBorder p="xs" radius="sm">
              <Stack gap={6}>
                <Text size="sm" fw={500}>
                  {t('webTrading.qc.add')}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webTrading.qc.addHint')}
                </Text>
                <Group gap="xs" align="flex-end" wrap="wrap">
                  <FileButton onChange={(files) => setQcFiles((files ?? []).slice(0, 30))} accept="image/png,image/jpeg,image/webp" multiple>
                    {(props) => (
                      <Button {...props} size="xs" variant="default" leftSection={<IconPhotoPlus size={14} />}>
                        {t('webTrading.qc.pick')}
                      </Button>
                    )}
                  </FileButton>
                  <NumberInput size="xs" w={190} label={t('webTrading.qc.thickness')} min={0} decimalScale={1} value={thickness} onChange={(v) => setThickness(typeof v === 'number' ? v : '')} />
                  <Button size="xs" leftSection={<IconUpload size={14} />} disabled={!qcFiles.length} loading={uploading} onClick={() => void uploadQc()}>
                    {t('webTrading.qc.upload')}
                  </Button>
                </Group>
                {qcFiles.length ? (
                  <Text size="xs" c="dimmed">
                    {t('webTrading.qc.picked', { n: qcFiles.length })}
                  </Text>
                ) : null}
              </Stack>
            </Paper>
          ) : null}

          <Divider />
          <Text size="sm" fw={600}>
            {t('webTrading.ship.title')}
          </Text>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
            <TextInput size="xs" label={t('webTrading.ship.transporter')} value={form.transporterName ?? ''} onChange={(e) => set({ transporterName: e.currentTarget.value })} />
            <NumberInput size="xs" label={t('webTrading.ship.rate')} min={0} value={form.transportRate ?? ''} onChange={(v) => set({ transportRate: typeof v === 'number' ? v : null })} />
            <TextInput size="xs" label={t('webTrading.ship.lr')} value={form.lrNo ?? ''} onChange={(e) => set({ lrNo: e.currentTarget.value })} />
            <TextInput size="xs" label={t('webTrading.ship.vehicle')} value={form.vehicleNo ?? ''} onChange={(e) => set({ vehicleNo: e.currentTarget.value })} />
            <TextInput size="xs" label={t('webTrading.ship.driver')} value={form.driverPhone ?? ''} onChange={(e) => set({ driverPhone: e.currentTarget.value })} />
            <TextInput size="xs" label={t('webTrading.ship.eway')} value={form.ewayBillNo ?? ''} onChange={(e) => set({ ewayBillNo: e.currentTarget.value })} />
          </SimpleGrid>
          <Group gap="xs" wrap="wrap">
            <Button size="xs" variant="default" loading={busy('transport_rfq', true)} onClick={() => run('transport_rfq', { dryRun: true })}>
              {t('webTrading.ship.askTransportersPreview')}
            </Button>
            <Button size="xs" variant="light" loading={busy('transport_rfq')} onClick={() => run('transport_rfq')}>
              {t('webTrading.ship.askTransporters')}
            </Button>
            <Button size="xs" variant="default" loading={busy('transport')} onClick={() => run('transport', { transporterName: form.transporterName, transportRate: form.transportRate })}>
              {t('webTrading.ship.saveTransport')}
            </Button>
            <Button size="xs" variant="default" leftSection={<IconEye size={14} />} loading={busy('dispatch', true)} onClick={() => run('dispatch', { ...form, dryRun: true })}>
              {t('webTrading.ship.dispatchPreview')}
            </Button>
            <Button size="xs" leftSection={<IconTruckDelivery size={14} />} loading={busy('dispatch')} onClick={() => run('dispatch', { ...form })}>
              {t('webTrading.ship.dispatch')}
            </Button>
          </Group>
          {last?.dryRun ? <MessagePreview text={last.text} note={t('webTrading.quote.notSent')} /> : null}
          <Group gap="xs" align="flex-end" wrap="nowrap">
            <TextInput size="xs" style={{ flex: 1 }} label={t('webTrading.ship.trackingNote')} value={form.note ?? ''} onChange={(e) => set({ note: e.currentTarget.value })} />
            <Button size="xs" variant="light" disabled={!form.note?.trim()} loading={busy('tracking')} onClick={() => run('tracking', { note: form.note, notifyCustomer: true })}>
              {t('webTrading.ship.addTracking')}
            </Button>
          </Group>
          {s?.tracking?.length ? (
            <Stack gap={2}>
              <Text size="xs" c="dimmed">
                {t('webTrading.ship.tracking')}
              </Text>
              {s.tracking.map((tr, i) => (
                <Text key={i} size="xs">
                  {dateTime(tr.at, locale)} · {tr.note}
                </Text>
              ))}
            </Stack>
          ) : null}
          {s ? (
            <SimpleGrid cols={{ base: 2 }} spacing="xs">
              <div>
                <Text size="xs" c="dimmed">
                  {t('webTrading.ship.dispatched')}
                </Text>
                <Text size="sm">{dateTime(s.dispatchedAt, locale)}</Text>
              </div>
              <div>
                <Text size="xs" c="dimmed">
                  {t('webTrading.ship.delivered')}
                </Text>
                <Text size="sm">{dateTime(s.deliveredAt, locale)}</Text>
              </div>
            </SimpleGrid>
          ) : null}
          {s && s.status === 'dispatched' ? (
            <Group gap="xs" align="flex-end">
              <NumberInput size="xs" w={150} label={t('webTrading.ship.breakage')} min={0} value={delivery} onChange={(v) => setDelivery(typeof v === 'number' ? v : '')} />
              <Button size="xs" color="green" loading={busy('delivered')} onClick={() => run('delivered', { breakageQty: delivery === '' ? null : delivery })}>
                {t('webTrading.ship.markDelivered')}
              </Button>
            </Group>
          ) : null}
          {s?.deliveryPhotos?.length ? (
            <>
              <Text size="xs" c="dimmed">
                {t('webTrading.ship.deliveryPhotos')}
              </Text>
              <Photos photos={s.deliveryPhotos} />
            </>
          ) : null}
        </Stack>
      )}
    </Panel>
  );
}

/** Complaints after delivery: who is at fault, the claim, and its status. */
export function ComplaintsPanel({ deal }: { deal: TradeDealDetail }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const view = useDealPart(deal.id, 'shipment', () => TradingService.shipment(deal.id));
  const list = view.data?.complaints ?? [];
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [fault, setFault] = useState<TradeComplaint['fault']>('unknown');
  const [claim, setClaim] = useState<number | ''>('');
  const add = useMutation({
    mutationFn: () => TradingService.addComplaint(deal.id, { description: description.trim(), fault, claimAmount: claim === '' ? null : claim }),
    onSuccess: (res) => {
      notifications.show({ color: res?.late ? 'yellow' : 'green', message: res?.late ? t('webTrading.complaint.late') : t('webTrading.complaint.added') });
      setOpen(false);
      setDescription('');
      setClaim('');
      void qc.invalidateQueries({ queryKey: TRADING_KEYS.part(deal.id, 'shipment') });
      void qc.invalidateQueries({ queryKey: TRADING_KEYS.deal(deal.id) });
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });
  return (
    <Panel
      title={t('webTrading.deal.complaints')}
      right={
        view.missing ? null : (
          <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => setOpen((o) => !o)}>
            {t('webTrading.complaint.add')}
          </Button>
        )
      }
    >
      {view.missing ? (
        <NotLive t={t} />
      ) : list.length ? (
        <Stack gap="xs">
          {list.map((c) => (
            <Paper key={c.id} withBorder p="xs" radius="sm">
              <Group justify="space-between" gap="xs" wrap="wrap">
                <Group gap={6}>
                  <Badge size="xs" variant="light" tt="none">
                    {codeLabel(t, 'complaintStatus', c.status)}
                  </Badge>
                  <Badge size="xs" variant="outline" color="gray" tt="none">
                    {codeLabel(t, 'fault', c.fault)}
                  </Badge>
                </Group>
                <Text size="xs" c="dimmed">
                  {dateTime(c.createdAt, locale)}
                </Text>
              </Group>
              <Text size="sm">{c.description}</Text>
              {num(c.claimAmount) ? (
                <Text size="xs">
                  {t('webTrading.complaint.claim')}: {money(c.claimAmount, deal.currency, locale)}
                </Text>
              ) : null}
              <Photos photos={c.photos} size={48} />
            </Paper>
          ))}
        </Stack>
      ) : (
        <EmptyLine>{t('webTrading.complaint.none')}</EmptyLine>
      )}
      {open ? (
        <Stack gap="xs">
          <Textarea autosize minRows={2} label={t('webTrading.complaint.what')} value={description} onChange={(e) => setDescription(e.currentTarget.value)} />
          <Group gap="xs" align="flex-end" wrap="wrap">
            <Select
              size="xs"
              label={t('webTrading.complaint.fault')}
              data={FAULTS.map((f) => ({ value: f, label: t(`webTrading.fault.${f}`) }))}
              value={fault}
              onChange={(v) => setFault((v as TradeComplaint['fault']) || 'unknown')}
              allowDeselect={false}
              w={160}
            />
            <NumberInput size="xs" label={t('webTrading.complaint.claim')} min={0} value={claim} onChange={(v) => setClaim(typeof v === 'number' ? v : '')} w={140} />
            <Button size="xs" disabled={!description.trim()} loading={add.isPending} onClick={() => add.mutate()}>
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      ) : null}
    </Panel>
  );
}
