'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Divider,
  Drawer,
  Group,
  Loader,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { IconEdit, IconLink, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { SALES_KEYS, SalesService, type SaleSourceRecord } from '@/services/sales.service';
import { SALE_STATUS, saleDay, saleMoney, sourceLabel } from './sales-format';
import { CancelSaleModal, LinkSaleModal, WonButtons } from './SaleActions';
import { ValueHow } from './SaleValueParts';
import { ConfirmEstimateButton } from './SalesValueConfirmList';
import { SaleEditor } from './SaleEditor';
import classes from './sales.module.css';

function answerText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(answerText).filter(Boolean).join(', ');
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.label === 'string') return o.label;
    if (typeof o.name === 'string') return o.name;
    if (typeof o.value === 'string' || typeof o.value === 'number') return String(o.value);
    return JSON.stringify(v);
  }
  return String(v);
}

function SourceRecord({ rec, currency, locale }: { rec: SaleSourceRecord; currency: string; locale: string }) {
  const { t } = useT();
  if (rec.kind === 'proforma') {
    return (
      <Stack gap={6}>
        <Group justify="space-between">
          <Anchor component={Link} href={`/dashboard/proformas?open=${rec.id}`} size="sm" fw={600}>
            {t('webSalesLedger.detail.pi', { number: rec.number || '—' })}
          </Anchor>
          {rec.status && <Badge size="sm" variant="light" color="gray">{rec.status}</Badge>}
        </Group>
        <div className={classes.answers}>
          <span className={classes.answerLabel}>{t('webSalesLedger.detail.piTotal')}</span>
          <span className={classes.answerValue}>{saleMoney(rec.grandTotal, rec.currency || currency)}</span>
          <span className={classes.answerLabel}>{t('webSalesLedger.detail.piReceived')}</span>
          <span className={classes.answerValue}>{saleMoney(rec.receivedTotal, rec.currency || currency)}</span>
        </div>
      </Stack>
    );
  }
  if (rec.kind === 'trade_deal') {
    return (
      <Stack gap={6}>
        <Anchor component={Link} href="/dashboard/trading" size="sm" fw={600}>
          {t('webSalesLedger.detail.deal', { number: rec.dealNo || '—' })}
        </Anchor>
        <div className={classes.answers}>
          <span className={classes.answerLabel}>{t('webSalesLedger.detail.dealStage')}</span>
          <span className={classes.answerValue}>{rec.stage || '—'}</span>
          <span className={classes.answerLabel}>{t('webSalesLedger.editor.qty')}</span>
          <span className={classes.answerValue}>{rec.qty !== null && rec.qty !== undefined ? `${rec.qty}${rec.unit ? ` ${rec.unit}` : ''}` : '—'}</span>
          <span className={classes.answerLabel}>{t('webSalesLedger.detail.dealRate')}</span>
          <span className={classes.answerValue}>{rec.customerRate !== null && rec.customerRate !== undefined ? saleMoney(rec.customerRate, rec.currency || currency) : '—'}</span>
          <span className={classes.answerLabel}>{t('webSalesLedger.detail.piTotal')}</span>
          <span className={classes.answerValue}>{rec.totalValue !== null && rec.totalValue !== undefined ? saleMoney(rec.totalValue, rec.currency || currency) : '—'}</span>
        </div>
      </Stack>
    );
  }
  return (
    <Stack gap={6}>
      <Group justify="space-between">
        <Anchor component={Link} href={`/dashboard/operations/forms/${rec.formId}`} size="sm" fw={600}>
          {t('webSalesLedger.detail.form', { name: rec.formName || '—' })}
        </Anchor>
        {rec.submittedAt && (
          <Text size="xs" c="dimmed">
            {t('webSalesLedger.detail.submitted')} · {saleDay(rec.submittedAt, locale)}
          </Text>
        )}
      </Group>
      <div className={classes.answers}>
        {(rec.answers ?? []).map((a) => (
          <div key={a.key} style={{ display: 'contents' }}>
            <span className={classes.answerLabel}>{a.label}</span>
            <span className={classes.answerValue}>{answerText(a.value) || '—'}</span>
          </div>
        ))}
      </div>
    </Stack>
  );
}

