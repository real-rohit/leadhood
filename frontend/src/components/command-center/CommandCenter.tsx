'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconBinaryTree2,
  IconPlayerPause,
  IconPlayerPlay,
  IconVolume,
  IconVolumeOff,
} from '@tabler/icons-react';
import {
  analyticsService,
  type CommandCenterPeriod,
  type CommandCenterSnapshot,
} from '@/services/analytics.service';
import { useAuthStore } from '@/store/auth.store';
import { cssVar } from '@/theme/tokens.generated';
import {
  CountUp,
  FlowChart,
  Heatmap,
  Panel,
  Radar,
  Reactor,
  Sparkline,
  toneHex,
  type Tone,
} from './parts';
import { textSnippet, useLiveFeed, type FeedEvent, type FeedKind } from './useLiveFeed';
import './command-center.css';
import { EmTodayPanel } from '@/components/morning-em/EmTodayPanel';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';

// CSS variables (not hex) so the HUD follows the light / dark appearance set in command-center.css.
const hud = cssVar.hud;
const QUERY_KEY = ['commandCenter'] as const;
const PERIOD_KEY = 'cc:period';

const periods = (t: AppT): Array<{
  key: CommandCenterPeriod;
  label: string;
  short: string;
  vs: string;
  flowTitle: string;
  flowHint: string;
  won: string;
}> => [
  { key: 'day', label: t('app.today'), short: t('webSales.command.pdShort'), vs: t('webSales.command.pdVs'), flowTitle: t('webSales.command.pdFlowTitle'), flowHint: t('webSales.command.pdFlowHint'), won: t('webSales.command.pdWon') },
  { key: 'month', label: t('webSales.command.pmLabel'), short: t('webSales.command.pmShort'), vs: t('webSales.command.pmVs'), flowTitle: t('webSales.command.pmFlowTitle'), flowHint: t('webSales.command.pmFlowHint'), won: t('webSales.command.pmWon') },
  { key: 'year', label: t('webSales.command.pyLabel'), short: t('webSales.command.pyShort'), vs: t('webSales.command.pyVs'), flowTitle: t('webSales.command.pyFlowTitle'), flowHint: t('webSales.command.pyFlowHint'), won: t('webSales.command.pyWon') },
];
const PREF_KEY = 'cc:prefs';
/** Socket bursts refresh the snapshot at most this often (the server caches day for 8s). */
const REFRESH_EVERY_MS = 10_000;
/** A snapshot older than this is a cached one being refreshed; re-ask after STALE_RECHECK_MS. */
const STALE_SNAPSHOT_MS = 120_000;
const STALE_RECHECK_MS = 20_000;

const inr = (n: number) => {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  if (n >= 1e3) return `₹${(n / 1e3).toFixed(1)}k`;
  return `₹${Math.round(n)}`;
};

const ago = (iso: string | null | undefined, now: number) => {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};

const talk = (sec: number) => {
  if (!sec) return '0m';
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?';

// Building an Intl formatter is costly; the clock and feed would otherwise make new ones every tick.
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(key: string, make: () => Intl.DateTimeFormat) {
  let f = formatters.get(key);
  if (!f) {
    f = make();
    formatters.set(key, f);
  }
  return f;
}

function feedTime(at: number, tz: string) {
  return formatter(`feed:${tz}`, () =>
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }),
  ).format(new Date(at));
}

function zoned(now: number, tz: string) {
  const parts = formatter(`clock:${tz}`, () =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour12: false,
    }),
  ).formatToParts(new Date(now));
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const hour = Number(get('hour')) % 24;
  const h12 = hour % 12 || 12;
  const dowMap: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  return {
    time: `${String(h12).padStart(2, '0')}:${get('minute')}:${get('second')}`,
    meridiem: hour < 12 ? 'AM' : 'PM',
    date: `${get('weekday')} ${get('day')} ${get('month')}`.toUpperCase(),
    hour,
    dow: dowMap[get('weekday')] ?? 0,
  };
}

/** The ticking clock re-renders on its own, so the whole board doesn't redraw every second. */
function Clock({ tz }: { tz: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const clock = zoned(now, tz);
  return (
    <div style={{ textAlign: 'right' }}>
      <div className="cc-clock" aria-live="off">
        {clock.time}
        <span className="cc-meridiem">{clock.meridiem}</span>
      </div>
      <div className="cc-subtitle">{clock.date}</div>
    </div>
  );
}

function Delta({ now, prev }: { now: number; prev: number }) {
  const { t } = useT();
  if (!prev && !now) return <span className="cc-delta">—</span>;
  if (!prev) return <span className="cc-delta" data-dir="up">▲ {t('webSales.command.deltaNew')}</span>;
  const pct = Math.round(((now - prev) / prev) * 100);
  if (pct === 0) return <span className="cc-delta">= {t('webSales.command.deltaSame')}</span>;
  return (
    <span className="cc-delta" data-dir={pct > 0 ? 'up' : 'down'}>
      {pct > 0 ? '▲' : '▼'} {Math.abs(pct)}%
    </span>
  );
}

function Tile({
  label,
  value,
  foot,
  spark,
  tone = 'cyan',
  format,
  onClick,
}: {
  label: string;
  value: number;
  foot: React.ReactNode;
  spark?: number[];
  tone?: Tone;
  format?: (n: number) => string;
  onClick?: () => void;
}) {
  const [flash, setFlash] = useState(false);
  const prev = useRef(value);
  useEffect(() => {
    if (prev.current !== value) {
      prev.current = value;
      setFlash(true);
      const t = setTimeout(() => setFlash(false), 1200);
      return () => clearTimeout(t);
    }
  }, [value]);
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      className={`cc-tile ${onClick ? 'cc-click' : ''}`}
      data-flash={flash}
      onClick={onClick}
      style={{ borderTop: `2px solid ${hud[tone === 'dim' ? 'textDim' : tone]}` }}
    >
      <div className="cc-tile-label">{label}</div>
      <div className="cc-tile-value">
        <CountUp value={value} format={format} />
      </div>
      {spark ? <Sparkline values={spark} tone={tone} /> : <div className="cc-spark" aria-hidden />}
      <div className="cc-tile-foot">{foot}</div>
    </Tag>
  );
}

