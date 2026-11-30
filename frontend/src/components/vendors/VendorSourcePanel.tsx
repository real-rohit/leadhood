'use client';

import Link from 'next/link';
import { Anchor, Badge, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { IconBuildingWarehouse, IconMessageCircle, IconPhone } from '@tabler/icons-react';
import type { MessageVendorSource } from '@/services/vendors.service';
import { useT } from '@/i18n/app';

function money(n: number | null, currency: string, unit?: string | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  const sym = currency === 'INR' ? '₹' : `${currency} `;
  return `${sym}${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}${unit ? ` / ${unit}` : ''}`;
}

/**
 * Team-only panel under a sent vendor product (vendor trading): who supplies it, the vendor's rate and
 * our price, and a way to reach the vendor when the customer likes the product. The server adds
 * metadata.vendorSources only for members with the Vendors page; the customer never sees it.
 */
export function VendorSourcePanel({ sources }: { sources: MessageVendorSource[] }) {
  const { t } = useT();
  if (!sources?.length) return null;
  return (
    <Paper withBorder p={8} radius="md" mt={4} maw={360} ml="auto" style={{ borderStyle: 'dashed' }}>
      <Group gap={6} mb={4}>
        <IconBuildingWarehouse size={14} style={{ color: 'var(--color-text-secondary)' }} />
        <Text size="xs" fw={600}>
          {t('webMore.vendors.sourceTitle')}
        </Text>
      </Group>
      <Stack gap={8}>
        {sources.slice(0, 5).map((s) => (
          <Stack key={`${s.productId}-${s.vendorId}`} gap={2}>
            <Group gap={6} wrap="nowrap">
              <Anchor component={Link} href={`/dashboard/vendors/${s.vendorId}`} size="xs" fw={600} lineClamp={1}>
                {s.vendorName}
              </Anchor>
              {s.rateChanged ? (
                <Badge size="xs" color="warning" variant="light">
                  {t('webMore.vendors.sourceRateChanged')}
                </Badge>
              ) : null}
            </Group>
            <Text size="xs" c="dimmed" lineClamp={1}>
              {[s.productName, s.city, s.phone].filter(Boolean).join(' · ')}
            </Text>
            <Text size="xs" c="dimmed">
              {t('webMore.vendors.sourceRate', {
                rate: money(s.vendorRate, s.currency, s.rateUnit),
                price: money(s.sellingPrice, s.currency),
              })}
            </Text>
            <Group gap={6} mt={2}>
              {s.conversationId ? (
                <Button
                  component={Link}
                  href={`/dashboard/inbox?conversationId=${s.conversationId}`}
                  size="compact-xs"
                  variant="light"
                  leftSection={<IconMessageCircle size={12} />}
                >
                  {t('webMore.vendors.sourceOpenChat')}
                </Button>
              ) : null}
              {s.phone ? (
                <Button
                  component="a"
                  href={`tel:${s.phone.replace(/[^\d+]/g, '')}`}
                  size="compact-xs"
                  variant="subtle"
                  leftSection={<IconPhone size={12} />}
                >
                  {t('webMore.vendors.sourceCall')}
                </Button>
              ) : null}
            </Group>
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}
