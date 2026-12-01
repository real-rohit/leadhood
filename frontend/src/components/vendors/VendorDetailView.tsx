'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ActionIcon, Alert, Badge, Button, Group, Loader, Stack, Tabs, Text, Title, Tooltip } from '@mantine/core';
import { IconExternalLink, IconMessage, IconPhone, IconUser } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { VendorsService } from '@/services/vendors.service';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { CATALOGUE_STATUS_COLOR, PROFILE_STATUS_COLOR, catalogueStatusLabel, errText, formatRate, isVendorManager, profileStatusLabel, timeAgo, vendorName } from './vendor-format';
import { VendorProfileTab } from './VendorProfileTab';
import { VendorProductsTab } from './VendorProductsTab';
import { VendorPhotosTab } from './VendorPhotosTab';
import { VendorCataloguesTab } from './VendorCataloguesTab';
import { VendorEvidenceTab } from './VendorEvidenceTab';
import { VendorTasksTab } from './VendorTasksTab';
import { PhotoSearchModal } from './PhotoSearchModal';

export type VendorDetailTab = 'profile' | 'products' | 'photos' | 'catalogues' | 'evidence' | 'tasks';

interface Props {
  vendorId: string;
  /** In the list drawer: show a link to the full page. */
  inDrawer?: boolean;
  /** Open another vendor (photo search "find similar"): drawer on the list, page otherwise. */
  onOpenVendor?: (vendorId: string) => void;
  initialTab?: VendorDetailTab;
}

/** One vendor: header with quick actions, then Profile / Products / Photos / Catalogues / Evidence / Tasks. */
export function VendorDetailView({ vendorId, inDrawer, onOpenVendor, initialTab = 'profile' }: Props) {
  const { t } = useT();
  const { userRole, isSuperAdmin } = usePermissions();
  const canDecide = isVendorManager(userRole, isSuperAdmin);
  const [tab, setTab] = useState<VendorDetailTab>(initialTab);
  const [similarId, setSimilarId] = useState<string | null>(null);
  useMcpHintsTab(inDrawer ? null : tab);

  const { data: vendor, isLoading, isError, error } = useQuery({
    queryKey: ['vendor', vendorId],
    queryFn: () => VendorsService.get(vendorId),
  });

  if (isLoading) {
    return (
      <Group justify="center" py="xl">
        <Loader />
      </Group>
    );
  }
  if (isError || !vendor) {
    return (
      <Alert color="danger" variant="light">
        {t('webMore.vendors.loadOneFailed', { reason: errText(error, t) })}
      </Alert>
    );
  }
  const name = vendorName(vendor, t);
  const rate = vendor.latestRate ? formatRate(vendor.latestRate) : null;

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <Stack gap={4} style={{ minWidth: 0, flex: 1 }}>
          <Group gap={8}>
            <Title order={inDrawer ? 4 : 2}>{name}</Title>
            {vendor.verifiedAt && (
              <Badge color="success" variant="light">
                {t('webMore.vendors.verified')}
              </Badge>
            )}
            <Badge color={PROFILE_STATUS_COLOR[vendor.status]} variant="outline">
              {profileStatusLabel(vendor.status, t)}
            </Badge>
            <Badge color={CATALOGUE_STATUS_COLOR[vendor.catalogueStatus]} variant="dot">
              {catalogueStatusLabel(vendor.catalogueStatus, t)}
            </Badge>
          </Group>
          <Text size="sm" c="dimmed">
            {[vendor.contactName && vendor.contactName !== name ? vendor.contactName : null, vendor.phone, [vendor.city, vendor.state, vendor.country].filter(Boolean).join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {vendor.aiSummary && <Text size="sm">{vendor.aiSummary}</Text>}
          <Text size="xs" c="dimmed">
            {[
              t('webMore.vendors.lastContactWhen', { when: timeAgo(vendor.lastContactAt, t) }),
              rate ? t('webMore.vendors.latestRate', { rate, name: vendor.latestRate?.rawName ?? '' }) : null,
              vendor.latestRate?.quotedAt ? t('webMore.vendors.rateAge', { when: timeAgo(vendor.latestRate.quotedAt, t) }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </Stack>
        <Group gap={6}>
          {vendor.phone && (
            <Tooltip label={t('webMore.vendors.callPhone', { phone: vendor.phone })}>
              <ActionIcon component="a" href={`tel:${vendor.phone}`} variant="light" color="success" size="lg" aria-label={t('app.call')}>
                <IconPhone size={18} />
              </ActionIcon>
            </Tooltip>
          )}
          {vendor.conversationId && (
            <Tooltip label={t('webMore.vendors.openChat')}>
              <ActionIcon component={Link} href={`/dashboard/inbox?conversationId=${vendor.conversationId}`} variant="light" size="lg" aria-label={t('webMore.vendors.openChat')}>
                <IconMessage size={18} />
              </ActionIcon>
            </Tooltip>
          )}
          <Button component={Link} href={`/dashboard/leads/${vendor.leadId}`} variant="light" size="xs" leftSection={<IconUser size={14} />}>
            {t('webMore.vendors.lead')}
          </Button>
          {inDrawer && (
            <Button component={Link} href={`/dashboard/vendors/${vendor.id}`} variant="subtle" size="xs" rightSection={<IconExternalLink size={14} />}>
              {t('webMore.vendors.openFullPage')}
            </Button>
          )}
        </Group>
      </Group>

      <Tabs value={tab} onChange={(v) => v && setTab(v as VendorDetailTab)} keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="profile">{t('webMore.vendors.tabProfile')}</Tabs.Tab>
          <Tabs.Tab value="products">
            {t('webMore.vendors.tabProducts')} ({vendor.offerings.filter((o) => o.status !== 'rejected').length})
          </Tabs.Tab>
          <Tabs.Tab value="photos">
            {t('webMore.vendors.tabPhotos')} ({vendor.photoCount})
          </Tabs.Tab>
          <Tabs.Tab value="catalogues">
            {t('webMore.vendors.tabCatalogues')} ({vendor.catalogues.length})
          </Tabs.Tab>
          <Tabs.Tab value="evidence">{t('webMore.vendors.tabEvidence')}</Tabs.Tab>
          <Tabs.Tab value="tasks">
            {t('webMore.vendors.tabTasks')} ({vendor.tasks.length})
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="profile" pt="md">
          <VendorProfileTab vendor={vendor} canDecide={canDecide} />
        </Tabs.Panel>
        <Tabs.Panel value="products" pt="md">
          <VendorProductsTab vendor={vendor} />
        </Tabs.Panel>
        <Tabs.Panel value="photos" pt="md">
          <VendorPhotosTab vendor={vendor} onSearchSimilar={setSimilarId} />
        </Tabs.Panel>
        <Tabs.Panel value="catalogues" pt="md">
          <VendorCataloguesTab vendor={vendor} />
        </Tabs.Panel>
        <Tabs.Panel value="evidence" pt="md">
          <VendorEvidenceTab vendor={vendor} />
        </Tabs.Panel>
        <Tabs.Panel value="tasks" pt="md">
          <VendorTasksTab vendor={vendor} />
        </Tabs.Panel>
      </Tabs>
      <PhotoSearchModal
        opened={!!similarId}
        mediaId={similarId}
        onClose={() => setSimilarId(null)}
        onOpenVendor={
          onOpenVendor
            ? (id) => {
                setSimilarId(null);
                onOpenVendor(id);
              }
            : undefined
        }
      />
    </Stack>
  );
}
