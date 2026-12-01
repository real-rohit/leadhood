'use client';

/**
 * Leadhood AI employees view of the Bot Command Center (the second tab; FixBot is the first).
 * Bot Command Center (platform owner / CTO only): every bot's work live (AI calls, models, tool
 * calls, spend, thinking), status avatars, memory and personality, threads that
 * branch into sub-sessions with expiring agents, the check calendar and the stuck-task watchdog.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Group, Loader, SegmentedControl, SimpleGrid, Stack } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { getSocket, onSocketReconnect } from '@/utils/socket';
import { MudFace } from './MudFace';
import { LiveTab, RunModal, useMoods, useNow } from './LiveTab';
import { ThreadsTab } from './ThreadsTab';
import { CalendarTab } from './CalendarTab';
import { WatchdogTab } from './WatchdogTab';
import { TeamTab } from './TeamTab';
import { fmtUsd, get, type FeedEvent, type Overview } from './api';
import s from './bcc.module.css';

type Tab = 'live' | 'threads' | 'calendar' | 'watchdog' | 'team';
const TABS: Array<{ value: Tab; icon: string }> = [
  { value: 'live', icon: '◉' },
  { value: 'threads', icon: '❖' },
  { value: 'calendar', icon: '▦' },
  { value: 'watchdog', icon: '⛨' },
  { value: 'team', icon: '☺' },
];
const MAX_FEED = 600;

export function AgentsView() {
  const { t } = useT();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('live');
  const [feed, setFeed] = useState<FeedEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  const buffer = useRef<FeedEvent[]>([]);

  const overview = useQuery({ queryKey: ['bcc', 'overview'], queryFn: () => get<Overview>('/overview'), refetchInterval: 30_000 });

  // The first load seeds the river; live events add to it.
  useEffect(() => {
    if (!overview.data) return;
    setFeed((cur) => {
      const ids = new Set(cur.map((e) => e.id));
      const merged = [...overview.data.feed.filter((e) => !ids.has(e.id)), ...cur];
      merged.sort((a, z) => a.at.localeCompare(z.at));
      return merged.slice(-MAX_FEED);
    });
  }, [overview.data]);

  const refreshSoon = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onEvents = useCallback(
    (events: FeedEvent[]) => {
      if (!events.length) return;
      if (pausedRef.current) {
        buffer.current.push(...events);
        return;
      }
      setFeed((cur) => {
        const ids = new Set(cur.map((e) => e.id));
        return [...cur, ...events.filter((e) => !ids.has(e.id))].slice(-MAX_FEED);
      });
      // Run starts / ends change the faces: refresh the roster, at most every 4 s.
      if (events.some((e) => e.kind === 'run' || e.kind === 'watchdog') && !refreshSoon.current) {
        refreshSoon.current = setTimeout(() => {
          refreshSoon.current = null;
          qc.invalidateQueries({ queryKey: ['bcc', 'overview'] });
        }, 4000);
      }
    },
    [qc],
  );

  useEffect(() => {
    if (!paused && buffer.current.length) {
      const b = buffer.current;
      buffer.current = [];
      onEvents(b);
    }
  }, [paused, onEvents]);

  useEffect(() => {
    const socket = getSocket();
    const watch = () => {
      socket.emit('bot-live:watch');
      setConnected(true);
    };
    const onLive = (msg: { events?: FeedEvent[] }) => onEvents(msg?.events ?? []);
    const onDisconnect = () => setConnected(false);
    socket.on('bot_live', onLive);
    socket.on('connect', watch);
    socket.on('disconnect', onDisconnect);
    const offReconnect = onSocketReconnect(watch);
    if (socket.connected) watch();
    else socket.connect();
    return () => {
      socket.emit('bot-live:unwatch');
      socket.off('bot_live', onLive);
      socket.off('connect', watch);
      socket.off('disconnect', onDisconnect);
      offReconnect();
      if (refreshSoon.current) clearTimeout(refreshSoon.current);
    };
  }, [onEvents]);

  const employees = useMemo(() => overview.data?.employees ?? [], [overview.data]);
  const now = useNow();
  const moods = useMoods(employees, feed, now);
  const busy = employees.filter((e) => e.liveRun).length;
  const minuteCalls = useMemo(() => {
    const since = now - 60_000;
    return feed.filter((e) => e.kind === 'ai_call' && new Date(e.at).getTime() > since).length;
  }, [feed, now]);

  return (
    <div className={s.root}>
      <Stack gap="md">
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Group gap="sm" wrap="nowrap">
            <MudFace mood={busy ? 'working' : 'idle'} hue="teal" size={56} />
            <div>
              <h1 className={s.title}>{t('webBotCenter.title')}</h1>
              <Group gap={6}>
                <span className={`${s.liveDot} ${connected ? '' : s.liveDotOff}`} aria-hidden />
                <span className={s.subtitle}>{connected ? t('webBotCenter.live') : t('webBotCenter.connecting')}</span>
              </Group>
            </div>
          </Group>
          <div className={s.desktopTabs}>
            <SegmentedControl value={tab} onChange={(v) => setTab(v as Tab)} data={TABS.map((x) => ({ value: x.value, label: `${x.icon} ${t(`webBotCenter.tab.${x.value}`)}` }))} />
          </div>
        </Group>
        <SimpleGrid cols={{ base: 2, sm: 4, lg: 6 }} spacing="xs">
          <Stat value={employees.length} label={t('webBotCenter.statBots')} />
          <Stat value={busy} label={t('webBotCenter.statWorking')} />
          <Stat value={minuteCalls} label={t('webBotCenter.statPerMinute')} />
          <Stat value={overview.data?.totals24h.calls ?? 0} label={t('webBotCenter.statCalls')} />
          <Stat value={(overview.data?.totals24h.credits ?? 0).toFixed(1)} label={t('webBotCenter.statCredits')} />
          <Stat value={fmtUsd(overview.data?.totals24h.usd ?? 0)} label={t('webBotCenter.statUsd')} />
        </SimpleGrid>
        {overview.isLoading ? <Loader /> : null}
        {tab === 'live' ? <LiveTab employees={employees} feed={feed} moods={moods} onOpenRun={setRunId} paused={paused} setPaused={setPaused} /> : null}
        {tab === 'threads' ? <ThreadsTab employees={employees} organizations={overview.data?.organizations ?? []} feed={feed} /> : null}
        {tab === 'calendar' ? <CalendarTab employees={employees} onOpenRun={setRunId} /> : null}
        {tab === 'watchdog' ? <WatchdogTab feed={feed} onOpenRun={setRunId} /> : null}
        {tab === 'team' ? <TeamTab /> : null}
      </Stack>
      <nav className={s.bottomBar} aria-label={t('webBotCenter.title')}>
        {TABS.map((x) => (
          <button key={x.value} type="button" className={`${s.bottomTab} ${tab === x.value ? s.bottomTabActive : ''}`} onClick={() => setTab(x.value)}>
            <span aria-hidden style={{ fontSize: 18 }}>{x.icon}</span>
            {t(`webBotCenter.tab.${x.value}`)}
          </button>
        ))}
      </nav>
      <RunModal runId={runId} onClose={() => setRunId(null)} />
    </div>
  );
}

function Stat({ value, label }: { value: React.ReactNode; label: string }) {
  return (
    <div className={s.stat}>
      <div className={s.statValue}>{value}</div>
      <div className={s.statLabel}>{label}</div>
    </div>
  );
}
