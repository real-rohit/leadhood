'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Button, Group, Loader, SegmentedControl, Stack } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { TeamTab } from '../TeamTab';
import { ago, compact, errText, fx, shortModel, until, usd, type FxEvent, type FxOverview } from './api';
import { useNow } from './FxParts';
import { FxLive } from './FxLive';
import { FxThreads, NewThreadModal } from './FxThreads';
import { FxCalendar } from './FxCalendar';
import { FxWatchdog } from './FxWatchdog';
import { FxMemory } from './FxMemory';
import s from './fx.module.css';

type Tab = 'live' | 'threads' | 'calendar' | 'watchdog' | 'memory' | 'team';
const TABS: Array<{ value: Tab; icon: string }> = [
  { value: 'live', icon: '◉' },
  { value: 'threads', icon: '☰' },
  { value: 'calendar', icon: '▦' },
  { value: 'watchdog', icon: '⛨' },
  { value: 'memory', icon: '◈' },
  { value: 'team', icon: '⚇' },
];
const MAX_FEED = 500;

/** FixBot (headless Claude on the owner's PC), live: what it does, threads, agents, calendar, watchdog, memory. */
export function FixbotConsole({ switcher }: { switcher: React.ReactNode }) {
  const { t } = useT();
  const qc = useQueryClient();
  const now = useNow(1000);
  const [tab, setTab] = useState<Tab>('live');
  const [thread, setThread] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [feed, setFeed] = useState<FxEvent[]>([]);
  const [freshFrom, setFreshFrom] = useState(Number.MAX_SAFE_INTEGER);
  const lastId = useRef(0);

  const o = useQuery({ queryKey: ['fx', 'overview'], queryFn: () => fx.get<FxOverview>('/overview'), refetchInterval: 5000 });

  // The river: poll new steps every 2 s (after the last id we have).
  useEffect(() => {
    let stop = false;
    const pull = async () => {
      try {
        const r = await fx.get<{ events: FxEvent[] }>(`/feed${lastId.current ? `?after=${lastId.current}` : '?limit=250'}`);
        if (stop || !r.events.length) return;
        if (lastId.current) setFreshFrom(lastId.current);
        lastId.current = r.events[r.events.length - 1].id;
        setFeed((cur) => [...cur, ...r.events].slice(-MAX_FEED));
        if (r.events.some((e) => e.kind === 'start' || e.kind === 'result')) qc.invalidateQueries({ queryKey: ['fx', 'overview'] });
      } catch {
        /* the next poll tries again */
      }
    };
    pull();
    const id = setInterval(pull, 2000);
    return () => { stop = true; clearInterval(id); };
  }, [qc]);

  const pause = useMutation({
    mutationFn: (paused: boolean) => fx.put('/pause', { paused }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fx', 'overview'] }),
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  const stop = useMutation({
    mutationFn: (jobId: string) => fx.post(`/jobs/${encodeURIComponent(jobId)}/stop`),
    onSuccess: () => notifications.show({ message: t('webBotCenter.fx.sentToBot') }),
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });

  const openThread = (id: string) => { setThread(id); setTab('threads'); };
  const d = o.data;
  const presence = d?.presence ?? 'offline';
  const dotCls = presence === 'working' ? s.dotLive : presence === 'idle' ? s.dotInfo : presence === 'offline' ? s.dotBad : s.dotWarn;
  const model = d?.running[0]?.model ?? [...feed].reverse().find((e) => e.model)?.model ?? null;
  const limitLeft = until(d?.limitUntil, now);

  return (
    <div className={s.root}>
      <Stack gap="md">
        <div className={s.head}>
          <div>
            <Group gap={10} wrap="wrap">
              <h1 className={s.title}>FixBot</h1>
              <span className={s.pill}>
                <span className={`${s.dot} ${dotCls}`} aria-hidden />
                {t(`webBotCenter.fx.presence.${presence}`)}
                {presence === 'limited' && limitLeft ? ` · ${limitLeft}` : ''}
              </span>
              {d?.paused ? <span className={s.pill}>{t('webBotCenter.fx.paused')}</span> : null}
            </Group>
            <div className={s.sub}>
              {t('webBotCenter.fx.subtitle')} · {t('webBotCenter.fx.heartbeat', { t: ago(d?.heartbeatAt, now) })}{model ? ` · ${shortModel(model)}` : ''}
            </div>
          </div>
          <Group gap={8} wrap="wrap">
            {switcher}
            <Button size="xs" variant="default" loading={pause.isPending} onClick={() => pause.mutate(!d?.paused)} disabled={!d}>
              {d?.paused ? t('webBotCenter.fx.resume') : t('webBotCenter.fx.pause')}
            </Button>
            <Button size="xs" onClick={() => setNewOpen(true)}>{t('webBotCenter.fx.newThread')}</Button>
          </Group>
        </div>

        <div className={s.kpis}>
          <Kpi v={d?.running.length ?? 0} l={t('webBotCenter.fx.kRunning')} />
          <Kpi v={d?.queue.length ?? 0} l={t('webBotCenter.fx.kQueue')} />
          <Kpi v={`${d?.totals24h.fixed ?? 0}/${d?.totals24h.jobs ?? 0}`} l={t('webBotCenter.fx.kFixed')} />
          <Kpi v={compact(d?.totals24h.steps ?? 0)} l={t('webBotCenter.fx.kSteps')} />
          <Kpi v={d?.schedules.next ? (until(d.schedules.next, now) ?? t('webBotCenter.fx.dueNow')) : '—'} l={t('webBotCenter.fx.kNextCheck', { n: d?.schedules.count ?? 0 })} />
          <Kpi v={usd(d?.totals24h.costUsd ?? 0)} l={t('webBotCenter.fx.kCost')} />
        </div>

        <div className={s.desktopTabs}>
          <SegmentedControl value={tab} onChange={(v) => setTab(v as Tab)} data={TABS.map((x) => ({ value: x.value, label: t(`webBotCenter.fx.tab.${x.value}`) }))} />
        </div>

        {o.isLoading ? <Loader size="sm" /> : null}
        {tab === 'live' ? <FxLive running={d?.running ?? []} feed={feed} freshFrom={freshFrom} now={now} onOpenThread={openThread} onStop={(id) => stop.mutate(id)} /> : null}
        {tab === 'threads' ? <FxThreads threads={d?.threads ?? []} selected={thread} onSelect={setThread} /> : null}
        {tab === 'calendar' ? <FxCalendar threads={d?.threads ?? []} onOpenThread={openThread} /> : null}
        {tab === 'watchdog' && d ? <FxWatchdog o={d} now={now} onOpenThread={openThread} /> : null}
        {tab === 'memory' ? <FxMemory /> : null}
        {tab === 'team' ? <TeamTab /> : null}
      </Stack>

      <nav className={s.bottomBar} aria-label="FixBot">
        {TABS.map((x) => (
          <button key={x.value} type="button" className={`${s.bottomTab} ${tab === x.value ? s.bottomTabActive : ''}`} onClick={() => setTab(x.value)}>
            <span aria-hidden style={{ fontSize: 16 }}>{x.icon}</span>
            {t(`webBotCenter.fx.tab.${x.value}`)}
          </button>
        ))}
      </nav>
      <NewThreadModal opened={newOpen} onClose={() => setNewOpen(false)} onCreated={(id) => { setNewOpen(false); openThread(id); }} />
    </div>
  );
}

function Kpi({ v, l }: { v: React.ReactNode; l: string }) {
  return (
    <div className={s.kpi}>
      <div className={s.kpiValue}>{v}</div>
      <div className={s.kpiLabel}>{l}</div>
    </div>
  );
}
