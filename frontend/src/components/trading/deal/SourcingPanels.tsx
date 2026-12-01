'use client';

import { useState } from 'react';
import { Alert, Badge, Button, Group, Image, NumberInput, Paper, ScrollArea, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconEye, IconSend } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useT, type AppT } from '@/i18n/app';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import {
  TRADING_KEYS,
  TradingService,
  num,
  type CustomerQuoteResult,
  type TradeDealDetail,
  type TradeMediaRef,
  type SendRfqResult,
} from '@/services/trading.service';
import { EmptyLine, NotLive, Panel, SideBadge, codeLabel, errText, money, qtyText } from '../trading-format';
import { useDealPart } from './useDealPart';

/** One photo: private bucket / storage links are loaded with the sign-in (useResolvedMediaUrl). */
function PhotoThumb({ photo, size }: { photo: TradeMediaRef; size: number }) {
  const { url } = useResolvedMediaUrl(photo.url ?? null, photo.storageKey ?? null);
  const full = url ?? photo.url;
  if (!full) return null;
  return (
    <a href={full} target="_blank" rel="noreferrer">
      <Image src={full} w={size} h={size} radius="sm" fit="cover" alt="" />
    </a>
  );
}

export function Photos({ photos, size = 64 }: { photos: TradeMediaRef[] | undefined; size?: number }) {
  const list = (photos ?? []).filter((p) => p.url || p.storageKey);
  if (!list.length) return null;
  return (
    <Group gap={6} wrap="wrap">
      {list.slice(0, 8).map((p, i) => (
        <PhotoThumb key={`${p.storageKey ?? p.url}-${i}`} photo={p} size={size} />
      ))}
    </Group>
  );
}

