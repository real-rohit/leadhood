'use client';

/**
 * Team app: People (each agent's work vs targets + phone setup, team reports) and Calls (call totals
 * and one call list with the phone and WhatsApp group recordings). One agent + day range filter for
 * both tabs. Replaces Agent Reports, Agent Health, Calls and Call Report (their URLs redirect here).
 * URL: /dashboard/team?tab=people|calls&agent=<userId>&from=YYYY-MM-DD&to=YYYY-MM-DD&issues=1
 */
import { Suspense, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ActionIcon, Box, Group, SegmentedControl, Select, Stack, Tabs, Text, Title, Tooltip } from '@mantine/core';
import { IconPhone, IconRefresh, IconUsers } from '@tabler/icons-react';
import { useAuthStore } from '@/store/auth.store';
import { usePermissions } from '@/hooks/usePermissions';
import { TeamService } from '@/services/team.service';
import { useT } from '@/i18n/app';
import { TeamFilters, TeamRangeCompact } from '@/components/team/TeamFilters';
import { WindowTools, useWindowToolsSlot } from '@/components/desktop/WindowTools';
import { PeoplePanel } from '@/components/team/PeoplePanel';
import { CallsPanel } from '@/components/team/CallsPanel';
import { CallRecordingsPanel } from '@/components/team/CallRecordingsPanel';
import { dayKey, parseDayKey, quickRange, type TeamFilterState, type TeamTab } from '@/components/team/teamRange';

function TeamApp() {
  const { t } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { isAuthenticated } = useAuthStore();
  const { isAgent } = usePermissions();

  const tab: TeamTab = params.get('tab') === 'calls' ? 'calls' : 'people';
  const issuesOnly = params.get('issues') === '1';
  const [filters, setFilters] = useState<TeamFilterState>(() => {
    const today = quickRange('today');
    const from = parseDayKey(params.get('from')) ?? today.from;
    const to = parseDayKey(params.get('to')) ?? from;
    return { agentId: params.get('agent') || null, from, to: to < from ? from : to };
  });
  const [refreshToken, setRefreshToken] = useState(0);
  // Desktop window: tabs, day range and refresh go in the title bar (one header, not two).
  const toolsSlot = useWindowToolsSlot();

  // Keep the filters in the URL so a link (or a reload) opens the same view.
  const query = useMemo(() => {
    const q = new URLSearchParams(params.toString());
    q.set('tab', tab);
    q.set('from', dayKey(filters.from));
    q.set('to', dayKey(filters.to));
    if (filters.agentId) q.set('agent', filters.agentId);
    else q.delete('agent');
    return q.toString();
  }, [params, tab, filters]);
  useEffect(() => {
    if (query !== params.toString()) router.replace(`${pathname}?${query}`, { scroll: false });
  }, [query, params, pathname, router]);

  const setParam = (key: string, value: string | null) => {
    const q = new URLSearchParams(query);
    if (value == null) q.delete(key);
    else q.set(key, value);
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };

  const { data: team = [] } = useQuery({
    queryKey: ['team-users'],
    queryFn: () => TeamService.listUsers(),
    enabled: isAuthenticated && !isAgent,
  });
  const agentOptions = useMemo(
    () => team.map((u) => ({ value: u.id, label: u.role ? `${u.name} (${u.role})` : u.name })),
    [team],
  );

  const openAgent = (agentId: string) => {
    const q = new URLSearchParams({ view: 'performance', from: dayKey(filters.from), to: dayKey(filters.to) });
    router.push(`/dashboard/team/${agentId}?${q.toString()}`);
  };

  const tabLabel = (v: TeamTab) =>
    v === 'calls' ? t('webTeamApp.calls') : isAgent ? t('webSales.agentReports.myActivity') : t('webTeamApp.people');
  const refreshButton = (size: 'sm' | 'lg') => (
    <Tooltip label={t('app.refresh')}>
      <ActionIcon variant="light" size={size} radius="md" onClick={() => setRefreshToken((n) => n + 1)} aria-label={t('app.refresh')}>
        <IconRefresh size={size === 'sm' ? 14 : 18} />
      </ActionIcon>
    </Tooltip>
  );

  return (
    <Stack
      gap={0}
      style={{ height: 'var(--vq-fill-h, auto)', minHeight: 0, minWidth: 0 }}
      data-testid="team-app"
    >
      {toolsSlot ? (
        <WindowTools slot={toolsSlot}>
          <SegmentedControl
            size="xs"
            value={tab}
            onChange={(v) => setParam('tab', v === 'calls' ? 'calls' : 'people')}
            data={(['people', 'calls'] as TeamTab[]).map((v) => ({ value: v, label: tabLabel(v) }))}
            data-testid="team-tabs"
          />
          <TeamRangeCompact value={filters} onChange={setFilters} />
          {refreshButton('sm')}
        </WindowTools>
      ) : null}
      {toolsSlot && !isAgent ? (
        <Group px="md" pt="sm" style={{ flex: '0 0 auto' }}>
          <Select
            size="xs"
            placeholder={t('webSales.callReport.allAgents')}
            data={agentOptions}
            value={filters.agentId}
            onChange={(v) => setFilters((f) => ({ ...f, agentId: v }))}
            clearable
            searchable
            w={220}
            aria-label={t('webSales.callReport.agent')}
          />
        </Group>
      ) : null}
      {toolsSlot ? null : (
      <Box px="md" pt="md" pb="sm" style={{ flex: '0 0 auto', borderBottom: '1px solid var(--color-border-default)' }}>
        <Group justify="space-between" align="flex-start" wrap="wrap" mb="sm">
          <div>
            <Title order={2}>{t('webTeamApp.title')}</Title>
            <Text size="sm" c="dimmed">
              {isAgent ? t('webTeamApp.introAgent') : t('webTeamApp.intro')}
            </Text>
          </div>
          {refreshButton('lg')}
        </Group>
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
          <Tabs value={tab} onChange={(v) => setParam('tab', v === 'calls' ? 'calls' : 'people')} variant="pills">
            <Tabs.List>
              <Tabs.Tab value="people" leftSection={<IconUsers size={16} />}>
                {tabLabel('people')}
              </Tabs.Tab>
              <Tabs.Tab value="calls" leftSection={<IconPhone size={16} />}>
                {tabLabel('calls')}
              </Tabs.Tab>
            </Tabs.List>
          </Tabs>
          <TeamFilters value={filters} onChange={setFilters} agents={agentOptions} hideAgent={isAgent} />
        </Group>
      </Box>
      )}
      <Box p="md" style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
        {tab === 'people' ? (
          <PeoplePanel
            filters={filters}
            issuesOnly={issuesOnly}
            onIssuesOnlyChange={(v) => setParam('issues', v ? '1' : null)}
            onOpenAgent={(row) => openAgent(row.agentId)}
            refreshToken={refreshToken}
          />
        ) : isAgent ? (
          <CallRecordingsPanel filters={filters} refreshToken={refreshToken} />
        ) : (
          <CallsPanel filters={filters} setFilters={setFilters} refreshToken={refreshToken} />
        )}
      </Box>
    </Stack>
  );
}

export default function TeamPage() {
  return (
    <Suspense fallback={null}>
      <TeamApp />
    </Suspense>
  );
}
