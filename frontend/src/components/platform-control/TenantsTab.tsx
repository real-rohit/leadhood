'use client';

import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Drawer, Group, SimpleGrid, Stack, Table, Text, TextInput } from '@mantine/core';
import { Badge } from './Tag';
import { useHotkeys, useMediaQuery } from '@mantine/hooks';
import { fieldList } from './fields';
import { IconBuildingStore, IconDoorEnter, IconSearch, IconTemplate } from '@tabler/icons-react';
import { ErrorState, LoadingRows, Shortcut, StateBlock } from './states';
import { useT } from '@/i18n/app';
import { useOpenTenant } from '@/app/admin/components/hooks';
import { PC_KEYS, platformControlApi, type TenantRow } from './api';
import { areaLabel } from './labels';
import { fmtUsd, tenantHealth } from './format';

export { tenantHealth } from './format';

function OrgTemplates({ org, onClose }: { org: TenantRow | null; onClose: () => void }) {
  const { t } = useT();
  const q = useQuery({
    queryKey: PC_KEYS.orgTemplates(org?.id ?? ''),
    queryFn: () => platformControlApi.orgTemplates(org!.id),
    enabled: !!org,
  });
  return (
    <Drawer opened={!!org} onClose={onClose} position="right" size="lg" offset={0} title={t('webPlatform.tenants.templatesOf', { name: org?.name ?? '' })}>
      {q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : q.isLoading ? (
        <LoadingRows rows={3} />
      ) : !q.data?.length ? (
        <StateBlock icon={<IconTemplate size={20} />} title={t('webPlatform.tenants.noTemplates')} text={t('webPlatform.tenants.noTemplatesHelp')} />
      ) : (
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webPlatform.col.template')}</Table.Th>
              <Table.Th>{t('webPlatform.col.version')}</Table.Th>
              <Table.Th>{t('webPlatform.col.mode')}</Table.Th>
              <Table.Th>{t('webPlatform.col.overrides')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {q.data.map((a) => (
              <Table.Tr key={a.assignmentId}>
                <Table.Td>
                  <Text size="sm" fw={500}>
                    {a.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {areaLabel(t, a.area)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  v{a.version}
                  {a.version !== a.currentVersion ? (
                    <Badge ml={6} size="xs" color="warning" variant="light">
                      {t('webPlatform.behind', { v: a.currentVersion })}
                    </Badge>
                  ) : null}
                </Table.Td>
                <Table.Td>
                  <Badge size="sm" variant="light" color={a.mode === 'linked' ? 'primary' : 'neutral'}>
                    {t(a.status === 'detached' ? 'webPlatform.status.detached' : a.mode === 'linked' ? 'webPlatform.mode.linked' : 'webPlatform.mode.copy')}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {a.overrides?.length ? fieldList(t, a.overrides) : '—'}
                  </Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Drawer>
  );
}

export function TenantsTab() {
  const { t } = useT();
  const [search, setSearch] = useState('');
  const [templatesOf, setTemplatesOf] = useState<TenantRow | null>(null);
  const { open, openingId } = useOpenTenant();
  const searchRef = useRef<HTMLInputElement>(null);
  const phone = useMediaQuery('(max-width: 48em)') ?? false;
  // / = search tenants
  useHotkeys([['/', () => searchRef.current?.focus()]]);
  const q = useQuery({ queryKey: PC_KEYS.tenants, queryFn: () => platformControlApi.tenants(), staleTime: 60_000 });
  const rows = useMemo(() => {
    const all = q.data?.organizations ?? [];
    const s = search.trim().toLowerCase();
    return s ? all.filter((o) => o.name.toLowerCase().includes(s) || o.slug.toLowerCase().includes(s)) : all;
  }, [q.data, search]);

  if (q.isError) return <ErrorState onRetry={() => void q.refetch()} />;
  return (
    <Stack gap="sm" data-testid="platform-tenants">
      <Group justify="space-between">
        <TextInput
          ref={searchRef}
          leftSection={<IconSearch size={14} />}
          rightSection={<Shortcut keys={['/']} />}
          placeholder={t('webPlatform.tenants.search')}
          aria-label={t('webPlatform.tenants.search')}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          w={{ base: '100%', sm: 320 }}
        />
        <Text size="xs" c="dimmed" maw={520}>
          {t('webPlatform.tenants.openHelp')}
        </Text>
      </Group>
      {q.isLoading ? (
        <LoadingRows rows={6} />
      ) : !rows.length ? (
        <StateBlock
          testId="tenants-empty"
          icon={<IconBuildingStore size={20} />}
          title={search ? t('webPlatform.tenants.noMatch', { q: search }) : t('webPlatform.tenants.none')}
          action={search ? <Button size="xs" variant="light" onClick={() => setSearch('')}>{t('webPlatform.clearSearch')}</Button> : undefined}
        />
      ) : phone ? (
        <Stack gap="sm" data-testid="tenant-cards">
          {rows.map((o) => {
            const h = tenantHealth(o);
            return (
              <Card key={o.id} withBorder radius="lg" padding="md" data-testid={`tenant-row-${o.id}`}>
                <Text fw={600} style={{ overflowWrap: 'anywhere' }}>
                  {o.name}
                </Text>
                <Group gap={6} mt={6} wrap="wrap">
                  <Badge color={h.color} variant="dot" size="sm">
                    {t(h.key)}
                  </Badge>
                  <Badge variant="light" size="sm">
                    {o.subscription?.plan ?? '—'} · {o.subscription?.status ?? 'active'}
                  </Badge>
                </Group>
                <SimpleGrid cols={2} spacing="xs" mt="sm">
                  <Text size="xs" c="dimmed">{t('webPlatform.col.members')}: <b>{o.membersCount}</b></Text>
                  <Text size="xs" c="dimmed">{t('webPlatform.col.leads7d')}: <b>{o.leads7d}</b></Text>
                  <Text size="xs" c="dimmed">{t('webPlatform.col.messages7d')}: <b>{o.messages7d}</b></Text>
                  <Text size="xs" c="dimmed">{t('webPlatform.col.aiCost')}: <b>{fmtUsd(o.aiCost30d || 0)}</b></Text>
                </SimpleGrid>
                <Stack gap="xs" mt="sm">
                  <Button size="sm" variant="default" leftSection={<IconTemplate size={14} />} onClick={() => setTemplatesOf(o)}>
                    {t('webPlatform.tenants.templates')}
                  </Button>
                  <Button size="sm" leftSection={<IconDoorEnter size={14} />} loading={openingId === o.id} onClick={() => void open(o.id)} data-testid={`open-as-${o.id}`}>
                    {t('webPlatform.tenants.openAs')}
                  </Button>
                </Stack>
              </Card>
            );
          })}
        </Stack>
      ) : (
        <Table.ScrollContainer minWidth={820}>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webPlatform.col.tenant')}</Table.Th>
                <Table.Th>{t('webPlatform.col.plan')}</Table.Th>
                <Table.Th>{t('webPlatform.col.health')}</Table.Th>
                <Table.Th>{t('webPlatform.col.members')}</Table.Th>
                <Table.Th>{t('webPlatform.col.leads7d')}</Table.Th>
                <Table.Th>{t('webPlatform.col.messages7d')}</Table.Th>
                <Table.Th>{t('webPlatform.col.aiCost')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((o) => {
                const h = tenantHealth(o);
                return (
                  <Table.Tr key={o.id} data-testid={`tenant-row-${o.id}`}>
                    <Table.Td>
                      <Text size="sm" fw={500} style={{ overflowWrap: 'anywhere' }}>
                        {o.name}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {o.slug}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge variant="light" size="sm">
                        {o.subscription?.plan ?? '—'} · {o.subscription?.status ?? 'active'}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Badge color={h.color} variant="dot" size="sm">
                        {t(h.key)}
                      </Badge>
                    </Table.Td>
                    <Table.Td>{o.membersCount}</Table.Td>
                    <Table.Td>{o.leads7d}</Table.Td>
                    <Table.Td>{o.messages7d}</Table.Td>
                    <Table.Td>{fmtUsd(o.aiCost30d || 0)}</Table.Td>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap" justify="flex-end">
                        <Button size="compact-xs" variant="subtle" leftSection={<IconTemplate size={14} />} onClick={() => setTemplatesOf(o)}>
                          {t('webPlatform.tenants.templates')}
                        </Button>
                        <Button
                          size="compact-xs"
                          leftSection={<IconDoorEnter size={14} />}
                          loading={openingId === o.id}
                          onClick={() => void open(o.id)}
                          data-testid={`open-as-${o.id}`}
                        >
                          {t('webPlatform.tenants.openAs')}
                        </Button>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <OrgTemplates org={templatesOf} onClose={() => setTemplatesOf(null)} />
    </Stack>
  );
}
