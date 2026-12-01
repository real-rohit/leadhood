'use client';

import Link from 'next/link';
import { Card, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { useT } from '@/i18n/app';
import type { TradeDeal, TradeTodayDeal } from '@/services/trading.service';
import { SidesLine, StageBadge, money, qtyText, tradeCard } from './trading-format';

/** Short title of a deal: material · qty. */
export function dealTitle(deal: Partial<TradeDeal>): string {
  const r = deal.requirement ?? {};
  const parts = [r.material, r.size, r.qty ? qtyText(r.qty, r.unit ?? deal.unit) : null].filter(Boolean);
  return parts.join(' · ');
}

/** One deal as a tappable card (Today screen, phone list). */
export function DealCard({ deal, lines }: { deal: TradeTodayDeal; lines?: { label: string; value: string | null | undefined }[] }) {
  const { t } = useT();
  return (
    <UnstyledButton component={Link} href={`/dashboard/trading/deals/${deal.id}`} style={{ display: 'block' }}>
      <Card padding="sm" radius="md" style={tradeCard}>
        <Stack gap={4}>
          <Group justify="space-between" gap="xs" wrap="nowrap">
            <Text fw={600} size="sm" lineClamp={1}>
              {t('webTrading.dealNo', { n: deal.dealNo })}
            </Text>
            <StageBadge t={t} stage={deal.stage} size="xs" />
          </Group>
          <SidesLine customerName={deal.customerName} vendorName={deal.vendorName} />
          <Text size="sm" c="dimmed" lineClamp={1}>
            {dealTitle(deal) || t('webTrading.noRequirement')}
          </Text>
          {(lines ?? [])
            .filter((l) => l.value)
            .map((l) => (
              <Text key={l.label} size="xs">
                <Text span c="dimmed" size="xs">
                  {l.label}:{' '}
                </Text>
                {l.value}
              </Text>
            ))}
          {deal.totalValue ? (
            <Text size="xs" c="dimmed">
              {t('webTrading.value')}: {money(deal.totalValue, deal.currency ?? 'INR')}
            </Text>
          ) : null}
        </Stack>
      </Card>
    </UnstyledButton>
  );
}
