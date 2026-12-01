'use client';

import { Card, SimpleGrid, Skeleton, Text, UnstyledButton } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { VendorsService, type VendorStats } from '@/services/vendors.service';
import { useT, type AppKey } from '@/i18n/app';

/** Whole-org numbers (filters do not change them). Clicking a card applies the matching view. */
export type VendorStatKey = 'vendors' | 'withProducts' | 'withPhotos' | 'needsReview' | 'suggestedRemove' | 'openOutreach';

const CARDS: Array<{ key: VendorStatKey; label: AppKey; color?: string }> = [
  { key: 'vendors', label: 'webMore.vendors.statVendors' },
  { key: 'withProducts', label: 'webMore.vendors.statWithProducts' },
  { key: 'withPhotos', label: 'webMore.vendors.statWithPhotos' },
  { key: 'needsReview', label: 'webMore.vendors.statNeedsReview', color: 'caution' },
  { key: 'suggestedRemove', label: 'webMore.vendors.statSuggestedRemove', color: 'warning' },
  { key: 'openOutreach', label: 'webMore.vendors.statOpenOutreach', color: 'primary' },
];

export function VendorStatsHeader({ onPick }: { onPick: (key: VendorStatKey) => void }) {
  const { t } = useT();
  const { data, isLoading } = useQuery<VendorStats>({
    queryKey: ['vendors', 'stats'],
    queryFn: () => VendorsService.stats(),
    staleTime: 30_000,
  });
  return (
    <SimpleGrid cols={{ base: 3, lg: 6 }} spacing={{ base: 6, sm: 'sm' }}>
      {CARDS.map((c) => {
        const n = data?.[c.key] ?? 0;
        return (
          <UnstyledButton key={c.key} onClick={() => onPick(c.key)} aria-label={t(c.label)}>
            <Card withBorder padding="sm" h="100%" className="vq-vendor-stat">
              <Text size="xs" c="dimmed" lineClamp={1}>
                {t(c.label)}
              </Text>
              {isLoading ? (
                <Skeleton h={28} mt={4} w={60} />
              ) : (
                <Text fw={700} fz={{ base: 'lg', sm: 'xl' }} c={n && c.color ? c.color : undefined}>
                  {n.toLocaleString('en-IN')}
                </Text>
              )}
              {c.key === 'withPhotos' && data && data.photosPending > 0 && (
                <Text size="xs" c="dimmed">
                  {t('webMore.vendors.statPhotosPending', { n: data.photosPending })}
                </Text>
              )}
            </Card>
          </UnstyledButton>
        );
      })}
    </SimpleGrid>
  );
}