function Gauge({
  label,
  value,
  of,
  tone,
  rows,
  onClick,
}: {
  label: string;
  value: number;
  of: number;
  tone: Tone;
  rows: Array<[string, number, Tone?]>;
  onClick?: () => void;
}) {
  const pct = of > 0 ? Math.min(100, Math.round((value / of) * 100)) : 0;
  return (
    <div
      className={`cc-gauge ${onClick ? 'cc-click' : ''}`}
      onClick={onClick}
      onKeyDown={(e) => e.key === 'Enter' && onClick?.()}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
    >
      <div className="cc-gauge-top">
        <span className="cc-tile-label">{label}</span>
        <span className="cc-gauge-value" style={{ color: hud[tone === 'dim' ? 'textDim' : tone] }}>
          {pct}%
        </span>
      </div>
      <div className="cc-bar">
        <i style={{ width: `${pct}%`, background: hud[tone === 'dim' ? 'textDim' : tone] }} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 10px', marginTop: 8 }}>
        {rows.map(([k, v, t]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 11 }}>
            <span style={{ color: hud.textDim }}>{k}</span>
            <b className="cc-mono" style={{ color: t && v > 0 ? hud[t === 'dim' ? 'textDim' : t] : hud.text }}>
              {v}
            </b>
          </div>
        ))}
      </div>
    </div>
  );
}

const FEED_FILTERS: Array<{ key: 'all' | FeedKind; label: AppKey }> = [
  { key: 'all', label: 'app.all' },
  { key: 'message', label: 'webSales.command.fChats' },
  { key: 'lead', label: 'webSales.command.fLeads' },
  { key: 'alert', label: 'webSales.command.fAlerts' },
  { key: 'call', label: 'webSales.command.fCalls' },
  { key: 'task', label: 'webSales.command.fTasks' },
];

function historyToFeed(e: CommandCenterSnapshot['recentEvents'][number], t: AppT): FeedEvent {
  const at = e.at ? new Date(e.at).getTime() : 0;
  const who = e.who || t('webSales.command.customer');
  if (e.kind === 'lead') {
    return {
      id: e.id,
      at,
      kind: 'lead',
      tag: t('webSales.command.tagNewLead'),
      tone: 'live',
      text: who,
      detail: [e.detail, sourceLabel(t, e.sub)].filter(Boolean).join(' · ') || t('webSales.command.enteredPipeline'),
      href: e.leadId ? `/dashboard/leads/${e.leadId}` : undefined,
    };
  }
  const href = e.conversationId ? `/dashboard/inbox?conversationId=${e.conversationId}` : undefined;
  if (e.kind === 'alert') {
    return { id: e.id, at, kind: 'alert', tag: t('webSales.command.tagEscalate'), tone: 'alert', text: t('webSales.command.needsHuman', { name: who }), detail: e.detail || e.sub, href };
  }
  const detail = textSnippet(e.detail) || '[attachment]';
  if (e.sub === 'customer') return { id: e.id, at, kind: 'message', tag: t('webSales.command.tagInbound'), tone: 'cyan', text: who, detail, href };
  if (e.sub === 'ai') return { id: e.id, at, kind: 'message', tag: t('webSales.command.tagAiReply'), tone: 'violet', text: `→ ${who}`, detail, href };
  return { id: e.id, at, kind: 'message', tag: t('webSales.command.tagAgent'), tone: 'gold', text: `${e.actor || t('webSales.command.team')} → ${who}`, detail, href };
}

const SOURCE_LABEL: Record<string, string> = {
  indiamart: 'IndiaMART',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
  instagram_comment: 'Instagram comment',
  facebook_comment: 'Facebook comment',
};
const SOURCE_LABEL_KEY: Record<string, AppKey> = {
  meta_form: 'webSales.command.srcMetaForm',
  meta_ctwa: 'webSales.command.srcMetaCtwa',
  import: 'webSales.command.srcImport',
  manual: 'webSales.command.srcManual',
  sandbox: 'webSales.command.srcSandbox',
  website: 'webSales.command.srcWebsite',
  own_website: 'webSales.command.srcOwnWebsite',
  web_capture: 'webSales.command.srcWebCapture',
  linkedin: 'webSales.command.srcLinkedin',
};
const sourceLabel = (t: AppT, source: string | null | undefined): string | undefined =>
  !source ? undefined : SOURCE_LABEL_KEY[source] ? t(SOURCE_LABEL_KEY[source]) : SOURCE_LABEL[source];

const SOURCE_TONE: Record<string, Tone> = {
  meta_form: 'violet',
  meta_ctwa: 'violet',
  indiamart: 'gold',
  whatsapp: 'live',
  instagram: 'alert',
  instagram_comment: 'alert',
  facebook_comment: 'cyan',
  messenger: 'cyan',
  website: 'cyan',
  own_website: 'cyan',
  web_capture: 'cyan',
  linkedin: 'cyan',
};

const ACTIVITY_TONE: Record<string, Tone> = {
  stage_change: 'gold',
  assignment: 'cyan',
  note_added: 'dim',
  call: 'warn',
  product_interest_updated: 'violet',
  email: 'cyan',
  meeting: 'live',
};

