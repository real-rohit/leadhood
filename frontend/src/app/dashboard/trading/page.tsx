'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Alert, Anchor, Button, Card, Group, SimpleGrid, Skeleton, Stack, Text, Title } from '@mantine/core';
import { IconAlertTriangle, IconArrowsExchange, IconList, IconPlus, IconSettings } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import {
  TRADE_STAGE_GROUPS,
  TRADING_KEYS,
  TradingService,
  isRouteMissing,
  type TradeDeal,
  type TraderToday,
  type TradeTodayDeal,
} from '@/services/trading.service';
import { ApprovalCard } from '@/components/trading/ApprovalCard';
import { DealCard } from '@/components/trading/DealCard';
import { NewDealModal } from '@/components/trading/NewDealModal';
import { AutonomySuggestions, VendorScorecard } from '@/components/trading/TodayInsights';
import { EmptyLine, NotLive, Panel, codeLabel, errText, money, tradeCard } from '@/components/trading/trading-format';
import { GuideVideoSlot } from '@/components/guide-videos/GuideVideoSlot';

const MANAGER_ROLES = ['owner', 'admin'];

/** Until builder B's GET /trading/today lands: the same buckets from the deals list. */
function todayFromDeals(deals: TradeDeal[]): TraderToday {
  const inGroup = (d: TradeDeal, g: keyof typeof TRADE_STAGE_GROUPS) => TRADE_STAGE_GROUPS[g].includes(d.stage);
  return {
    newEnquiries: deals.filter((d) => inGroup(d, 'sourcing')),
    negotiating: deals.filter((d) => inGroup(d, 'quoting')),
    approvals: [],
    qcDispatch: deals.filter((d) => ['QC_PENDING', 'QC_APPROVED', 'DISPATCHED'].includes(d.stage)),
    todayMargin: NaN,
    todayDeals: NaN,
  };
}

