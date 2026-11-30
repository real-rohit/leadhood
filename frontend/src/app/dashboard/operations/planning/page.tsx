'use client';

import React, { Suspense } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Alert, Button, Center, Group, Loader, SegmentedControl, Stack, Text } from '@mantine/core';
import { useTe } from '@/i18n/task-engine';
import { PlanItems } from '@/components/task-engine/planning/PlanItems';
import { PageIntro } from '@/components/operations/PageIntro';
import { PlanCalendar } from '@/components/task-engine/planning/PlanCalendar';
import { PlanBoard } from '@/components/task-engine/planning/PlanBoard';
import { PlanSetup } from '@/components/task-engine/planning/PlanSetup';
import { OpsBlockProgress } from '@/components/operations/OpsBlockProgress';
import { OpsEmbedded } from '@/components/operations/opsNav';
import { useMyAccess } from '@/components/task-engine/settings/useTaskEngineRefs';
import ProductionBoardPage from '../board/page';
import BlockSearchPage from '../blocks/page';

type PlanView = 'board' | 'items' | 'calendar' | 'production' | 'find' | 'progress' | 'limits';
const VIEWS: PlanView[] = ['board', 'items', 'calendar', 'production', 'find', 'progress', 'limits'];
/** Old ?view= links still land on the tab that took their place. */
const OLD: Record<string, PlanView> = { lists: 'items', open: 'items', setup: 'limits' };
/** Views that use the full page width (boards); the rest stay a readable column. */
const WIDE: PlanView[] = ['board', 'production', 'progress'];

/**
 * Plan — the owner's control room: the calendar (everything planned, drag and drop),
 * all items at every step of every chain, the planned list, the production board and
 * daily limits. Each tab says in one line what you do there. ?view= keeps the tab.
 */
export default function PlanningPage() {
  return (
    <Suspense
      fallback={
        <Center h={300}>
          <Loader />
        </Center>
      }
    >
      <Planning />
    </Suspense>
  );
}

function Planning() {
  const { t } = useTe();
  const canSetup = useMyAccess().can('chains');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get('view') ?? '';
  const asked = (OLD[raw] ?? raw) as PlanView;
  const view: PlanView = VIEWS.includes(asked) && (asked !== 'limits' || canSetup) ? asked : 'board';
  // A new tab drops the old tab's own params (the board's ?chain= / ?step=).
  const setView = (v: string) => router.replace(`${pathname}?view=${v}`, { scroll: false });
  // "Find an item" and "Work progress" open from the All items tab, so it stays lit.
  const tab = view === 'find' || view === 'progress' ? 'items' : view;
  const intro: Record<PlanView, string> = {
    board: t('plan.intro.board'),
    items: t('plan.intro.items'),
    find: t('plan.intro.find'),
    progress: t('plan.intro.progress'),
    calendar: t('plan.intro.calendar'),
    production: t('plan.intro.production'),
    limits: t('plan.intro.limits'),
  };
  return (
    <Stack gap="lg" maw={WIDE.includes(view) ? undefined : 900} mx="auto">
      <PageIntro title={t('plan.navTitle')} line={t('plan.intro.page')} />
      <SegmentedControl
        value={tab}
        onChange={setView}
        style={{ overflowX: 'auto' }}
        data={[
          { value: 'board', label: t('plan.board.tab') },
          { value: 'items', label: t('plan.itemsTab') },
          { value: 'calendar', label: t('plan.board.listTab') },
          { value: 'production', label: t('followUp.board') },
          ...(canSetup ? [{ value: 'limits', label: t('plan.limitsTab') }] : []),
        ]}
      />
      <Alert variant="light" color="info" p="sm">
        <Text size="sm">{intro[view]}</Text>
      </Alert>
      {tab === 'items' && (
        <Group gap="xs">
          <Button size="xs" variant={view === 'items' ? 'filled' : 'light'} onClick={() => setView('items')}>
            {t('plan.itemsTab')}
          </Button>
          <Button size="xs" variant={view === 'find' ? 'filled' : 'light'} onClick={() => setView('find')}>
            {t('board.find', { item: t('board.item') })}
          </Button>
          <Button size="xs" variant={view === 'progress' ? 'filled' : 'light'} onClick={() => setView('progress')}>
            {t('plan.progressTab')}
          </Button>
        </Group>
      )}
      <OpsEmbedded.Provider value>
      {view === 'board' ? (
        <PlanBoard />
      ) : view === 'items' ? (
        <PlanItems />
      ) : view === 'production' ? (
        <ProductionBoardPage />
      ) : view === 'find' ? (
        <BlockSearchPage />
      ) : view === 'progress' ? (
        <OpsBlockProgress />
      ) : view === 'limits' ? (
        <PlanSetup />
      ) : (
        <PlanCalendar />
      )}
      </OpsEmbedded.Provider>
    </Stack>
  );
}
