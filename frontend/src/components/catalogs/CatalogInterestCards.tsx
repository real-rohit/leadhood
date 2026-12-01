'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Anchor, Badge, Card, Group, Stack, Text, Title } from '@mantine/core';
import { IconBooks } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { CatalogAnalyticsService, fmtDuration } from '@/services/catalog-analytics.service';

/** Lead page: this lead's catalogue visits and the products they liked most. */
export function LeadCatalogViewsCard({ leadId }: { leadId: string }) {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['lead-catalog-views', leadId],
    queryFn: () => CatalogAnalyticsService.lead(leadId),
    retry: false,
  });
  if (q.isLoading || q.isError || !q.data) return null;
  const d = q.data;
  return (
    <Card padding="md" radius="md" withBorder>
      <Group gap="xs" mb="xs">
        <IconBooks size={16} />
        <Title order={5}>{t('webCatalogAnalytics.card.leadTitle')}</Title>
        {d.totals.anotherDevice && (
          <Badge size="xs" variant="light" color="warning">
            {t('webCatalogAnalytics.anotherDevice')}
          </Badge>
        )}
      </Group>
      {d.visits.length === 0 ? (
        <Text size="sm" c="dimmed">{t('webCatalogAnalytics.card.noViews')}</Text>
      ) : (
        <Stack gap="xs">
          {d.likedProducts.length > 0 && (
            <Text size="sm">
              <b>{t('webCatalogAnalytics.card.liked')}:</b> {d.likedProducts.map((p) => p.name).join(', ')}
            </Text>
          )}
          {d.visits.slice(0, 5).map((v) => (
            <Text key={v.id} size="xs" c="dimmed">
              {new Date(v.startedAt).toLocaleString()} · {v.summary}
            </Text>
          ))}
        </Stack>
      )}
    </Card>
  );
}

/** Product page: score, rank, trend and the leads who looked at it. Hidden when the viewer cannot see analytics. */
export function ProductCatalogInterestCard({ productId }: { productId: string }) {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['product-catalog-interest', productId],
    queryFn: () => CatalogAnalyticsService.product(productId, { days: 30 }),
    retry: false,
  });
  if (q.isLoading || q.isError || !q.data) return null;
  const d = q.data;
  return (
    <Card padding="md" radius="md" withBorder>
      <Group gap="xs" mb="xs">
        <IconBooks size={16} />
        <Title order={5}>{t('webCatalogAnalytics.card.productTitle')}</Title>
        <Anchor component={Link} href="/dashboard/catalogs/analytics" size="xs">
          {t('webCatalogAnalytics.card.openNow')}
        </Anchor>
      </Group>
      <Group gap="xl" mb="xs">
        <div>
          <Text size="xs" c="dimmed">{t('webCatalogAnalytics.col.score')}</Text>
          <Text fw={700}>{d.score}</Text>
        </div>
        <div>
          <Text size="xs" c="dimmed">{t('webCatalogAnalytics.card.rank')}</Text>
          <Text fw={700}>{d.rank ? `#${d.rank} / ${d.ofProducts}` : '–'}</Text>
        </div>
        <div>
          <Text size="xs" c="dimmed">{t('webCatalogAnalytics.col.trend')}</Text>
          <Text fw={700}>{d.trendPct === null ? '–' : `${d.trendPct > 0 ? '+' : ''}${d.trendPct}%`}</Text>
        </div>
      </Group>
      {d.leads.length === 0 ? (
        <Text size="sm" c="dimmed">{t('webCatalogAnalytics.noData')}</Text>
      ) : (
        <Stack gap={4}>
          {d.leads.slice(0, 5).map((l) => (
            <Group key={l.id} justify="space-between">
              <Anchor component={Link} href={`/dashboard/leads/${l.id}`} size="sm">{l.name}</Anchor>
              <Text size="xs" c="dimmed">{fmtDuration(l.ms)}</Text>
            </Group>
          ))}
        </Stack>
      )}
    </Card>
  );
}
