'use client';

import { useState } from 'react';
import { Alert, Badge, Button, Group, NumberInput, Paper, SegmentedControl, Stack, Table, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconEye, IconSend } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { GuideVideoSlot } from '@/components/guide-videos/GuideVideoSlot';
import {
  TRADING_KEYS,
  TradingService,
  num,
  type NegotiationResult,
  type RelayAskResult,
  type TradeDealDetail,
  type TradeNegotiationSide,
} from '@/services/trading.service';
import { EmptyLine, NotLive, Panel, SideBadge, codeLabel, dateTime, errText, money } from '../trading-format';
import { useDealPart } from './useDealPart';

/** Questions between the two sides: the customer's words, what went to the vendor (identity removed), the answer. */
export function RelayPanel({ deal }: { deal: TradeDealDetail }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [question, setQuestion] = useState('');
  const threads = useDealPart(deal.id, 'relay', () => TradingService.relay(deal.id), { refetchInterval: 60_000 });
  const [preview, setPreview] = useState<RelayAskResult | null>(null);
  const ask = useMutation({
    mutationFn: (dryRun: boolean) => TradingService.ask(deal.id, question.trim(), dryRun),
    onSuccess: (res, dryRun) => {
      if (dryRun) {
        setPreview(res);
        return;
      }
      setQuestion('');
      setPreview(null);
      notifications.show({ color: res?.escalated ? 'yellow' : 'green', message: res?.escalated ? t('webTrading.relay.escalated') : res?.blocked ? t('webTrading.quote.blocked', { reason: res.blocked }) : t('webTrading.relay.asked') });
      void qc.invalidateQueries({ queryKey: TRADING_KEYS.part(deal.id, 'relay') });
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });
  const rows = threads.data ?? [];
  return (
    <Panel title={t('webTrading.deal.relay')} side={<SideBadge t={t} side="internal" />} right={<GuideVideoSlot featureKey="trading-relay" />}>
      <Text size="xs" c="dimmed">
        {t('webTrading.relay.hint')}
      </Text>
      {threads.isLoading ? (
        <EmptyLine>{t('app.loading')}</EmptyLine>
      ) : threads.missing ? (
        <NotLive t={t} />
      ) : threads.isError ? (
        <Alert color="red" variant="light">
          {errText(threads.error, t)}
        </Alert>
      ) : !rows.length ? (
        <EmptyLine>{t('webTrading.relay.empty')}</EmptyLine>
      ) : (
        <Stack gap="xs">
          {rows.map((r) => (
            <Paper key={r.id} withBorder p="xs" radius="sm">
              <Group justify="space-between" gap="xs" wrap="wrap">
                <Badge size="xs" variant="light" tt="none">
                  {codeLabel(t, 'relayStatus', r.status)}
                </Badge>
                <Text size="xs" c="dimmed">
                  {dateTime(r.askedAt, locale)}
                </Text>
              </Group>
              <Text size="sm" mt={4}>
                <Text span size="xs" c="blue" fw={600}>
                  {t('webTrading.side.customer')}:{' '}
                </Text>
                {r.question}
              </Text>
              {r.vendorQuestion ? (
                <Text size="sm">
                  <Text span size="xs" c="orange" fw={600}>
                    {t('webTrading.relay.toVendor')}:{' '}
                  </Text>
                  {r.vendorQuestion}
                </Text>
              ) : null}
              {r.answer ? (
                <Text size="sm">
                  <Text span size="xs" c="green" fw={600}>
                    {t('webTrading.relay.answer')} ({codeLabel(t, 'answeredBy', r.answeredBy)}):{' '}
                  </Text>
                  {r.answer}
                </Text>
              ) : null}
            </Paper>
          ))}
        </Stack>
      )}
      {!threads.missing ? (
        <Group align="flex-end" gap="xs" wrap="nowrap">
          <Textarea
            style={{ flex: 1 }}
            autosize
            minRows={1}
            maxRows={4}
            label={t('webTrading.relay.askLabel')}
            placeholder={t('webTrading.relay.askPh')}
            value={question}
            onChange={(e) => {
              setQuestion(e.currentTarget.value);
              setPreview(null);
            }}
          />
          <Button variant="default" leftSection={<IconEye size={14} />} disabled={!question.trim()} loading={ask.isPending && ask.variables === true} onClick={() => ask.mutate(true)}>
            {t('webTrading.quote.preview')}
          </Button>
          <Button leftSection={<IconSend size={14} />} disabled={!question.trim() || !preview} loading={ask.isPending && ask.variables === false} onClick={() => ask.mutate(false)}>
            {t('webTrading.relay.ask')}
          </Button>
        </Group>
      ) : null}
      {preview ? (
        <Paper withBorder p="xs" radius="sm">
          {preview.answer ? (
            <Text size="sm">
              <Text span size="xs" c="green" fw={600}>
                {t('webTrading.relay.botWillAnswer')} ({codeLabel(t, 'answeredBy', preview.answeredBy)}):{' '}
              </Text>
              {preview.answer}
            </Text>
          ) : null}
          {preview.vendorQuestion ? (
            <Text size="sm">
              <Text span size="xs" c="orange" fw={600}>
                {t('webTrading.relay.toVendor')}:{' '}
              </Text>
              {preview.vendorQuestion}
            </Text>
          ) : null}
          {preview.escalated ? <Text size="xs">{t('webTrading.relay.escalated')}</Text> : null}
          <Text size="xs" c="dimmed">
            {t('webTrading.quote.notSent')}
          </Text>
        </Paper>
      ) : null}
    </Panel>
  );
}

/** Offer / counter rounds on both sides with the engine's reason and the packages it offered. */
export function NegotiationPanel({ deal }: { deal: TradeDealDetail }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const rounds = useDealPart(deal.id, 'negotiation', () => TradingService.negotiation(deal.id), { refetchInterval: 60_000 });
  const [side, setSide] = useState<TradeNegotiationSide>('customer');
  const [offer, setOffer] = useState<number | ''>('');
  const [result, setResult] = useState<NegotiationResult | null>(null);
  const run = useMutation({
    mutationFn: (dryRun: boolean) => TradingService.negotiate(deal.id, { side, offer: Number(offer), dryRun }),
    onSuccess: (res, dryRun) => {
      setResult(res);
      if (!dryRun) {
        setOffer('');
        notifications.show({ color: 'green', message: t('webTrading.nego.recorded') });
        void qc.invalidateQueries({ queryKey: TRADING_KEYS.part(deal.id, 'negotiation') });
        void qc.invalidateQueries({ queryKey: TRADING_KEYS.deal(deal.id) });
      }
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });
  const rows = rounds.data?.rounds ?? [];
  const pendingAsk = rounds.data?.pendingVendorAsk ?? null;
  const decision = result?.decision ?? result?.vendorDecision ?? null;
  const pkgText = (p: Record<string, unknown>) =>
    [
      p.rate != null ? money(p.rate, deal.currency, locale) : null,
      p.advancePct != null ? t('webTrading.nego.pkgAdvance', { n: String(p.advancePct) }) : null,
      p.deliveryDays != null ? t('webTrading.nego.pkgDays', { n: String(p.deliveryDays) }) : null,
      p.qty != null ? `${String(p.qty)} ${deal.unit}` : null,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <Panel title={t('webTrading.deal.negotiation')} side={<SideBadge t={t} side="internal" />} right={<GuideVideoSlot featureKey="trading-negotiation" />}>
      <Text size="xs" c="dimmed">
        {t('webTrading.nego.hint')}
      </Text>
      {pendingAsk ? (
        <Alert color="orange" variant="light" p="xs">
          <Text size="xs">
            {t('webTrading.nego.pendingAsk', {
              offer: money(pendingAsk.customerOffer, deal.currency, locale),
              ask: money(pendingAsk.askVendor, deal.currency, locale),
              old: money(pendingAsk.vendorOldRate, deal.currency, locale),
            })}
          </Text>
        </Alert>
      ) : null}
      {rounds.isLoading ? (
        <EmptyLine>{t('app.loading')}</EmptyLine>
      ) : rounds.missing ? (
        <NotLive t={t} />
      ) : rounds.isError ? (
        <Alert color="red" variant="light">
          {errText(rounds.error, t)}
        </Alert>
      ) : !rows.length ? (
        <EmptyLine>{t('webTrading.nego.empty')}</EmptyLine>
      ) : (
        <Table.ScrollContainer minWidth={640}>
          <Table verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webTrading.col.side')}</Table.Th>
                <Table.Th>#</Table.Th>
                <Table.Th ta="right">{t('webTrading.col.offer')}</Table.Th>
                <Table.Th ta="right">{t('webTrading.col.counter')}</Table.Th>
                <Table.Th>{t('webTrading.col.action')}</Table.Th>
                <Table.Th>{t('webTrading.col.reason')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>
                    <SideBadge t={t} side={r.side} />
                  </Table.Td>
                  <Table.Td>{r.roundNo}</Table.Td>
                  <Table.Td ta="right">{money(r.theirOffer, deal.currency, locale)}</Table.Td>
                  <Table.Td ta="right">{money(r.ourCounter, deal.currency, locale)}</Table.Td>
                  <Table.Td>{codeLabel(t, 'negoAction', r.action)}</Table.Td>
                  <Table.Td>
                    <Text size="xs">{r.reason || '—'}</Text>
                    {r.packages?.length ? (
                      <Stack gap={0} mt={2}>
                        {r.packages.map((p, i) => (
                          <Text key={i} size="xs" c="dimmed">
                            {t('webTrading.nego.package', { n: i + 1 })}: {pkgText(p)}
                          </Text>
                        ))}
                      </Stack>
                    ) : null}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {!rounds.missing ? (
        <Stack gap="xs">
          <Group align="flex-end" gap="xs" wrap="wrap">
            <SegmentedControl
              size="xs"
              value={side}
              onChange={(v) => { setSide(v as TradeNegotiationSide); setResult(null); }}
              data={[
                { value: 'customer', label: t('webTrading.side.customer') },
                { value: 'vendor', label: t('webTrading.side.vendor') },
              ]}
            />
            <NumberInput size="xs" label={t('webTrading.nego.offerLabel', { unit: deal.unit })} value={offer} onChange={(v) => { setOffer(typeof v === 'number' ? v : ''); setResult(null); }} min={0} w={160} />
            <Button size="xs" variant="default" leftSection={<IconEye size={14} />} disabled={offer === ''} loading={run.isPending && run.variables === true} onClick={() => run.mutate(true)}>
              {t('webTrading.nego.check')}
            </Button>
            <Button size="xs" leftSection={<IconSend size={14} />} disabled={offer === '' || !result} loading={run.isPending && run.variables === false} onClick={() => run.mutate(false)}>
              {t('webTrading.nego.apply')}
            </Button>
          </Group>
          {result ? (
            <Paper withBorder p="xs" radius="sm">
              <Text size="sm">
                <Text span fw={600}>
                  {decision ? codeLabel(t, 'negoAction', decision.action) : t('webTrading.nego.noDecision')}
                </Text>
                {num(decision?.rate ?? decision?.askVendor ?? null) !== null ? ` · ${money(decision?.rate ?? decision?.askVendor, deal.currency, locale)}` : ''}
                {decision?.margin != null ? ` · ${t('webTrading.col.margin')} ${money(decision.margin, deal.currency, locale)}` : ''}
              </Text>
              {decision?.reason ? (
                <Text size="xs" c="dimmed">
                  {decision.reason}
                </Text>
              ) : null}
              {decision?.approval?.length ? (
                <Text size="xs" c="orange">
                  {t('webTrading.close.needsApproval')} {decision.approval.map((a) => codeLabel(t, 'trigger', a)).join(', ')}
                </Text>
              ) : null}
              {(result.packages ?? []).map((p, i) => (
                <Text key={i} size="xs">
                  {t('webTrading.nego.package', { n: i + 1 })}: {pkgText(p)}
                </Text>
              ))}
            </Paper>
          ) : null}
        </Stack>
      ) : null}
    </Panel>
  );
}
