'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Box, Button, Card, Group, Select, SimpleGrid, Stack, Table, TagsInput, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconPlus } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { LocalPagesService } from '@/services/local-pages.service';
import { SitesService } from '@/services/sites.service';
import { GoogleBadge, LocalIssues } from '@/components/website/local/LocalIssues';

/** G9.5: the cities the business serves, and a local page for each that has something to say. */
export default function LocalPagesPage() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['local-pages'], queryFn: () => LocalPagesService.overview() });
  const { data: products = [] } = useQuery({ queryKey: ['site-products-all'], queryFn: () => SitesService.products('') });
  const [cities, setCities] = useState<string[]>([]);
  const [city, setCity] = useState<string | null>(null);
  const [productId, setProductId] = useState<string | null>(null);
  useEffect(() => {
    if (data) setCities(data.cities);
  }, [data]);
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const saveCities = useMutation({
    mutationFn: () => LocalPagesService.setCities(cities),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['local-pages'] }),
    onError,
  });
  const create = useMutation({
    mutationFn: () => LocalPagesService.create(city!, productId),
    onSuccess: (p) => router.push(`/dashboard/website/local/${p.id}`),
    onError,
  });
  const atLimit = data ? data.limit.madeThisMonth >= data.limit.perMonth : false;
  const citiesChanged = data ? cities.join('|') !== data.cities.join('|') : false;

  return (
    <Box maw={1100}>
      <Button component={Link} href="/dashboard/website" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webMore.website.visualBack')}
      </Button>
      <Title order={2}>{t('webLocal.title')}</Title>
      <Text c="dimmed" mb="md" maw={760}>
        {t('webLocal.subtitle')}
      </Text>

      <SimpleGrid cols={{ base: 1, md: 2 }} mb="md">
        <Card withBorder radius="md" p="md">
          <TagsInput
            label={t('webLocal.cities')}
            description={t('webLocal.citiesHelp')}
            value={cities}
            onChange={setCities}
            maxTags={30}
            clearable
          />
          <Group justify="flex-end" mt="xs">
            <Button size="xs" disabled={!citiesChanged} loading={saveCities.isPending} onClick={() => saveCities.mutate()}>
              {t('webLocal.saveCities')}
            </Button>
          </Group>
          {data?.cityNumbers.length ? (
            <Stack gap={2} mt="xs">
              {data.cityNumbers.map((c) => (
                <Text key={c.city} size="xs">
                  <b>{c.city}</b> · {t('webLocal.cityLine', { enquiries: c.enquiries, customers: c.customers })}
                </Text>
              ))}
              <Text size="xs" c="dimmed">
                {t('webLocal.cityHelp')}
              </Text>
            </Stack>
          ) : null}
        </Card>

        <Card withBorder radius="md" p="md">
          <Stack gap="xs">
            <Group justify="space-between">
              <Text fw={600}>{t('webLocal.newPage')}</Text>
              {data ? (
                <Badge variant="light" color={atLimit ? 'orange' : 'blue'}>
                  {t('webLocal.limit', { made: data.limit.madeThisMonth, max: data.limit.perMonth })}
                </Badge>
              ) : null}
            </Group>
            <Select label={t('webLocal.city')} data={data?.cities ?? []} value={city} onChange={setCity} />
            <Select
              label={t('webLocal.product')}
              description={t('webLocal.productHelp')}
              data={products.map((p) => ({ value: p.id, label: p.name }))}
              value={productId}
              onChange={setProductId}
              searchable
              clearable
            />
            <Group justify="flex-end">
              <Button leftSection={<IconPlus size={16} />} disabled={!city || atLimit} loading={create.isPending} onClick={() => create.mutate()}>
                {t('webLocal.create')}
              </Button>
            </Group>
          </Stack>
        </Card>
      </SimpleGrid>

      <Card withBorder radius="md" p="sm">
        {!data?.pages.length ? (
          <Text size="sm" c="dimmed" p="sm">
            {t('webLocal.empty')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing={8} fz="sm">
              <Table.Tbody>
                {data.pages.map((p) => (
                  <Table.Tr key={p.id}>
                    <Table.Td>
                      <Link href={`/dashboard/website/local/${p.id}`} style={{ color: 'inherit', fontWeight: 600 }}>
                        {p.title}
                      </Link>
                      <Text size="xs" c="dimmed">
                        {p.path}
                      </Text>
                      {!p.indexable ? <LocalIssues issues={p.issues} /> : null}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4}>
                        <Badge size="sm" variant="light" color={p.status === 'published' ? 'teal' : 'gray'}>
                          {p.status === 'published' ? t('webLocal.live') : t('webLocal.draft')}
                        </Badge>
                        <GoogleBadge page={p} />
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {t('webLocal.numbers', { views: p.views, clicks: p.whatsappClicks, enquiries: p.enquiries })}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Card>
    </Box>
  );
}
