'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Anchor, Group, Stack } from '@mantine/core';
import { IconArrowLeft } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { VendorDetailView, type VendorDetailTab } from '@/components/vendors/VendorDetailView';

const TABS: VendorDetailTab[] = ['profile', 'products', 'photos', 'catalogues', 'evidence', 'tasks'];

/** Full vendor page (the list opens the same view in a drawer). ?tab= opens a tab. */
export default function VendorPage() {
  const { t } = useT();
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = String(params.id);
  const tabParam = searchParams.get('tab');
  const initialTab = TABS.includes(tabParam as VendorDetailTab) ? (tabParam as VendorDetailTab) : 'profile';
  return (
    <Stack gap="md">
      <Group>
        <Anchor component={Link} href="/dashboard/vendors" size="sm">
          <Group gap={4}>
            <IconArrowLeft size={14} />
            {t('webMore.vendors.backToVendors')}
          </Group>
        </Anchor>
      </Group>
      <VendorDetailView key={id} vendorId={id} initialTab={initialTab} onOpenVendor={(other) => router.push(`/dashboard/vendors/${other}`)} />
    </Stack>
  );
}
