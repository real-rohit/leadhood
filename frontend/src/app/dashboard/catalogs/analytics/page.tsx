'use client';

import React from 'react';
import { Stack, Text, Title } from '@mantine/core';
import { CatalogAnalytics } from '@/components/catalogs/CatalogAnalytics';
import { useT } from '@/i18n/app';

export default function CatalogAnalyticsPage() {
  const { t } = useT();
  return (
    <Stack gap="md" p="md">
      <div>
        <Title order={2}>{t('webCatalogAnalytics.title')}</Title>
        <Text c="dimmed" size="sm">{t('webCatalogAnalytics.subtitle')}</Text>
      </div>
      <CatalogAnalytics />
    </Stack>
  );
}
