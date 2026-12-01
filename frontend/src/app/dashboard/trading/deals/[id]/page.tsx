'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Alert, Anchor, Button, Card, Group, Menu, Modal, ScrollArea, SimpleGrid, Skeleton, Stack, Text, TextInput, Timeline, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconChevronDown, IconPlayerPlay } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { GuideVideoSlot } from '@/components/guide-videos/GuideVideoSlot';
import {
  MANUAL_STAGE_TARGETS,
  TRADING_KEYS,
  TradingService,
  type TradeDealDetail,
  type TradeStage,
} from '@/services/trading.service';
import { ApprovalCard } from '@/components/trading/ApprovalCard';
import { dealTitle } from '@/components/trading/DealCard';
import { AutonomyBadge, EmptyLine, NotLive, Panel, StageBadge, codeLabel, dateTime, errText, money, stageLabel, tradeCard } from '@/components/trading/trading-format';
import { useDealPart } from '@/components/trading/deal/useDealPart';
import { CustomerQuotePanel, ItemsPanel, VendorComparisonPanel } from '@/components/trading/deal/SourcingPanels';
import { NegotiationPanel, RelayPanel } from '@/components/trading/deal/TalkPanels';
import { ClosePanel, ComplaintsPanel, ShipmentPanel } from '@/components/trading/deal/FulfilmentPanels';

const AFTER_PAYMENT: TradeStage[] = ['ADVANCE_PAID', 'PO_SENT', 'QC_PENDING', 'QC_APPROVED', 'DISPATCHED', 'DELIVERED', 'CLOSED'];