export default function CommandCenter() {
  const { t } = useT();
  const { spent: creditSpent } = useCreditText();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { userProfile } = useAuthStore();
  const rootRef = useRef<HTMLDivElement>(null);
  const role = userProfile?.role || 'agent';
  const isAgent = role === 'agent';
  const seesAllChats = role === 'owner' || role === 'admin';

  const [now, setNow] = useState(() => Date.now());
  const [feedFilter, setFeedFilter] = useState<'all' | FeedKind>('all');
  const [paused, setPaused] = useState(false);
  const [frozen, setFrozen] = useState<FeedEvent[] | null>(null);
  const [isFull, setIsFull] = useState(false);
  const [sound, setSound] = useState(false);
  const [period, setPeriod] = useState<CommandCenterPeriod>('day');
  // The saved period is read after mount; loading before that also computed a 'day'
  // snapshot nobody looks at, doubling the cold load on the database.
  const [periodReady, setPeriodReady] = useState(false);

  useEffect(() => {
    try {
      const prefs = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
      if (prefs.sound) setSound(true);
      const savedPeriod = localStorage.getItem(PERIOD_KEY);
      if (savedPeriod === 'month' || savedPeriod === 'year') setPeriod(savedPeriod);
    } catch {
      // Preferences are optional.
    }
    setPeriodReady(true);
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const onFs = () => setIsFull(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      clearInterval(timer);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, []);

  const choosePeriod = (next: CommandCenterPeriod) => {
    setPeriod(next);
    try {
      localStorage.setItem(PERIOD_KEY, next);
    } catch {
      // ignore
    }
  };
  const PERIODS = periods(t);
  const pm = PERIODS.find((x) => x.key === period) || PERIODS[0];

  const toggleSound = () => {
    setSound((s) => {
      try {
        localStorage.setItem(PREF_KEY, JSON.stringify({ sound: !s }));
      } catch {
        // ignore
      }
      return !s;
    });
  };

  const { data, isError } = useQuery<CommandCenterSnapshot>({
    queryKey: [...QUERY_KEY, period],
    queryFn: () => analyticsService.getCommandCenter(period),
    // Keep the previous period on screen while the next one loads.
    placeholderData: (prev) => prev,
    enabled: !!userProfile?.organizationId && periodReady,
    // No timer: socket events refresh the snapshot (debounced below), and a
    // reconnect refetches every active query (providers/index.tsx).
    refetchOnWindowFocus: true,
    staleTime: 3_000,
    retry: 1,
  });

  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDataChanged = useCallback(() => {
    if (refetchTimer.current) return;
    refetchTimer.current = setTimeout(() => {
      refetchTimer.current = null;
      // Don't cancel a snapshot that is still loading; a restart would only start the wait over.
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY }, { cancelRefetch: false });
    }, REFRESH_EVERY_MS);
  }, [queryClient]);
  useEffect(() => () => {
    if (refetchTimer.current) clearTimeout(refetchTimer.current);
  }, []);
  // An old snapshot is shown at once while the server refreshes it in the background;
  // ask again shortly so the new numbers replace it even when no socket event arrives.
  const generatedAt = data?.generatedAt;
  useEffect(() => {
    if (!generatedAt || Date.now() - Date.parse(generatedAt) < STALE_SNAPSHOT_MS) return;
    const timer = setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: [...QUERY_KEY, period] }, { cancelRefetch: false });
    }, STALE_RECHECK_MS);
    return () => clearTimeout(timer);
  }, [generatedAt, period, queryClient]);

  const userNames = useMemo(() => new Map((data?.agents || []).map((a) => [a.userId, a.name])), [data?.agents]);
  const visibleUserIds = useMemo(() => new Set((data?.agents || []).map((a) => a.userId)), [data?.agents]);
  const conversationNames = useMemo(() => new Map<string, string>(), []);

  const live = useLiveFeed({
    enabled: !!userProfile?.organizationId,
    myUserId: userProfile?.id,
    seesAllChats,
    visibleUserIds,
    userNames,
    conversationNames,
    sound,
    onDataChanged,
    t,
  });

  // Server history (last 24h) under the live socket events, de-duplicated by id.
  const allEvents = useMemo(() => {
    const history: FeedEvent[] = (data?.recentEvents || []).map((e) => historyToFeed(e, t));
    const seen = new Set<string>();
    return [...live.events, ...history]
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .sort((a, b) => b.at - a.at)
      .slice(0, 150);
  }, [live.events, data?.recentEvents, t]);

  const tz = data?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const clock = zoned(now, tz);

  // Events in the last minute and a 30-bucket (30s each) rate history.
  const rate = useMemo(() => {
    const buckets = Array.from({ length: 30 }, () => 0);
    let lastMin = 0;
    for (const e of allEvents) {
      const age = now - e.at;
      if (age < 60_000) lastMin++;
      const b = Math.floor(age / 30_000);
      if (b >= 0 && b < 30) buckets[29 - b]++;
    }
    return { lastMin, buckets };
  }, [allEvents, now]);

  const aiOpsMin = live.aiOps.filter((x) => now - x < 60_000).length;

  const onlineIds = useMemo(() => new Set((live.online || []).map((u) => u.id)), [live.online]);

  const toggleFull = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await rootRef.current?.requestFullscreen();
    } catch {
      // Fullscreen may be blocked (iframes, iOS); the view still works inline.
    }
  };

  const togglePause = () => {
    if (paused) {
      setPaused(false);
      setFrozen(null);
    } else {
      setPaused(true);
      setFrozen(allEvents);
    }
  };

  if (!data) {
    return (
      <div className="cc-root" ref={rootRef}>
        <div className="cc-boot">
          <div style={{ textAlign: 'center' }}>
            <div className="cc-brand-mark" style={{ margin: '0 auto 18px', width: 64, height: 64 }}>
              <span />
              <span />
              <span />
            </div>
            <div className="cc-cursor">{isError ? t('webSales.command.linkFailed') : t('webSales.command.initialising')}</div>
          </div>
        </div>
      </div>
    );
  }

  const p = data.pulse;
  const y = p.yesterday;
  const flowSoFar = data.flow.buckets.filter((b) => b.index <= data.flow.current);
  const cumulative = (key: 'inbound' | 'human' | 'ai') => {
    let acc = 0;
    return flowSoFar.map((h) => (acc += h[key]));
  };

  const ib = data.inbox;
  const replies = p.aiOut + p.humanOut;
  const aiCoverage = ib.open ? ib.aiActive / ib.open : 0;
  const aiShare = replies ? p.aiOut / replies : 0;
  const answered = ib.open ? 1 - Math.min(1, ib.awaiting / ib.open) : 1;
  const critical = ib.escalated > 0 || ib.oldestWaitMinutes > 60 || data.tasks.overdue > 10;
  const degradedLines = data.lines.filter((l) => l.status !== 'CONNECTED').length;
  const statusText = !live.connected
    ? t('webSales.command.stLinkDown')
    : critical
      ? t('webSales.command.stAttention', { escalated: ib.escalated, waiting: ib.awaiting })
      : degradedLines
        ? t('webSales.command.stDegraded', { n: degradedLines })
        : t('webSales.command.stNominal');
  const statusTone: Tone = !live.connected || critical ? 'alert' : degradedLines ? 'warn' : 'live';

  const pipelineOpen = data.pipeline.filter((s) => s.kind === 'open' || s.kind === 'future');
  const pipelineValue = pipelineOpen.reduce((a, s) => a + s.value, 0);
  // Square-root scale: one huge stage (e.g. 60k "New") would flatten every other bar.
  const maxStage = Math.sqrt(Math.max(1, ...data.pipeline.map((s) => s.count)));
  const maxSource = Math.max(1, ...data.sources.map((x) => x.period));
  const maxDemand = Math.max(1, ...data.demand.map((x) => x.leads));
  const bc = data.broadcasts;
  const aiEng = data.ai;
  const busiest = data.flow.buckets.reduce((best, h) => (h.inbound > best.inbound ? h : best), data.flow.buckets[0]);
  const bucketName = (i: number) =>
    data.flow.unit === 'hour'
      ? `${i % 12 || 12} ${i < 12 ? 'AM' : 'PM'}`
      : data.flow.unit === 'day'
        ? t('webSales.command.dayN', { n: i })
        : (['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][i - 1]
            ? t(`webSales.command.month${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][i - 1]}` as AppKey)
            : String(i));

  const crew = [...data.agents].sort((a, b) => {
    const ao = onlineIds.has(a.userId) ? 1 : 0;
    const bo = onlineIds.has(b.userId) ? 1 : 0;
    if (ao !== bo) return bo - ao;
    return (new Date(b.lastActiveAt || 0).getTime() || 0) - (new Date(a.lastActiveAt || 0).getTime() || 0);
  });
  const crewOnline = live.online ? crew.filter((a) => onlineIds.has(a.userId)).length : null;
  const topAgent = [...data.agents].sort((a, b) => b.messagesToday + b.callsToday - (a.messagesToday + a.callsToday))[0];

  const feed = (paused && frozen ? frozen : allEvents).filter((e) => feedFilter === 'all' || e.kind === feedFilter);
  const blips = allEvents
    .filter((e) => now - e.at < 5 * 60_000)
    .slice(0, 40)
    .map((e) => ({ id: e.id, ageMs: now - e.at, tone: e.tone }));

  const go = (href: string) => router.push(href);

  const ticker = [
    <>{t('webSales.command.tkOpenPipeline')} <b>{inr(pipelineValue)}</b></>,
    <>{t('webSales.command.tkLeadsInPlay')} <b>{pipelineOpen.reduce((a, s) => a + s.count, 0)}</b></>,
    <>{t('webSales.command.tkAiCoverage')} <b>{Math.round(aiCoverage * 100)}%</b> {t('webSales.command.tkOfOpenChats')}</>,
    <>{t('webSales.command.tkBusiest')} {pm.short.toUpperCase()} <b>{busiest && busiest.inbound ? `${bucketName(busiest.index)} (${t('webSales.command.nMsgs', { n: busiest.inbound })})` : '—'}</b></>,
    <>{t('webSales.command.tkLongestWait')} <b>{ib.awaiting ? t('webSales.command.nMin', { n: ib.oldestWaitMinutes }) : t('webSales.command.tkNone')}</b></>,
    <>{t('webSales.command.tkFollowupsSent')} <b>{data.followups.sentToday}</b> · {t('webSales.command.tkReplied')} <b>{data.followups.respondedToday}</b></>,
    <>{t('webSales.command.tkTalkTime')} <b>{talk(p.callSeconds)}</b></>,
    topAgent && !isAgent ? <>{t('webSales.command.tkTopOperator')} <b>{topAgent.name}</b> · {t('webSales.command.nMsgs', { n: topAgent.messagesToday })} · {t('webSales.command.nCalls', { n: topAgent.callsToday })}</> : null,
    <>{t('webSales.command.tkNeuralOps')} <b>{aiOpsMin}</b>/{t('webSales.command.perMin')}</>,
  ].filter(Boolean);

  return (
    <div className="cc-root" ref={rootRef}>
      {/* ── Top bar ── */}
      <header className="cc-topbar">
        <div className="cc-brand">
          <div className="cc-brand-mark" aria-hidden>
            <span />
            <span />
            <span />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="cc-title">{t('webSales.command.title')}</div>
            <div className="cc-subtitle">
              {userProfile?.organizationName || 'Leadhood'} · {role} · {tz}
            </div>
          </div>
        </div>
        <div className="cc-topbar-right">
          <Clock tz={tz} />
          <div className="cc-period" role="tablist" aria-label={t('webSales.command.reportingPeriod')}>
            {PERIODS.map((x) => (
              <button
                key={x.key}
                type="button"
                role="tab"
                aria-selected={period === x.key}
                className="cc-period-btn"
                data-active={period === x.key}
                onClick={() => choosePeriod(x.key)}
              >
                {x.label}
              </button>
            ))}
          </div>
          <span className="cc-chip" title={t('webSales.command.linkTitle')}>
            <span className="cc-dot" data-tone={live.connected ? 'live' : 'alert'} />
            {t('webSales.command.link')} <strong>{live.connected ? t('webSales.command.online') : t('webSales.command.offline')}</strong>
          </span>
          {!isAgent && (
            <span className="cc-chip" title={t('webSales.command.crewTitle')}>
              <span className="cc-dot" data-tone={crewOnline ? 'live' : undefined} />
              {t('webSales.command.crew')} <strong>{crewOnline ?? '…'}/{data.agents.length}</strong>
            </span>
          )}
          <button type="button" className="cc-btn" onClick={toggleSound} data-active={sound} aria-pressed={sound} title={t('webSales.command.soundTitle')}>
            {sound ? <IconVolume size={14} /> : <IconVolumeOff size={14} />} {t('webSales.command.sound')}
          </button>
          {seesAllChats && (
            <button type="button" className="cc-btn" onClick={() => go('/dashboard/system-flow')} title={t('webSales.system.openTitle')}>
              <IconBinaryTree2 size={14} /> {t('webSales.system.open')}
            </button>
          )}
          <button type="button" className="cc-btn" onClick={toggleFull} title={t('webSales.command.wallTitle')}>
            {isFull ? <IconArrowsMinimize size={14} /> : <IconArrowsMaximize size={14} />} {t('webSales.command.wall')}
          </button>
        </div>
      </header>

      <div className="cc-grid">
        {/* ── Pulse ── */}
        <div className="cc-span-12">
          <div className="cc-tiles">
            <Tile label={t('webSales.command.tInbound')} value={p.inbound} spark={cumulative('inbound')} foot={<><span>{pm.vs}</span><Delta now={p.inbound} prev={y.inbound} /></>} onClick={() => go('/dashboard/inbox')} />
            <Tile label={t('webSales.command.tTeamReplies')} value={p.humanOut} tone="gold" spark={cumulative('human')} foot={<><span>{pm.vs}</span><Delta now={p.humanOut} prev={y.humanOut} /></>} />
            <Tile label={t('webSales.command.tAiReplies')} value={p.aiOut} tone="violet" spark={cumulative('ai')} foot={<><span>{pm.vs}</span><Delta now={p.aiOut} prev={y.aiOut} /></>} onClick={isAgent ? undefined : () => go('/dashboard/ai-metrics')} />
            <Tile label={t('webSales.command.tActiveChats')} value={p.activeChats} foot={<><span>{pm.vs}</span><Delta now={p.activeChats} prev={y.activeChats} /></>} onClick={() => go('/dashboard/inbox')} />
            <Tile label={t('webSales.command.tNewLeads')} value={p.newLeads} tone="live" foot={<><span>{pm.vs}</span><Delta now={p.newLeads} prev={y.newLeads} /></>} onClick={() => go('/dashboard/leads')} />
            <Tile label={t('webSales.command.fCalls')} value={p.calls} tone="warn" foot={<><span>{t('webSales.command.talk')} {talk(p.callSeconds)}</span><Delta now={p.calls} prev={y.calls} /></>} onClick={() => go('/dashboard/team?tab=calls')} />
            <Tile label={pm.won} value={p.wonToday} tone="live" foot={<span>{t('webSales.command.dealsClosed')}</span>} />
            <Tile label={t('webSales.command.tEnquiries')} value={p.enquiriesToday} tone="gold" foot={<span>{t('webSales.command.nNeedReview', { n: data.enquiries.needsReview })}</span>} onClick={() => go('/dashboard/enquiries')} />
          </div>
        </div>

        {/* ── Morning EM: who has done it today, and how far the others are ── */}
        {seesAllChats ? <EmTodayPanel delay={30} /> : null}

        {/* ── Core ── */}
        <Panel title={t('webSales.command.coreStatus')} hint={t('webSales.command.liveRatios')} className="cc-span-3" delay={60}>
          <Reactor
            rings={[
              { label: t('webSales.command.aiCover'), value: aiCoverage, tone: 'cyan' },
              { label: t('webSales.command.aiShare'), value: aiShare, tone: 'violet' },
              { label: t('webSales.command.answered'), value: answered, tone: answered < 0.7 ? 'alert' : 'live' },
            ]}
            center={rate.lastMin}
            centerLabel={t('webSales.command.eventsPerMin')}
            status={statusText}
            statusTone={statusTone}
          />
          {!isAgent && data.lines.length > 0 && (
            <div className="cc-list" style={{ marginTop: 14 }}>
              <div className="cc-panel-hint">{t('webSales.command.waLines')}</div>
              {data.lines.map((l) => {
                const tone = l.status === 'CONNECTED' ? 'live' : l.status === 'CONNECTING' ? 'warn' : 'alert';
                return (
                  <div key={l.id} className="cc-item cc-click" role="button" tabIndex={0} onClick={() => go('/dashboard/settings')} onKeyDown={(e) => e.key === 'Enter' && go('/dashboard/settings')}>
                    <span className="cc-dot" data-tone={tone} />
                    <div className="cc-item-main">
                      <div className="cc-item-title">{l.name}</div>
                      <div className="cc-item-sub cc-mono">
                        {l.phoneNumber || '—'} · AI {l.aiMode}
                      </div>
                    </div>
                    <span className={`cc-feed-tag cc-tone-${tone}`}>{l.status === 'CONNECTED' ? t('webSales.command.online').toUpperCase() : l.status.replace('_', ' ')}</span>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        {/* ── Live feed ── */}
        <Panel
          title={t('webSales.command.liveStream')}
          className="cc-span-6"
          accent="live"
          delay={120}
          right={
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <div className="cc-filters">
                {FEED_FILTERS.map((f) => (
                  <button key={f.key} type="button" className="cc-filter" data-active={feedFilter === f.key} onClick={() => setFeedFilter(f.key)}>
                    {t(f.label)}
                  </button>
                ))}
              </div>
              <button type="button" className="cc-btn" onClick={togglePause} aria-pressed={paused} title={paused ? t('webSales.command.resumeStream') : t('webSales.command.freezeStream')} style={{ padding: '3px 7px' }}>
                {paused ? <IconPlayerPlay size={12} /> : <IconPlayerPause size={12} />}
              </button>
            </div>
          }
        >
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', flex: 1 }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, flex: '0 0 150px', margin: '0 auto' }}>
              <Radar blips={blips} />
              <div style={{ width: '100%' }}>
                <div className="cc-panel-hint" style={{ textAlign: 'center' }}>{t('webSales.command.activity15')}</div>
                <Sparkline values={rate.buckets} tone="live" height={30} />
              </div>
              <div className="cc-legend" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                <span><i style={{ background: hud.cyan }} />{t('webSales.command.customer')}</span>
                <span><i style={{ background: hud.gold }} />{t('webSales.command.team')}</span>
                <span><i style={{ background: hud.violet }} />AI</span>
                <span><i style={{ background: hud.live }} />{t('webSales.command.lead')}</span>
                <span><i style={{ background: hud.alert }} />{t('webSales.command.alert')}</span>
              </div>
            </div>
            <div className="cc-feed" style={{ flex: '1 1 320px' }} aria-live="polite" aria-relevant="additions">
              {feed.length === 0 ? (
                <div className="cc-empty" style={{ minHeight: 280 }}>
                  <span className="cc-cursor">{t('webSales.command.listening')}</span>
                  <span style={{ fontSize: 10 }}>{t('webSales.command.listeningHint')}</span>
                </div>
              ) : (
                feed.map((e) => (
                  <div
                    key={e.id}
                    className="cc-feed-row"
                    data-tone={e.tone}
                    data-fresh={now - e.at < 2500}
                    data-href={e.href}
                    onClick={() => e.href && go(e.href)}
                    role={e.href ? 'link' : undefined}
                  >
                    <span className="cc-feed-time">
                      {feedTime(e.at, tz)}
                    </span>
                    <span className={`cc-feed-tag cc-tone-${e.tone}`}>{e.tag}</span>
                    <span className="cc-feed-text">
                      {e.text}
                      {e.detail && <em> — {e.detail}</em>}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </Panel>

        {/* ── Lead sources ── */}
        <Panel title={t('webSales.command.leadSources')} hint={period === 'day' ? t('webSales.command.leadSourcesHintToday') : t('webSales.command.leadSourcesHint', { period: pm.short })} className="cc-span-3" accent="live" delay={180}>
          {data.sources.length === 0 ? (
            <div className="cc-empty">{t('webSales.command.noLeads7d')}</div>
          ) : (
            <div className="cc-list" style={{ gap: 8 }}>
              {data.sources.map((src) => (
                <div
                  key={src.source}
                  className="cc-click"
                  role="button"
                  tabIndex={0}
                  onClick={() => go('/dashboard/leads')}
                  onKeyDown={(e) => e.key === 'Enter' && go('/dashboard/leads')}
                  style={{ padding: '4px 2px', borderRadius: 4 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                    <span className="cc-item-title" style={{ fontSize: 12 }}>{sourceLabel(t, src.source) || src.source}</span>
                    <span className="cc-num">
                      <span style={{ color: hud.live }}>+{src.today}</span>
                      <span className="cc-num-dim"> · {src.period.toLocaleString('en-IN')}</span>
                    </span>
                  </div>
                  <div className="cc-bar">
                    <i style={{ width: `${(src.period / maxSource) * 100}%`, background: toneHex[SOURCE_TONE[src.source] || 'cyan'] }} />
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="cc-gauges" style={{ marginTop: 14 }}>
            <div className="cc-gauge">
              <div className="cc-tile-label">{t('webSales.command.unassigned')}</div>
              <div className="cc-gauge-value" style={{ color: ib.unassigned ? hud.warn : hud.text }}>
                <CountUp value={ib.unassigned} />
              </div>
            </div>
            <div className="cc-gauge">
              <div className="cc-tile-label">{t('webSales.command.escalated')}</div>
              <div className="cc-gauge-value" style={{ color: ib.escalated ? hud.alert : hud.text }}>
                <CountUp value={ib.escalated} />
              </div>
            </div>
          </div>
        </Panel>

        {/* ── 24h signal ── */}
        <Panel title={pm.flowTitle} hint={pm.flowHint} className="cc-span-8" delay={240}>
          <FlowChart buckets={data.flow.buckets} unit={data.flow.unit} current={data.flow.current} />
        </Panel>

        {/* ── Heatmap ── */}
        <Panel title={t('webSales.command.whenCustomersWrite')} hint={t('webSales.command.last7d')} className="cc-span-4" accent="gold" delay={300}>
          <Heatmap grid={data.heatmap} todayIndex={clock.dow} currentHour={clock.hour} />
        </Panel>

        {/* ── Crew ── */}
        <Panel
          title={isAgent ? t('webSales.command.myConsole') : t('webSales.command.crewOnDeck')}
          className="cc-span-8"
          delay={360}
          hint={live.online === null ? t('webSales.command.syncingPresence') : t('webSales.command.onlineOfTotal', { online: crewOnline ?? 0, total: data.agents.length })}
        >
          {crew.length === 0 ? (
            <div className="cc-empty">{t('webSales.command.noTeam')}</div>
          ) : (
            <div className="cc-crew">
              {crew.map((a) => {
                const isOnline = onlineIds.has(a.userId);
                const recent = a.lastActiveAt && now - new Date(a.lastActiveAt).getTime() < 15 * 60_000;
                const isTyping = (live.typing[a.userId] || 0) > now - 6000;
                const state = isOnline ? 'online' : recent ? 'recent' : 'offline';
                return (
                  <div
                    key={a.userId}
                    className="cc-agent cc-click"
                    data-state={state}
                    role="button"
                    tabIndex={0}
                    onClick={() => go(isAgent ? '/dashboard/my-work' : '/dashboard/team?tab=people')}
                    onKeyDown={(e) => e.key === 'Enter' && go(isAgent ? '/dashboard/my-work' : '/dashboard/team?tab=people')}
                  >
                    <div className="cc-agent-head">
                      <div className="cc-avatar">
                        {initials(a.name)}
                        <span className="cc-dot" data-tone={isOnline ? 'live' : recent ? 'idle' : undefined} />
                      </div>
                      <div className="cc-item-main">
                        <div className="cc-item-title">{a.name}</div>
                        <div className="cc-item-sub cc-mono">
                          {isTyping ? (
                            <span style={{ color: hud.live }} className="cc-cursor">{t('webSales.command.typing')}</span>
                          ) : isOnline ? (
                            <span style={{ color: hud.live }}>{t('webSales.command.online').toUpperCase()}</span>
                          ) : (
                            <>{a.role} · {t('webSales.command.seenAgo', { ago: ago(a.lastActiveAt, now) })}</>
                          )}
                        </div>
                      </div>
                      {a.unreadChats > 0 && <span className="cc-feed-tag cc-tone-cyan" title={t('webSales.command.unreadTitle')}>{t('webSales.command.nUnread', { n: a.unreadChats })}</span>}
                    </div>
                    <div className="cc-agent-stats">
                      <div className="cc-stat"><b>{a.messagesToday}</b><span>{t('webSales.command.sMsgs')}</span></div>
                      <div className="cc-stat"><b>{a.callsToday}</b><span>{t('webSales.command.sCalls')}</span></div>
                      <div className="cc-stat"><b>{a.tasksDone}</b><span>{t('webSales.command.sDone')}</span></div>
                      <div className="cc-stat" data-tone={a.tasksOverdue ? 'alert' : undefined}><b>{a.tasksOverdue}</b><span>{t('webSales.command.sLate')}</span></div>
                    </div>
                    <div className="cc-item-sub cc-mono" style={{ marginTop: 6, display: 'flex', justifyContent: 'space-between' }}>
                      <span>{t('webSales.command.talk')} {talk(a.callSeconds)}</span>
                      <span>{t('webSales.command.leadsTasks', { leads: a.openLeads, tasks: a.tasksOpen })}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        {/* ── Ops gauges ── */}
        <Panel title={t('webSales.command.opsReactor')} hint={pm.short} className="cc-span-4" accent="gold" delay={420}>
          <div className="cc-gauges" style={{ gridTemplateColumns: '1fr' }}>
            <Gauge
              label={t('webSales.command.tasksCleared')}
              value={data.tasks.doneToday}
              of={data.tasks.doneToday + data.tasks.dueToday + data.tasks.overdue}
              tone="live"
              rows={[
                [t('webSales.command.gDone'), data.tasks.doneToday],
                [t('webSales.command.gDueToday'), data.tasks.dueToday, 'warn'],
                [t('webSales.command.gOverdue'), data.tasks.overdue, 'alert'],
                [t('webSales.command.gOpen'), data.tasks.open],
              ]}
              onClick={() => go('/dashboard/tasks')}
            />
            <Gauge
              label={t('webSales.command.followupReplyRate')}
              value={data.followups.respondedToday}
              of={data.followups.sentToday}
              tone="violet"
              rows={[
                [t('webSales.command.gSent'), data.followups.sentToday],
                [t('webSales.command.gReplied'), data.followups.respondedToday, 'live'],
                [t('webSales.command.gDueToday'), data.followups.dueToday, 'warn'],
                [t('webSales.command.gOverdue'), data.followups.overdue, 'alert'],
              ]}
              onClick={() => go('/dashboard/followups')}
            />
            <Gauge
              label={t('webSales.command.aiAutopilot')}
              value={ib.aiActive}
              of={ib.open}
              tone="cyan"
              rows={[
                [t('webSales.command.gOpenChats'), ib.open],
                [t('webSales.command.gAiOn'), ib.aiActive, 'cyan'],
                [t('webSales.command.gAiPaused'), ib.aiPaused, 'warn'],
                [t('webSales.command.gUnread'), ib.unreadChats, 'gold'],
              ]}
              onClick={() => go('/dashboard/inbox')}
            />
          </div>
        </Panel>

        {/* ── Pipeline ── */}
        <Panel title={t('webSales.command.pipelineRiver')} hint={<span className="cc-mono">{t('webSales.command.openValue', { value: inr(pipelineValue) })}</span>} className="cc-span-7" delay={480}>
          {data.pipeline.length === 0 ? (
            <div className="cc-empty">{t('webSales.command.noStages')}</div>
          ) : (
            <div className="cc-list" style={{ gap: 2 }}>
              <div className="cc-stage cc-panel-hint" style={{ paddingTop: 0, paddingBottom: 0 }}>
                <span>{t('webSales.command.hStage')}</span>
                <span>{t('webSales.command.fLeads')}</span>
                <span style={{ textAlign: 'right' }}>{t('webSales.command.hCount')}</span>
                <span style={{ textAlign: 'right' }}>{t('webSales.command.hValue')}</span>
              </div>
              {data.pipeline.map((s) => (
                <div
                  key={s.id}
                  className="cc-stage cc-click"
                  data-kind={s.kind}
                  role="button"
                  tabIndex={0}
                  onClick={() => go(`/dashboard/leads?stageId=${s.id}`)}
                  onKeyDown={(e) => e.key === 'Enter' && go(`/dashboard/leads?stageId=${s.id}`)}
                  title={t('webSales.command.stageTitle', { name: s.name, count: s.count, moved: s.movedToday, period: pm.short })}
                >
                  <span className="cc-stage-name">
                    {s.name}
                    {s.movedToday > 0 && <span className="cc-mono" style={{ color: hud.live, marginLeft: 6, fontSize: 10 }}>+{s.movedToday}</span>}
                  </span>
                  <span className="cc-stage-track">
                    <i style={{ width: `${Math.max(s.count ? 2 : 0, (Math.sqrt(s.count) / maxStage) * 100)}%` }} />
                  </span>
                  <span className="cc-num">{s.count.toLocaleString('en-IN')}</span>
                  <span className="cc-num cc-num-gold">{inr(s.value)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        {/* ── Flight recorder ── */}
        <Panel title={t('webSales.command.flightRecorder')} hint={t('webSales.command.leadEvents48h')} className="cc-span-5" delay={540}>
          {data.activity.length === 0 ? (
            <div className="cc-empty">{t('webSales.command.noActivity')}</div>
          ) : (
            <div className="cc-feed" style={{ minHeight: 0, maxHeight: 360 }}>
              {data.activity.map((a) => {
                const tone = ACTIVITY_TONE[a.type] || 'dim';
                return (
                  <div key={a.id} className="cc-feed-row" data-tone={tone} data-href={`/dashboard/leads/${a.leadId}`} onClick={() => go(`/dashboard/leads/${a.leadId}`)} role="link" style={{ gridTemplateColumns: '36px 132px minmax(0, 1fr)' }}>
                    <span className="cc-feed-time">{ago(a.at, now)}</span>
                    <span className={`cc-feed-tag cc-tone-${tone}`} title={a.type.replace(/_/g, ' ')}>{a.type.replace(/_/g, ' ')}</span>
                    <span className="cc-feed-text">
                      {a.leadName || t('webSales.command.lead')}
                      <em> — {a.description}{a.actor ? ` · ${a.actor}` : ''}</em>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        {/* ── Demand ── */}
        <Panel title={t('webSales.command.demandRadar')} hint={period === 'year' ? t('webSales.command.productsAskedYear') : t('webSales.command.productsAsked30d')} className={isAgent ? 'cc-span-12' : 'cc-span-4'} accent="gold" delay={600}>
          {data.demand.length === 0 ? (
            <div className="cc-empty">{t('webSales.command.noDemand')}</div>
          ) : (
            <div className="cc-list" style={{ gap: 8 }}>
              {data.demand.map((d, i) => (
                <div
                  key={d.productId}
                  className="cc-click"
                  role="button"
                  tabIndex={0}
                  onClick={() => go(`/dashboard/products/${d.productId}`)}
                  onKeyDown={(e) => e.key === 'Enter' && go(`/dashboard/products/${d.productId}`)}
                  style={{ display: 'grid', gridTemplateColumns: '18px minmax(0, 1fr) 80px', alignItems: 'center', gap: 8, padding: '3px 2px', borderRadius: 4 }}
                >
                  <span className="cc-mono" style={{ color: i < 3 ? hud.gold : hud.textFaint, fontSize: 11 }}>{String(i + 1).padStart(2, '0')}</span>
                  <div style={{ minWidth: 0 }}>
                    <div className="cc-item-title" style={{ fontSize: 12, marginBottom: 3 }}>{d.name}</div>
                    <div className="cc-bar">
                      <i style={{ width: `${(d.leads / maxDemand) * 100}%`, background: hud.gold }} />
                    </div>
                  </div>
                  <span className="cc-num">
                    {d.leads} <span className="cc-num-dim">{t('webSales.command.leadsWord')}</span>
                    {d.week > 0 && <div style={{ color: hud.live, fontSize: 10 }}>{t('webSales.command.plusThisWeek', { n: d.week })}</div>}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        {!isAgent && bc && (
          <Panel title={t('webSales.command.broadcastEngine')} hint={pm.short} className="cc-span-4" delay={660}>
            <div className="cc-gauges">
              {(
                [
                  [t('webSales.command.bLive'), bc.live, 'live'],
                  [t('webSales.command.bPaused'), bc.paused, 'warn'],
                  [t('webSales.command.gSent'), bc.sent, 'cyan'],
                  [t('webSales.command.bDelivered'), bc.delivered, 'live'],
                  [t('webSales.command.bQueued'), bc.queued, 'gold'],
                  [t('webSales.command.bFailed'), bc.failed, 'alert'],
                ] as Array<[string, number, Tone]>
              ).map(([label, v, tone]) => (
                <div
                  key={label}
                  className="cc-gauge cc-click"
                  role="button"
                  tabIndex={0}
                  onClick={() => go('/dashboard/broadcasts')}
                  onKeyDown={(e) => e.key === 'Enter' && go('/dashboard/broadcasts')}
                >
                  <div className="cc-tile-label">{label}</div>
                  <div className="cc-gauge-value" style={{ color: v ? hud[tone === 'dim' ? 'textDim' : tone] : hud.text }}>
                    <CountUp value={v} />
                  </div>
                </div>
              ))}
            </div>
            <div style={{ marginTop: 12 }}>
              <div className="cc-gauge-top">
                <span className="cc-tile-label">{t('webSales.command.deliveryRate')}</span>
                <span className="cc-mono" style={{ color: hud.live }}>{bc.sent ? Math.min(100, Math.round((bc.delivered / bc.sent) * 100)) : 0}%</span>
              </div>
              <div className="cc-bar">
                <i style={{ width: `${bc.sent ? Math.min(100, (bc.delivered / bc.sent) * 100) : 0}%`, background: hud.live }} />
              </div>
            </div>
          </Panel>
        )}

        {!isAgent && aiEng && (
          <Panel title={t('webSales.command.aiEngine')} hint={<span className="cc-mono">{t('webSales.command.perMinLive', { n: aiOpsMin })}</span>} className="cc-span-4" accent="live" delay={720}>
            <div className="cc-gauges">
              <div className="cc-gauge">
                <div className="cc-tile-label">{t('webSales.command.aiCalls')} · {pm.short}</div>
                <div className="cc-gauge-value" style={{ color: hud.violet }}><CountUp value={aiEng.calls} /></div>
                <div className="cc-item-sub cc-mono">{t('webSales.command.inLastHour', { n: aiEng.lastHour })}</div>
              </div>
              <div className="cc-gauge">
                <div className="cc-tile-label">{t('webSales.command.spend')} · {pm.short}</div>
                <div className="cc-gauge-value" style={{ color: hud.gold }}>{creditSpent(aiEng.cost)}</div>
                <div className="cc-item-sub cc-mono">{t('webSales.command.tokensLatency', { tokens: (aiEng.tokens / 1000).toFixed(1), ms: aiEng.latencyMs })}</div>
              </div>
            </div>
            {aiEng.ops.length > 0 && (
              <div className="cc-list" style={{ marginTop: 10, gap: 4 }}>
                {aiEng.ops.map((o) => (
                  <div key={o.op} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11 }}>
                    <span className="cc-item-sub" style={{ textTransform: 'capitalize' }}>{o.op.replace(/_/g, ' ')}</span>
                    <b className="cc-mono" style={{ color: hud.text }}>{o.count}</b>
                  </div>
                ))}
              </div>
            )}
            {data.escalationReasons.length > 0 && (
              <>
                <div className="cc-panel-hint" style={{ marginTop: 12, marginBottom: 6 }}>{t('webSales.command.whyEscalate')}</div>
                <div className="cc-filters">
                  {data.escalationReasons.map((r) => (
                    <span key={r.category} className="cc-feed-tag cc-tone-alert" style={{ textTransform: 'uppercase' }}>
                      {r.category.replace(/_/g, ' ')} · {r.count}
                    </span>
                  ))}
                </div>
              </>
            )}
          </Panel>
        )}
      </div>

      <div className="cc-ticker" aria-hidden>
        <div className="cc-ticker-track">
          {[...ticker, ...ticker].map((item, i) => (
            <span key={i}>◆ {item}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
