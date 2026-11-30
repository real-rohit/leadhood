'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Group, Loader, Stack, Tabs, Text, Title } from '@mantine/core';
import { IconArrowLeft, IconLink } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { useAuthStore } from '@/store/auth.store';
import { readableApiErrorMessage } from '@/utils/api';
import { SALE_LINK_KEYS, SaleLinkingService } from '@/services/sale-linking.service';
import { SalesModuleOff } from '@/components/sales/SalesModuleOff';
import { UnlinkedSalesList } from '@/components/sales/linking/UnlinkedSalesList';
import { OldRecordsProposals } from '@/components/sales/linking/OldRecordsProposals';
import { LeadMergePanel } from '@/components/sales/linking/LeadMergePanel';

/** Sales → Unlinked (package S2): sales with no lead, their candidates, old-record proposals and lead merges. */
export default function UnlinkedSalesPage() {
  const { t } = useT();
  const role = useAuthStore((s) => s.userProfile?.role);
  const isSuperAdmin = useAuthStore((s) => !!s.userProfile?.isSuperAdmin);
  const canAdmin = isSuperAdmin || role === 'owner' || role === 'admin';
  const canMerge = canAdmin || role === 'manager';
  const [tab, setTab] = useState<string | null>('unlinked');
  useMcpHintsTab(tab);
  const countQ = useQuery({ queryKey: SALE_LINK_KEYS.count, queryFn: () => SaleLinkingService.count(), retry: false });

  const header = (
    <Stack gap={2}>
      <Anchor component={Link} href="/dashboard/sales" size="xs" c="dimmed">
        <Group gap={4}>
          <IconArrowLeft size={12} />
          {t('webSaleLinking.back')}
        </Group>
      </Anchor>
      <Group gap="sm">
        <IconLink size={22} />
        <Title order={3}>{t('webSaleLinking.title')}</Title>
      </Group>
      <Text size="sm" c="dimmed">
        {t('webSaleLinking.subtitle')}
      </Text>
    </Stack>
  );

  if (countQ.isLoading) {
    return (
      <Stack gap="md" p="md">
        {header}
        <Group justify="center" p="lg">
          <Loader size="sm" />
        </Group>
      </Stack>
    );
  }
  if (countQ.isError) {
    return (
      <Stack gap="md" p="md">
        {header}
        <Alert color="red" variant="light" title={t('webSaleLinking.error.load')}>
          {readableApiErrorMessage(countQ.error)}
        </Alert>
      </Stack>
    );
  }
  if (!countQ.data?.moduleOn) {
    return (
      <Stack gap="md" p="md">
        {header}
        <SalesModuleOff canChange={canAdmin} />
      </Stack>
    );
  }
  const c = countQ.data;
  return (
    <Stack gap="md" p="md">
      {header}
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="unlinked" rightSection={c.unlinked ? <Badge size="xs" color="orange" variant="light">{c.unlinked}</Badge> : null}>
            {t('webSaleLinking.tab.unlinked')}
          </Tabs.Tab>
          {canAdmin && (
            <Tabs.Tab value="old" rightSection={c.proposals ? <Badge size="xs" variant="light">{c.proposals}</Badge> : null}>
              {t('webSaleLinking.tab.old')}
            </Tabs.Tab>
          )}
          {canMerge && <Tabs.Tab value="merge">{t('webSaleLinking.tab.merge')}</Tabs.Tab>}
        </Tabs.List>
      </Tabs>
      {tab === 'old' && canAdmin ? (
        <OldRecordsProposals />
      ) : tab === 'merge' && canMerge ? (
        <LeadMergePanel canMerge={canMerge} />
      ) : (
        <UnlinkedSalesList />
      )}
    </Stack>
  );
}
