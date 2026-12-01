'use client';

import { OpsPageTitle } from '@/components/operations/opsNav';

import React from 'react';
import Link from 'next/link';
import { Alert, Button, Center, Group, Loader, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconSearch, IconSettings } from '@tabler/icons-react';
import { TaskEngineAdmin, type GroupCard as GroupCardData } from '@/services/task-engine.service';
import { GroupCard } from '@/components/task-engine/GroupCards';
import { useTe } from '@/i18n/task-engine';

/**
 * Group Overview (groups plan G2): the owner's groups as a tree of cards — each
 * with its sub-groups rolled in — and a card for work in no group.
 */
export default function GroupsOverviewPage() {
  const { t } = useTe();
  const [search, setSearch] = React.useState('');
  const { data, isLoading, error } = useQuery({
    queryKey: ['task-engine-groups-overview'],
    queryFn: () => TaskEngineAdmin.groupsOverview(),
    refetchInterval: 60_000,
  });

  if (isLoading)
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  if (error || !data)
    return <Alert color="danger">{(error as any)?.message || t('common.loadFailed')}</Alert>;

  // Top level first, each followed by its sub-groups (path order).
  const byParent = new Map<string | null, GroupCardData[]>();
  for (const g of data.groups) byParent.set(g.parentId, [...(byParent.get(g.parentId) ?? []), g]);
  const ordered: { g: GroupCardData; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const g of byParent.get(parent) ?? []) {
      ordered.push({ g, depth });
      walk(g.id, depth + 1);
    }
  };
  walk(null, 0);
  const q = search.trim().toLowerCase();
  const hit = (g: GroupCardData) => !q || `${g.name ?? ''} ${g.path ?? ''}`.toLowerCase().includes(q);
  // A top group shows when it or one of its sub-groups matches; a matching top group keeps all its subs.
  const sections = ordered
    .filter((x) => x.depth === 0)
    .map(({ g }) => {
      const all = ordered.filter((x) => x.depth > 0 && isUnder(data.groups, x.g, g.id));
      return { g, subs: hit(g) ? all : all.filter((x) => hit(x.g)) };
    })
    .filter(({ g, subs }) => hit(g) || subs.length > 0);
  const showNone = !q && (data.noGroup.open > 0 || data.noGroup.chains > 0);

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start">
        <Stack gap={2}>
          <OpsPageTitle>{t('groupsOv.title')}</OpsPageTitle>
          <Text size="sm" c="dimmed">
            {t('groupsOv.subtitle')}
          </Text>
        </Stack>
        <Button component={Link} href="/dashboard/operations/task-engine" variant="default" leftSection={<IconSettings size={16} />}>
          {t('groupsOv.manage')}
        </Button>
      </Group>
      {!data.groups.length && <Alert color="info">{t('groupsOv.noGroups')}</Alert>}
      {data.groups.length > 0 && (
        <TextInput
          leftSection={<IconSearch size={16} />}
          placeholder={t('groups.search')}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />
      )}
      {q && !sections.length && <Text c="dimmed">{t('common.noSearchMatch')}</Text>}
      {sections.map(({ g, subs }) => {
        return (
          <Stack key={g.id} gap="xs">
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
              <GroupCard href={`/dashboard/operations/groups/${g.id}`} title={g.name ?? ''} color={g.color} n={g} />
            </SimpleGrid>
            {subs.length > 0 && (
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} pl={{ base: 'md', sm: 'xl' }}>
                {subs.map(({ g: s }) => (
                  <GroupCard
                    key={s.id}
                    href={`/dashboard/operations/groups/${s.id}`}
                    title={s.name ?? ''}
                    subtitle={s.path}
                    color={s.color}
                    n={s}
                  />
                ))}
              </SimpleGrid>
            )}
          </Stack>
        );
      })}
      {showNone && (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          <GroupCard href="/dashboard/operations/groups/none" title={t('groupsOv.none')} subtitle={t('groupsOv.noneHint')} n={data.noGroup} />
        </SimpleGrid>
      )}
    </Stack>
  );
}

/** Is `g` somewhere below `rootId`? */
function isUnder(all: GroupCardData[], g: GroupCardData, rootId: string): boolean {
  let parent = g.parentId;
  for (let i = 0; parent && i < 20; i += 1) {
    if (parent === rootId) return true;
    parent = all.find((x) => x.id === parent)?.parentId ?? null;
  }
  return false;
}