/** One sale: parts, items, its lead and the record it came from (proforma / trade deal / form entry). */
export function SaleDetailDrawer({ saleId, onClose }: { saleId: string | null; onClose: () => void }) {
  const { t, locale } = useT();
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [linking, setLinking] = useState(false);
  const q = useQuery({
    queryKey: SALES_KEYS.detail(saleId || ''),
    queryFn: () => SalesService.detail(saleId!),
    enabled: Boolean(saleId),
  });
  const d = q.data;
  const s = d?.sale;
  const st = s ? SALE_STATUS[s.status] : null;
  const live = s && s.status !== 'cancelled';

  return (
    <>
      <Drawer opened={Boolean(saleId) && !editing} onClose={onClose} position="right" size="md" title={<Text fw={600}>{t('webSalesLedger.detail.title')}</Text>}>
        {q.isLoading ? (
          <Group justify="center" p="lg">
            <Loader size="sm" />
          </Group>
        ) : q.isError || !s ? (
          <Alert color="red" variant="light" title={t('webSalesLedger.detail.loadFailed')}>
            {q.error ? readableApiErrorMessage(q.error) : null}
          </Alert>
        ) : (
          <Stack gap="md">
            <Stack gap={4}>
              <Group gap="xs">
                {st && <Badge size="sm" color={st.color} variant="light">{t(st.label)}</Badge>}
                <Badge size="sm" variant="outline" color="gray">{sourceLabel(t, s.source)}</Badge>
                {s.unlinked && <Badge size="sm" color="orange" variant="light">{t('webSalesLedger.badge.unlinked')}</Badge>}
                {s.repeatOfLeadId && <Badge size="sm" color="teal" variant="light">{t('webSalesLedger.badge.repeat')}</Badge>}
              </Group>
              <Text size="xl" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {s.value === null ? t('webSalesLedger.badge.noValue') : saleMoney(s.value, s.currency)}
                {s.valueStanding === 'estimated' && (
                  <Badge ml="xs" size="xs" variant="light" color="yellow">{t('webSalesLedger.badge.estimated')}</Badge>
                )}
              </Text>
              <ValueHow sale={s} />
              {s.valueStanding === 'estimated' && live && <ConfirmEstimateButton saleId={s.id} />}
              <Text size="sm" c="dimmed">
                {saleDay(s.saleDate, locale)}
                {s.cancelledAt ? ` · ${t('webSalesLedger.detail.cancelledOn', { date: saleDay(s.cancelledAt, locale) })}` : ''}
              </Text>
            </Stack>

            {s.winState === 'proposed' && live && (
              <Alert variant="light" color="green" title={t('webSalesLedger.won.ask')}>
                <Stack gap="xs">
                  <Text size="sm">{t('webSalesLedger.detail.wonProposed')}</Text>
                  <WonButtons saleId={s.id} />
                </Stack>
              </Alert>
            )}

            <div className={classes.answers}>
              <span className={classes.answerLabel}>{t('webSalesLedger.col.customer')}</span>
              <span className={classes.answerValue}>{s.customerName || d.lead?.name || '—'}</span>
              <span className={classes.answerLabel}>{t('webSalesLedger.detail.phone')}</span>
              <span className={classes.answerValue}>{s.customerPhone || d.lead?.phone || '—'}</span>
              <span className={classes.answerLabel}>{t('webSalesLedger.editor.city')}</span>
              <span className={classes.answerValue}>{s.city || '—'}</span>
              <span className={classes.answerLabel}>{t('webSalesLedger.col.salesperson')}</span>
              <span className={classes.answerValue}>{s.salespersonName || '—'}</span>
              <span className={classes.answerLabel}>{t('webSalesLedger.detail.paid')}</span>
              <span className={classes.answerValue}>{saleMoney(s.paidAmount, s.currency)}</span>
              {s.notes && (
                <>
                  <span className={classes.answerLabel}>{t('webSalesLedger.editor.notes')}</span>
                  <span className={classes.answerValue}>{s.notes}</span>
                </>
              )}
            </div>

            {d.lead && (
              <Group justify="space-between" wrap="nowrap">
                <Stack gap={0} style={{ minWidth: 0 }}>
                  <Text size="xs" c="dimmed">{t('webSalesLedger.editor.lead')}</Text>
                  <Text size="sm" fw={500} truncate>
                    {d.lead.name || d.lead.phone || '—'}
                    {d.lead.stageName ? ` · ${d.lead.stageName}` : ''}
                    {d.lead.dealSequence && d.lead.dealSequence > 1 ? ` · ${t('webSalesLedger.detail.dealNo', { n: d.lead.dealSequence })}` : ''}
                  </Text>
                </Stack>
                <Button component={Link} href={`/dashboard/leads/${d.lead.id}`} size="xs" variant="default">
                  {t('webSalesLedger.detail.openLead')}
                </Button>
              </Group>
            )}

            <Divider label={t('webSalesLedger.editor.items')} labelPosition="left" />
            {s.items.length === 0 ? (
              <Text size="sm" c="dimmed">{t('webSalesLedger.items.none')}</Text>
            ) : (
              <Table verticalSpacing={4} fz="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webSalesLedger.editor.itemName')}</Table.Th>
                    <Table.Th className={classes.num}>{t('webSalesLedger.editor.qty')}</Table.Th>
                    <Table.Th className={classes.num}>{t('webSalesLedger.editor.amount')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {s.items.map((it, i) => (
                    <Table.Tr key={i}>
                      <Table.Td>
                        <Text size="sm">{it.name || it.lotRef || '—'}</Text>
                        {(it.lotRef || it.family) && (
                          <Text size="xs" c="dimmed">
                            {[it.name ? it.lotRef : null, it.family].filter(Boolean).join(' · ')}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td className={classes.num}>
                        {it.quantity !== null && it.quantity !== undefined ? `${it.quantity}${it.unit ? ` ${it.unit}` : ''}` : '—'}
                        {it.rate ? <Text size="xs" c="dimmed">@ {saleMoney(it.rate, s.currency)}</Text> : null}
                      </Table.Td>
                      <Table.Td className={classes.num}>
                        {it.amount ? saleMoney(it.amount, s.currency) : it.quantity && it.rate ? saleMoney(it.quantity * it.rate, s.currency) : '—'}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}

            <Divider label={t('webSalesLedger.detail.sourceRecord')} labelPosition="left" />
            {d.sourceRecord ? (
              <SourceRecord rec={d.sourceRecord} currency={s.currency} locale={locale} />
            ) : (
              <Text size="sm" c="dimmed">
                {s.source === 'manual' ? t('webSalesLedger.detail.noSource') : t('webSalesLedger.detail.sourceMissing')}
              </Text>
            )}

            {live && (
              <>
                <Divider />
                <Group gap="xs">
                  <Button size="xs" variant="default" leftSection={<IconEdit size={14} />} onClick={() => setEditing(true)}>
                    {t('webSalesLedger.detail.edit')}
                  </Button>
                  <Button size="xs" variant="default" leftSection={<IconLink size={14} />} onClick={() => setLinking(true)}>
                    {t('webSalesLedger.detail.link')}
                  </Button>
                  <Button size="xs" variant="subtle" color="red" leftSection={<IconX size={14} />} onClick={() => setCancelling(true)}>
                    {t('webSalesLedger.detail.cancel')}
                  </Button>
                </Group>
              </>
            )}
          </Stack>
        )}
      </Drawer>
      {s && (
        <>
          <SaleEditor opened={editing} onClose={() => setEditing(false)} sale={s} leadLabel={d?.lead?.name} />
          <CancelSaleModal saleId={s.id} opened={cancelling} onClose={() => setCancelling(false)} />
          <LinkSaleModal saleId={s.id} opened={linking} onClose={() => setLinking(false)} />
        </>
      )}
    </>
  );
}