/** Trading desk "Today" (spec section 17): what the bot did, what waits for you, today's margin. */
export default function TradingTodayPage() {
  const { t, locale } = useT();
  const role = useAuthStore((s) => s.userProfile?.role ?? '');
  const isSuperAdmin = useAuthStore((s) => !!s.userProfile?.isSuperAdmin);
  const canSettings = isSuperAdmin || MANAGER_ROLES.includes(role);
  const [newOpen, setNewOpen] = useState(false);

  const settings = useQuery({ queryKey: TRADING_KEYS.settings, queryFn: TradingService.settings, retry: false, staleTime: 60_000 });
  const today = useQuery({
    queryKey: TRADING_KEYS.today,
    queryFn: async (): Promise<{ data: TraderToday; fallback: boolean }> => {
      try {
        return { data: await TradingService.today(), fallback: false };
      } catch (err) {
        if (!isRouteMissing(err)) throw err;
        const list = await TradingService.listDeals({ limit: 200 });
        return { data: todayFromDeals(list.items), fallback: true };
      }
    },
    retry: false,
    refetchInterval: 60_000,
  });

  const data = today.data?.data;
  const fallback = today.data?.fallback;
  const n = (v: number | undefined) => (v === undefined || Number.isNaN(v) ? '—' : v);

  const section = (title: string, items: TradeTodayDeal[], lines: (d: TradeTodayDeal) => { label: string; value: string | null | undefined }[], empty: string) => (
    <Panel title={`${title} (${items.length})`}>
      {items.length ? (
        <Stack gap="xs">
          {items.slice(0, 20).map((d) => (
            <DealCard key={d.id} deal={d} lines={lines(d)} />
          ))}
        </Stack>
      ) : (
        <EmptyLine>{empty}</EmptyLine>
      )}
    </Panel>
  );

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap" gap="sm">
        <div>
          <Title order={2} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconArrowsExchange size={28} /> {t('webTrading.today.title')}
          </Title>
          <Text c="dimmed" size="sm">
            {t('webTrading.today.intro')}
          </Text>
        </div>
        <Group gap="xs" wrap="wrap">
          <GuideVideoSlot featureKey="trading-today" size="sm" />
          <Button component={Link} href="/dashboard/trading/deals" variant="default" leftSection={<IconList size={16} />}>
            {t('webTrading.allDeals')}
          </Button>
          {canSettings ? (
            <Button component={Link} href="/dashboard/settings/trading" variant="default" leftSection={<IconSettings size={16} />}>
              {t('webTrading.settingsLink')}
            </Button>
          ) : null}
          <Button leftSection={<IconPlus size={16} />} onClick={() => setNewOpen(true)}>
            {t('webTrading.newDeal.button')}
          </Button>
        </Group>
      </Group>

      {settings.data && !settings.data.enabled ? (
        <Alert color="yellow" variant="light" icon={<IconAlertTriangle size={18} />}>
          <Text size="sm">
            {t('webTrading.offBanner')}{' '}
            {canSettings ? (
              <Anchor component={Link} href="/dashboard/settings/trading" size="sm">
                {t('webTrading.turnOn')}
              </Anchor>
            ) : null}
          </Text>
        </Alert>
      ) : null}

      {canSettings ? <AutonomySuggestions /> : null}

      {today.isLoading ? (
        <SimpleGrid cols={{ base: 1, md: 2 }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} h={160} radius="md" />
          ))}
        </SimpleGrid>
      ) : today.isError ? (
        <Alert color="red" variant="light" title={t('app.loadFailed')}>
          <Group justify="space-between">
            <Text size="sm">{errText(today.error, t)}</Text>
            <Button size="xs" variant="default" onClick={() => void today.refetch()}>
              {t('app.retry')}
            </Button>
          </Group>
        </Alert>
      ) : data ? (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
            {[
              { label: t('webTrading.today.margin'), value: Number.isNaN(data.todayMargin) ? '—' : money(data.todayMargin, 'INR', locale) },
              { label: t('webTrading.today.deals'), value: n(data.todayDeals) },
              { label: t('webTrading.today.waiting'), value: data.approvals.length },
              { label: t('webTrading.today.qc'), value: data.qcDispatch.length },
            ].map((k) => (
              <Card key={k.label} padding="sm" radius="md" style={tradeCard}>
                <Text size="xs" c="dimmed">
                  {k.label}
                </Text>
                <Text fw={700} size="xl">
                  {k.value}
                </Text>
              </Card>
            ))}
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            <Panel title={`${t('webTrading.today.approvals')} (${data.approvals.length})`}>
              {fallback ? (
                <NotLive t={t} />
              ) : data.approvals.length ? (
                <Stack gap="xs">
                  {data.approvals.map((a) => (
                    <ApprovalCard key={a.id} approval={a} />
                  ))}
                </Stack>
              ) : (
                <EmptyLine>{t('webTrading.today.noApprovals')}</EmptyLine>
              )}
            </Panel>
            {section(
              t('webTrading.today.newEnquiries'),
              data.newEnquiries,
              (d) => [
                { label: t('webTrading.today.botDid'), value: d.botAction ?? null },
                { label: t('webTrading.today.pending'), value: d.pending ?? null },
              ],
              t('webTrading.today.noNew'),
            )}
            {section(
              t('webTrading.today.negotiating'),
              data.negotiating,
              (d) => [
                { label: t('webTrading.today.lastOffer'), value: d.lastOffer ? money(d.lastOffer, d.currency ?? 'INR', locale) : null },
                { label: t('webTrading.today.nextStep'), value: d.nextStep ? codeLabel(t, 'nextStep', d.nextStep) : null },
              ],
              t('webTrading.today.noNegotiating'),
            )}
            {section(
              t('webTrading.today.qcDispatch'),
              data.qcDispatch,
              (d) => [{ label: t('webTrading.today.pending'), value: d.pending ?? null }],
              t('webTrading.today.noQc'),
            )}
          </SimpleGrid>
        </>
      ) : null}

      {canSettings && data ? <VendorScorecard /> : null}

      <NewDealModal opened={newOpen} onClose={() => setNewOpen(false)} />
    </Stack>
  );
}
