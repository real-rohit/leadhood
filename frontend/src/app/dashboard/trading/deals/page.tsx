'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Alert, Anchor, Button, Card, Chip, Group, Skeleton, Stack, Table, Text, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconArrowLeft, IconArrowsExchange, IconPlus } from '@tabler/icons-react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useT, type AppKey } from '@/i18n/app';
import { TRADE_STAGE_GROUPS, TRADING_KEYS, TradingService } from '@/services/trading.service';
import { DealCard, dealTitle } from '@/components/trading/DealCard';
import { NewDealModal } from '@/components/trading/NewDealModal';
import { AutonomyBadge, StageBadge, dateTime, errText, money, tradeCard } from '@/components/trading/trading-format';

type Group_ = keyof typeof TRADE_STAGE_GROUPS | 'all';
const GROUPS: Group_[] = ['all', 'sourcing', 'quoting', 'closing', 'fulfilment', 'paused', 'done'];
const PAGE = 50;

/** Every trading deal, filtered by stage group (?stage=sourcing). */
export default function TradingDealsPage() {
  const { t, locale } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const phone = useMediaQuery('(max-width: 48em)');
  const group = (GROUPS.includes(params.get('stage') as Group_) ? params.get('stage') : 'all') as Group_;
  const [limit, setLimit] = useState(PAGE);
  const [newOpen, setNewOpen] = useState(false);
  const stage = group === 'all' ? undefined : TRADE_STAGE_GROUPS[group].join(',');
  const q = { stage, limit };
  const deals = useQuery({ queryKey: TRADING_KEYS.deals(q), queryFn: () => TradingService.listDeals(q), placeholderData: keepPreviousData, retry: false });
  const items = deals.data?.items ?? [];

  const setGroup = (g: string) => {
    setLimit(PAGE);
    router.replace(g === 'all' ? pathname : `${pathname}?stage=${g}`);
  };

  return (
    <Stack gap="md">
      <Anchor component={Link} href="/dashboard/trading" size="sm">
        <Group gap={4}>
          <IconArrowLeft size={14} />
          {t('webTrading.backToToday')}
        </Group>
      </Anchor>
      <Group justify="space-between" wrap="wrap" gap="sm">
        <Title order={2} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <IconArrowsExchange size={26} /> {t('webTrading.deals.title')}
        </Title>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setNewOpen(true)}>
          {t('webTrading.newDeal.button')}
        </Button>
      </Group>

      <Chip.Group value={group} onChange={(v) => setGroup(String(v))}>
        <Group gap={6} wrap="wrap">
          {GROUPS.map((g) => (
            <Chip key={g} value={g} size="sm" variant="light">
              {t(`webTrading.group.${g}` as AppKey)}
            </Chip>
          ))}
        </Group>
      </Chip.Group>

      {deals.isLoading ? (
        <Skeleton h={240} radius="md" />
      ) : deals.isError ? (
        <Alert color="red" variant="light" title={t('app.loadFailed')}>
          <Text size="sm">{errText(deals.error, t)}</Text>
        </Alert>
      ) : !items.length ? (
        <Card padding="xl" radius="md" style={tradeCard}>
          <Stack align="center" gap="xs">
            <IconArrowsExchange size={40} stroke={1.5} color="var(--mantine-color-dimmed)" />
            <Text fw={600}>{t('webTrading.deals.empty')}</Text>
            <Text size="sm" c="dimmed" ta="center">
              {t('webTrading.deals.emptyHint')}
            </Text>
          </Stack>
        </Card>
      ) : phone ? (
        <Stack gap="xs">
          {items.map((d) => (
            <DealCard key={d.id} deal={d} />
          ))}
        </Stack>
      ) : (
        <Card padding={0} radius="md" style={tradeCard}>
          <Table.ScrollContainer minWidth={760}>
            <Table highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webTrading.col.deal')}</Table.Th>
                  <Table.Th>{t('webTrading.col.requirement')}</Table.Th>
                  <Table.Th>{t('webTrading.col.stage')}</Table.Th>
                  <Table.Th>{t('webTrading.col.autonomy')}</Table.Th>
                  <Table.Th ta="right">{t('webTrading.col.value')}</Table.Th>
                  <Table.Th ta="right">{t('webTrading.col.margin')}</Table.Th>
                  <Table.Th>{t('webTrading.col.updated')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {items.map((d) => (
                  <Table.Tr key={d.id} style={{ cursor: 'pointer' }} onClick={() => router.push(`/dashboard/trading/deals/${d.id}`)}>
                    <Table.Td>
                      <Text fw={600} size="sm">
                        {t('webTrading.dealNo', { n: d.dealNo })}
                      </Text>
                      {d.customerName ? (
                        <Text size="xs" c="dimmed">
                          {d.customerName}
                        </Text>
                      ) : null}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" lineClamp={1}>
                        {dealTitle(d) || '—'}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <StageBadge t={t} stage={d.stage} />
                    </Table.Td>
                    <Table.Td>
                      <AutonomyBadge t={t} autonomy={d.autonomy} />
                    </Table.Td>
                    <Table.Td ta="right">{money(d.totalValue, d.currency, locale)}</Table.Td>
                    <Table.Td ta="right">
                      {money(d.marginRate, d.currency, locale)}
                      {d.marginPct != null ? ` (${d.marginPct.toFixed(1)}%)` : ''}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {dateTime(d.updatedAt, locale)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
      {items.length >= limit ? (
        <Group justify="center">
          <Button variant="default" loading={deals.isFetching} onClick={() => setLimit((l) => Math.min(l + PAGE, 200))} disabled={limit >= 200}>
            {t('app.showMore')}
          </Button>
        </Group>
      ) : null}
      <NewDealModal opened={newOpen} onClose={() => setNewOpen(false)} />
    </Stack>
  );
}