/** What the customer asked for, item by item, with their photos. */
export function ItemsPanel({ deal }: { deal: TradeDealDetail }) {
  const { t } = useT();
  const r = deal.requirement ?? {};
  return (
    <Panel title={t('webTrading.deal.items')} side={<SideBadge t={t} side="customer" />}>
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
        {(
          [
            ['material', r.material],
            ['size', r.size],
            ['thickness', r.thickness],
            ['finish', r.finish],
            ['qty', r.qty ? qtyText(r.qty, r.unit ?? deal.unit) : null],
            ['city', r.city],
            ['budget', r.budget ? money(r.budget, deal.currency) : null],
            ['timeline', r.timeline],
          ] as const
        ).map(([k, v]) => (
          <div key={k}>
            <Text size="xs" c="dimmed">
              {t(`webTrading.field.${k}`)}
            </Text>
            <Text size="sm">{v || '—'}</Text>
          </div>
        ))}
      </SimpleGrid>
      {r.notes ? <Text size="sm">{r.notes}</Text> : null}
      {deal.items.length ? (
        <Stack gap="xs">
          {deal.items.map((it) => (
            <Paper key={it.id} withBorder p="xs" radius="sm">
              <Group justify="space-between" gap="xs" wrap="wrap">
                <Text size="sm" fw={600}>
                  {it.materialGuess || t('webTrading.deal.unknownMaterial')}
                </Text>
                <Group gap={6}>
                  {it.catalogMatch ? (
                    <Badge size="xs" variant="light" tt="none">
                      {codeLabel(t, 'catalogMatch', it.catalogMatch)}
                    </Badge>
                  ) : null}
                  <Text size="xs" c="dimmed">
                    {qtyText(it.qty, it.unit)}
                  </Text>
                </Group>
              </Group>
              <Text size="xs" c="dimmed">
                {[it.spec?.size, it.spec?.thicknessMm ? `${it.spec.thicknessMm} mm` : null, it.spec?.finish, it.spec?.form ? t(`webTrading.form.${it.spec.form}`) : null]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              <Photos photos={it.photos} />
            </Paper>
          ))}
        </Stack>
      ) : null}
    </Panel>
  );
}


/** Vendor side: every vendor's quote side by side; the trader picks one. Never shown to the customer. */
export function VendorComparisonPanel({ deal }: { deal: TradeDealDetail }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const quotes = useDealPart(deal.id, 'quotes', () => TradingService.quotes(deal.id), { refetchInterval: 60_000 });
  const firstItem = deal.items[0];
  const pickQuote = useMutation({
    mutationFn: (quoteId: string) => TradingService.pickQuote(quoteId),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webTrading.deal.picked') });
      void qc.invalidateQueries({ queryKey: TRADING_KEYS.deal(deal.id) });
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });
  const rfq = useMutation({
    mutationFn: (dryRun: boolean) => TradingService.sendRfq(firstItem!.id, { dryRun }),
    onSuccess: (res, dryRun) => {
      setRfqPlan(dryRun ? res : null);
      notifications.show({ color: dryRun ? 'blue' : 'green', message: dryRun ? t('webTrading.deal.rfqPreview', { n: res?.vendors?.length ?? 0 }) : t('webTrading.deal.rfqSent') });
      void qc.invalidateQueries({ queryKey: TRADING_KEYS.deal(deal.id) });
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });
  const rows = quotes.data ?? [];
  const chosen = deal.chosenQuoteId;
  const [rfqPlan, setRfqPlan] = useState<SendRfqResult | null>(null);

  return (
    <Panel
      title={t('webTrading.deal.comparison')}
      side={<SideBadge t={t} side="vendor" />}
      right={
        firstItem ? (
          <Group gap="xs">
            <Button size="xs" variant="default" leftSection={<IconEye size={14} />} loading={rfq.isPending && rfq.variables === true} onClick={() => rfq.mutate(true)}>
              {t('webTrading.deal.rfqDryRun')}
            </Button>
            <Button size="xs" variant="light" leftSection={<IconSend size={14} />} loading={rfq.isPending && rfq.variables === false} onClick={() => rfq.mutate(false)}>
              {t('webTrading.deal.sendRfq')}
            </Button>
          </Group>
        ) : null
      }
    >
      <Text size="xs" c="dimmed">
        {t('webTrading.deal.vendorPrivacy')}
      </Text>
      {rfqPlan ? (
        <Paper withBorder p="xs" radius="sm">
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            {rfqPlan.text}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            {t('webTrading.deal.rfqTo', { wave: rfqPlan.wave })}{' '}
            {rfqPlan.vendors.map((v) => `${v.vendor || t('webTrading.deal.vendor')} (${v.grade})`).join(', ') || '—'}
          </Text>
        </Paper>
      ) : null}
      {quotes.isLoading ? (
        <EmptyLine>{t('app.loading')}</EmptyLine>
      ) : quotes.missing ? (
        <NotLive t={t} />
      ) : quotes.isError ? (
        <Alert color="red" variant="light">
          {errText(quotes.error, t)}
        </Alert>
      ) : !rows.length ? (
        <EmptyLine>{t('webTrading.deal.noQuotes')}</EmptyLine>
      ) : (
        <Table.ScrollContainer minWidth={820}>
          <Table verticalSpacing="xs" striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webTrading.col.vendor')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.col.rate')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.col.stock')}</Table.Th>
                <Table.Th>{t('webTrading.col.size')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.col.freight')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.col.landed')}</Table.Th>
                <Table.Th>{t('webTrading.col.grade')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.col.photoMatch')}</Table.Th>
                <Table.Th>{t('webTrading.col.flags')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((q) => {
                const match = q.photoMatch;
                const isChosen = q.picked || q.quoteId === chosen;
                return (
                  <Table.Tr key={q.quoteId}>
                    <Table.Td>
                      <Text size="sm" fw={500}>
                        {q.vendor || t('webTrading.deal.vendor')}
                      </Text>
                      {q.replyMinutes != null ? (
                        <Text size="xs" c="dimmed">
                          {t('webTrading.deal.repliedIn', { n: Math.round(q.replyMinutes) })}
                        </Text>
                      ) : null}
                    </Table.Td>
                    <Table.Td ta="right">{money(q.rate, deal.currency, locale)}</Table.Td>
                    <Table.Td ta="right">{qtyText(q.stockQty, q.unit ?? deal.unit)}</Table.Td>
                    <Table.Td>{[q.size, q.thicknessMm ? `${q.thicknessMm} mm` : null, q.finish].filter(Boolean).join(' · ') || '—'}</Table.Td>
                    <Table.Td ta="right">{money(q.freight, deal.currency, locale)}</Table.Td>
                    <Table.Td ta="right">
                      <Text size="sm" fw={600}>
                        {money(q.landed, deal.currency, locale)}
                      </Text>
                    </Table.Td>
                    <Table.Td>{q.grade || '—'}</Table.Td>
                    <Table.Td ta="right">{match === null ? '—' : `${Math.round(match)}%`}</Table.Td>
                    <Table.Td>
                      <Group gap={4}>
                        {[...(q.flags ?? []), ...(q.blockers ?? [])].map((f) => (
                          <Badge key={f} size="xs" color="orange" variant="light" tt="none">
                            {codeLabel(t, 'flag', f)}
                          </Badge>
                        ))}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      {isChosen ? (
                        <Badge color="green" leftSection={<IconCheck size={12} />} tt="none">
                          {t('webTrading.deal.chosen')}
                        </Badge>
                      ) : (
                        <Button size="xs" variant="light" loading={pickQuote.isPending && pickQuote.variables === q.quoteId} onClick={() => pickQuote.mutate(q.quoteId)}>
                          {t('webTrading.deal.pick')}
                        </Button>
                      )}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Panel>
  );
}

function QuoteResult({ t, r, currency }: { t: AppT; r: CustomerQuoteResult; currency: string }) {
  return (
    <Paper withBorder p="sm" radius="sm">
      <SimpleGrid cols={{ base: 3 }} spacing="xs">
        {(
          [
            ['landed', r.landed],
            ['floor', r.floor],
            ['suggested', r.suggestedRate ?? r.customerRate],
          ] as const
        ).map(([k, v]) => (
          <div key={k}>
            <Text size="xs" c="dimmed">
              {t(`webTrading.quote.${k}`)}
            </Text>
            <Text fw={k === 'suggested' ? 700 : 500}>{money(v, currency)}</Text>
          </div>
        ))}
      </SimpleGrid>
      {r.dryRun && r.needsApproval?.length ? (
        <Text size="xs" c="orange" mt={6}>
          {t('webTrading.quote.needsApproval', { what: r.needsApproval.map((c) => codeLabel(t, 'trigger', c)).join(', ') })}
        </Text>
      ) : null}
      {r.message ? (
        <ScrollArea.Autosize mah={160} mt="xs">
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            {r.message}
          </Text>
        </ScrollArea.Autosize>
      ) : null}
      <Text size="xs" c="dimmed" mt={4}>
        {r.blocked ? t('webTrading.quote.blocked', { reason: r.blocked }) : r.sent ? t('webTrading.quote.sent') : r.approvalId ? t('webTrading.quote.waitingApproval') : t('webTrading.quote.notSent')}
      </Text>
    </Paper>
  );
}

/** Customer side: landed cost, floor and suggested rate; preview (dry run) before sending. */
export function CustomerQuotePanel({ deal }: { deal: TradeDealDetail }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [rate, setRate] = useState<number | ''>(num(deal.customerRate) ?? '');
  const [result, setResult] = useState<CustomerQuoteResult | null>(null);
  const send = useMutation({
    mutationFn: (dryRun: boolean) =>
      TradingService.customerQuote(deal.id, { quoteId: deal.chosenQuoteId ?? undefined, rate: rate === '' ? undefined : rate, dryRun }),
    onSuccess: (res, dryRun) => {
      setResult(res);
      if (res && rate === '' && res.customerRate) setRate(res.customerRate);
      if (!dryRun) {
        notifications.show({ color: res?.sent ? 'green' : 'blue', message: res?.sent ? t('webTrading.quote.sent') : t('webTrading.quote.notSent') });
        void qc.invalidateQueries({ queryKey: TRADING_KEYS.deal(deal.id) });
      }
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });
  return (
    <Panel title={t('webTrading.deal.customerQuote')} side={<SideBadge t={t} side="customer" />}>
      <Text size="xs" c="dimmed">
        {t('webTrading.quote.hint')}
      </Text>
      {!deal.chosenQuoteId ? <EmptyLine>{t('webTrading.quote.pickFirst')}</EmptyLine> : null}
      <Group align="flex-end" gap="xs" wrap="wrap">
        <NumberInput
          label={t('webTrading.quote.rate', { unit: deal.unit })}
          placeholder={t('webTrading.quote.ratePh')}
          value={rate}
          onChange={(v) => { setRate(typeof v === 'number' ? v : ''); setResult(null); }}
          min={0}
          w={180}
        />
        <Button variant="default" leftSection={<IconEye size={14} />} loading={send.isPending && send.variables === true} onClick={() => send.mutate(true)}>
          {t('webTrading.quote.preview')}
        </Button>
        <Button leftSection={<IconSend size={14} />} loading={send.isPending && send.variables === false} disabled={!result} onClick={() => send.mutate(false)}>
          {t('webTrading.quote.send')}
        </Button>
      </Group>
      {result ? <QuoteResult t={t} r={result} currency={deal.currency} /> : null}
    </Panel>
  );
}
