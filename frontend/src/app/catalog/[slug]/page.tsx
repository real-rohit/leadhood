'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { Text, Stack, Loader, Center, Card } from '@mantine/core';
import api from '@/utils/api';
import { PublicCatalogView } from '@/components/catalogs/PublicCatalogView';
import { DEFAULT_CATALOG_THEME, type PublicCatalog } from '@/components/catalogs/catalog-theme';

export default function PublicCatalogPage() {
  const params = useParams();
  const slug = params.slug as string;

  const { data: catalog, isLoading, error } = useQuery<PublicCatalog>({
    queryKey: ['public-catalog', slug],
    queryFn: () => api.get(`/catalogs/share/${slug}`),
    retry: false,
  });

  if (isLoading) {
    return (
      <Center style={{ width: '100vw', height: '100vh', background: DEFAULT_CATALOG_THEME.backgroundColor }}>
        <Stack align="center" gap="md">
          <Loader color="primary" size="xl" />
          <Text size="sm" c="dimmed">
            Opening catalog...
          </Text>
        </Stack>
      </Center>
    );
  }

  if (error || !catalog) {
    return (
      <Center
        style={{
          width: '100vw',
          height: '100vh',
          background: DEFAULT_CATALOG_THEME.backgroundColor,
          padding: 24,
        }}
      >
        <Card
          p="xl"
          radius="md"
          style={{
            background: 'var(--color-bg-card)',
            border: '1px solid var(--color-border-default)',
            textAlign: 'center',
          }}
        >
          <Text size="lg" fw={700} c="danger">
            Catalog Not Found
          </Text>
          <Text size="sm" c="dimmed" mt="xs">
            This catalog link is invalid, expired, or has been marked private.
          </Text>
        </Card>
      </Center>
    );
  }

  return <PublicCatalogView catalog={catalog} trackVisits />;
}