function Header({ deal }: { deal: TradeDealDetail }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [target, setTarget] = useState<TradeStage | null>(null);
  const [reason, setReason] = useState('');
  const move = useMutation({
    mutationFn: () => TradingService.setStage(deal.id, target!, reason.trim() || undefined),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webTrading.deal.stageChanged') });
      setTarget(null);
      setReason('');
      void qc.invalidateQueries({ queryKey: ['trading'] });
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });
  const paused = deal.stage === 'ON_HOLD' || deal.stage === 'ESCALATED';
  const targets = MANUAL_STAGE_TARGETS.filter((s) => s !== deal.stage);
  const closed = ['CLOSED', 'LOST', 'IN_STOCK'].includes(deal.stage);

  return (
    <Card padding="md" radius="md" style={tradeCard}>
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Stack gap={2}>
            <Group gap="xs" wrap="wrap">
              <Title order={3}>{t('webTrading.dealNo', { n: deal.dealNo })}</Title>
              <StageBadge t={t} stage={deal.stage} size="md" />
              <AutonomyBadge t={t} autonomy={deal.autonomy} />
            </Group>
            <Text size="sm" c="dimmed">
              {dealTitle(deal) || t('webTrading.noRequirement')}
            </Text>
            <Group gap="xs">
              <Text size="sm">
                {t('webTrading.side.customer')}:{' '}
                {deal.customerLeadId ? (
                  <Anchor component={Link} href={`/dashboard/leads/${deal.customerLeadId}`} size="sm">
                    {deal.customerName || t('webTrading.deal.openCustomer')}
                  </Anchor>
                ) : (
                  '—'
                )}
              </Text>
              <Text size="xs" c="dimmed">
                · {codeLabel(t, 'source', deal.source)}
              </Text>
            </Group>
          </Stack>
          <Group gap="xs">
            <GuideVideoSlot featureKey="trading-deal" size="sm" />
            {!closed ? (
              <Menu position="bottom-end">
                <Menu.Target>
                  <Button variant="default" rightSection={<IconChevronDown size={14} />}>
                    {t('webTrading.deal.changeStage')}
                  </Button>
                </Menu.Target>
                <Menu.Dropdown>
                  {paused && deal.resumeStage ? (
                    <Menu.Item leftSection={<IconPlayerPlay size={14} />} onClick={() => setTarget(deal.resumeStage)}>
                      {t('webTrading.deal.resume', { stage: stageLabel(t, deal.resumeStage) })}
                    </Menu.Item>
                  ) : null}
                  {targets.map((s) => (
                    <Menu.Item key={s} color={s === 'LOST' ? 'red' : undefined} onClick={() => setTarget(s)}>
                      {stageLabel(t, s)}
                    </Menu.Item>
                  ))}
                </Menu.Dropdown>
              </Menu>
            ) : null}
          </Group>
        </Group>
        <SimpleGrid cols={{ base: 2, sm: 5 }} spacing="xs">
          {[
            [t('webTrading.col.value'), money(deal.totalValue, deal.currency, locale)],
            [t('webTrading.deal.customerRate'), money(deal.customerRate, deal.currency, locale)],
            [t('webTrading.deal.vendorRate'), money(deal.vendorRate, deal.currency, locale)],
            [t('webTrading.deal.freight'), money(deal.freightRate, deal.currency, locale)],
            [t('webTrading.col.margin'), `${money(deal.marginRate, deal.currency, locale)}${deal.marginPct != null ? ` (${deal.marginPct.toFixed(1)}%)` : ''}`],
          ].map(([label, value]) => (
            <div key={label}>
              <Text size="xs" c="dimmed">
                {label}
              </Text>
              <Text fw={600} size="sm">
                {value}
              </Text>
            </div>
          ))}
        </SimpleGrid>
        {deal.slaDueAt || deal.quoteValidTill ? (
          <Text size="xs" c="dimmed">
            {deal.slaDueAt ? t('webTrading.deal.slaDue', { at: dateTime(deal.slaDueAt, locale) }) : ''}
            {deal.slaDueAt && deal.quoteValidTill ? ' · ' : ''}
            {deal.quoteValidTill ? t('webTrading.deal.validTill', { at: dateTime(deal.quoteValidTill, locale) }) : ''}
          </Text>
        ) : null}
        {deal.lostReason ? (
          <Text size="sm" c="red">
            {t('webTrading.deal.lostReason')}: {deal.lostReason}
          </Text>
        ) : null}
      </Stack>
      <Modal opened={!!target} onClose={() => setTarget(null)} title={<Text fw={700}>{target ? t('webTrading.deal.moveTo', { stage: stageLabel(t, target) }) : ''}</Text>}>
        <Stack gap="sm">
          {target === 'LOST' && AFTER_PAYMENT.includes(deal.stage) ? (
            <Alert color="red" variant="light">
              {t('webTrading.deal.lostAfterPayment')}
            </Alert>
          ) : null}
          <TextInput label={t('webTrading.deal.reason')} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setTarget(null)}>
              {t('app.cancel')}
            </Button>
            <Button color={target === 'LOST' ? 'red' : undefined} loading={move.isPending} onClick={() => move.mutate()}>
              {t('app.ok')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}

function TimelinePanel({ deal }: { deal: TradeDealDetail }) {
  const { t, locale } = useT();
  const events = deal.events ?? [];
  return (
    <Panel title={t('webTrading.deal.timeline')}>
      {!events.length ? (
        <EmptyLine>{t('webTrading.deal.noEvents')}</EmptyLine>
      ) : (
        // Capped height so a long history does not stretch the row and leave the next card short.
        <ScrollArea.Autosize mah={460} type="auto" offsetScrollbars>
        <Timeline bulletSize={14} lineWidth={2} active={events.length}>
          {events.slice(0, 40).map((e) => (
            <Timeline.Item
              key={e.id}
              title={
                <Text size="sm" fw={500}>
                  {e.kind === 'stage_change' && e.toStage
                    ? `${e.fromStage ? `${stageLabel(t, e.fromStage)} → ` : ''}${stageLabel(t, e.toStage)}`
                    : codeLabel(t, 'event', e.kind)}
                </Text>
              }
            >
              {e.reason ? (
                <Text size="xs" c={e.kind === 'blocked_send' ? 'red' : undefined}>
                  {e.reason}
                </Text>
              ) : null}
              <Text size="xs" c="dimmed">
                {codeLabel(t, 'actor', e.actor)} · {dateTime(e.at, locale)}
              </Text>
            </Timeline.Item>
          ))}
        </Timeline>
        </ScrollArea.Autosize>
      )}
    </Panel>
  );
}

function DealApprovals({ dealId }: { dealId: string }) {
  const { t } = useT();
  const q = useDealPart(dealId, 'approvals', () => TradingService.approvals({ status: 'pending', dealId }));
  const mine = (q.data ?? []).filter((a) => a.dealId === dealId);
  if (q.missing) return null;
  if (!mine.length) return null;
  return (
    <Panel title={t('webTrading.today.approvals')}>
      <Stack gap="xs">
        {mine.map((a) => (
          <ApprovalCard key={a.id} approval={a} showDeal={false} />
        ))}
      </Stack>
    </Panel>
  );
}

/** One trading deal: both sides, labelled; every step the bot did and what waits for a person. */
export default function TradeDealPage() {
  const { t } = useT();
  const params = useParams();
  const id = String(params.id);
  const deal = useQuery({ queryKey: TRADING_KEYS.deal(id), queryFn: () => TradingService.getDeal(id), retry: false, refetchInterval: 60_000 });

  return (
    <Stack gap="md">
      <Anchor component={Link} href="/dashboard/trading/deals" size="sm">
        <Group gap={4}>
          <IconArrowLeft size={14} />
          {t('webTrading.backToDeals')}
        </Group>
      </Anchor>
      {deal.isLoading ? (
        <Stack gap="md">
          <Skeleton h={140} radius="md" />
          <Skeleton h={260} radius="md" />
        </Stack>
      ) : deal.isError || !deal.data ? (
        <Alert color="red" variant="light" title={t('app.loadFailed')}>
          {deal.isError ? errText(deal.error, t) : <NotLive t={t} />}
        </Alert>
      ) : (
        <>
          <Header deal={deal.data} />
          <DealApprovals dealId={id} />
          <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
            <ItemsPanel deal={deal.data} />
            <TimelinePanel deal={deal.data} />
          </SimpleGrid>
          <VendorComparisonPanel deal={deal.data} />
          <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
            <CustomerQuotePanel deal={deal.data} />
            <RelayPanel deal={deal.data} />
          </SimpleGrid>
          <NegotiationPanel deal={deal.data} />
          <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
            <ClosePanel deal={deal.data} />
            <ShipmentPanel deal={deal.data} />
          </SimpleGrid>
          <ComplaintsPanel deal={deal.data} />
        </>
      )}
    </Stack>
  );
}
