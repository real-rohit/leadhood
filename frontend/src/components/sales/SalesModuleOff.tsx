'use client';

import Link from 'next/link';
import { Button, Card, Stack, Text, ThemeIcon } from '@mantine/core';
import { IconReceiptOff } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

/** Shown on the Sales page while the org has the sales ledger switched off. */
export function SalesModuleOff({ canChange }: { canChange: boolean }) {
  const { t } = useT();
  return (
    <Card withBorder padding="lg" radius="md" maw={560} style={{ background: 'var(--color-bg-card)' }}>
      <Stack gap="sm" align="flex-start">
        <ThemeIcon variant="light" color="gray" size="lg" radius="md">
          <IconReceiptOff size={18} />
        </ThemeIcon>
        <Text fw={600}>{t('webSalesLedger.off.title')}</Text>
        <Text size="sm" c="dimmed">
          {t('webSalesLedger.off.body')}
        </Text>
        <Text size="sm" c="dimmed">
          {t('webSalesLedger.off.owner')}
        </Text>
        <Button component={Link} href="/dashboard/settings/sales" size="xs" variant={canChange ? 'filled' : 'default'}>
          {t('webSalesLedger.off.open')}
        </Button>
      </Stack>
    </Card>
  );
}
