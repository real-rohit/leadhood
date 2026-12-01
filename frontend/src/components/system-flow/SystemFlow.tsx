'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  IconActivity,
  IconArrowLeft,
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconFocusCentered,
  IconListDetails,
  IconRotate360,
} from '@tabler/icons-react';
import { useAuthStore } from '@/store/auth.store';
import { connectSocket, getSocket, onSocketReconnect } from '@/utils/socket';
import type {
  SystemFlowQueue,
  SystemFlowTick,
} from '@/services/system-flow.types';
import { useT, type AppKey } from '@/i18n/app';
import { Panel, Sparkline } from '../command-center/parts';
import { QUEUE_ROUTES, SERVICES } from './topology';
import type { FlowScene } from './scene';
import '../command-center/command-center.css';
import './system-flow.css';

/** Seconds of throughput kept for the header sparkline. */
const HISTORY = 60;
const LOG_LINES = 40;

type LogLine = {
  id: number;
  at: number;
  queue: string;
  event: string;
  job: string | null;
};

const SERVICE_IDS = new Set(SERVICES.map((s) => s.id));

export default function SystemFlow() {
  const router = useRouter();
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const role = (userProfile?.role || '').toLowerCase();
  const allowed = role === 'owner' || role === 'admin';

  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<FlowScene | null>(null);
  const [tick, setTick] = useState<SystemFlowTick | null>(null);
  const [connected, setConnected] = useState(false);
  const [history, setHistory] = useState<number[]>([]);
  const [log, setLog] = useState<LogLine[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [rotate, setRotate] = useState(false);
  const [showQueues, setShowQueues] = useState(false);
  const [showEvents, setShowEvents] = useState(true);
  const [isFull, setIsFull] = useState(false);
  const logSeq = useRef(0);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  // The scene: three.js is loaded only on this page.
  useEffect(() => {
    if (!allowed || !hostRef.current) return;
    let disposed = false;
    void import('./scene').then(({ FlowScene }) => {
      if (disposed || !hostRef.current) return;
      sceneRef.current = new FlowScene(hostRef.current, {
        serviceLabel: (id) =>
          tRef.current(`webSales.system.node.${id}` as AppKey),
        laneLabel: (id) => tRef.current(`webSales.system.lane.${id}` as AppKey),
        onSelect: setSelected,
      });
    });
    return () => {
      disposed = true;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, [allowed]);

  // The stream: the server sends only while this page is open, one batch a second.
  useEffect(() => {
    if (!allowed) return;
    connectSocket();
    const socket = getSocket();
    const watch = () => getSocket().emit('system-flow:watch');
    const onTick = (next: SystemFlowTick) => {
      setTick(next);
      sceneRef.current?.applyTick(next);
      const total = next.queues.reduce((a, q) => a + q.completed, 0);
      setHistory((h) => [...h, total].slice(-HISTORY));
      if (next.recent.length) {
        setLog((prev) =>
          [
            ...next.recent
              .slice()
              .reverse()
              .map((r) => ({
                id: ++logSeq.current,
                at: next.at,
                queue: r.queue,
                event: r.event,
                job: r.job,
              })),
            ...prev,
          ].slice(0, LOG_LINES),
        );
      }
    };
    const onConnect = () => {
      setConnected(true);
      watch();
    };
    const onDisconnect = () => setConnected(false);
    socket.on('system_flow', onTick);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    if (socket.connected) onConnect();
    const offReconnect = onSocketReconnect(watch);
    return () => {
      socket.emit('system-flow:unwatch');
      socket.off('system_flow', onTick);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      offReconnect();
    };
  }, [allowed]);

  useEffect(() => {
    const onFs = () =>
      setIsFull(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFull = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await rootRef.current?.requestFullscreen();
    } catch {
      // Fullscreen may be blocked; the view still works inline.
    }
  };

  const toggleRotate = () => {
    setRotate((r) => {
      sceneRef.current?.setAutoRotate(!r);
      return !r;
    });
  };

  const queues = useMemo(
    () =>
      [...(tick?.queues || [])].sort(
        (a, b) =>
          b.completed +
            b.added +
            b.waiting / 10 -
            (a.completed + a.added + a.waiting / 10) ||
          a.name.localeCompare(b.name),
      ),
    [tick],
  );
  const perSecond = history.length ? history[history.length - 1] : 0;
  const waitingTotal = queues.reduce((a, q) => a + q.waiting, 0);
  const failedNow = queues.reduce((a, q) => a + q.failed, 0);
  const selectedQueue =
    selected && !SERVICE_IDS.has(selected)
      ? queues.find((q) => q.name === selected)
      : undefined;

  if (!allowed) {
    return (
      <div className="cc-root sf-root sf-denied">
        <div className="cc-title">{t('webSales.system.title')}</div>
        <p>{t('webSales.system.ownersOnly')}</p>
      </div>
    );
  }

  return (
    <div className="cc-root sf-root" ref={rootRef}>
      <header className="cc-topbar">
        <div className="cc-brand">
          <div className="cc-brand-mark" aria-hidden>
            <span />
            <span />
            <span />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="cc-title">{t('webSales.system.title')}</div>
            <div className="cc-subtitle">{t('webSales.system.subtitle')}</div>
          </div>
        </div>
        <div className="cc-topbar-right">
          <span className="cc-chip" title={t('webSales.system.streamTitle')}>
            <span
              className="cc-dot"
              data-tone={connected && tick ? 'live' : 'alert'}
            />
            {t('webSales.system.stream')}{' '}
            <strong>
              {connected && tick
                ? t('webSales.command.online')
                : t('webSales.command.offline')}
            </strong>
          </span>
          <span
            className="cc-chip sf-spark-chip"
            title={t('webSales.system.jobsPerSecTitle')}
          >
            {t('webSales.system.jobsPerSec')}{' '}
            <strong className="cc-mono">{perSecond}</strong>
            <span className="sf-spark">
              <Sparkline
                values={history.length > 1 ? history : [0, 0]}
                tone="gold"
                height={18}
              />
            </span>
          </span>
          <span className="cc-chip" title={t('webSales.system.waitingTitle')}>
            {t('webSales.system.waiting')}{' '}
            <strong className="cc-mono">
              {waitingTotal.toLocaleString('en-IN')}
            </strong>
          </span>
          {tick?.redisMemoryMb != null && (
            <span className="cc-chip">
              REDIS <strong className="cc-mono">{tick.redisMemoryMb} MB</strong>
            </span>
          )}
          <span className="cc-chip" title={t('webSales.system.viewersTitle')}>
            {t('webSales.system.viewers')}{' '}
            <strong className="cc-mono">{tick?.viewers ?? '…'}</strong>
          </span>
          <button
            type="button"
            className="cc-btn"
            onClick={toggleRotate}
            data-active={rotate}
            aria-pressed={rotate}
          >
            <IconRotate360 size={14} /> {t('webSales.system.orbit')}
          </button>
          <button
            type="button"
            className="cc-btn"
            onClick={() => setShowQueues((v) => !v)}
            data-active={showQueues}
            aria-pressed={showQueues}
          >
            <IconListDetails size={14} /> {t('webSales.system.queues')}
          </button>
          <button
            type="button"
            className="cc-btn"
            onClick={() => setShowEvents((v) => !v)}
            data-active={showEvents}
            aria-pressed={showEvents}
          >
            <IconActivity size={14} /> {t('webSales.system.events')}
          </button>
          <button
            type="button"
            className="cc-btn"
            onClick={() => sceneRef.current?.resetView()}
          >
            <IconFocusCentered size={14} /> {t('webSales.system.reset')}
          </button>
          <button
            type="button"
            className="cc-btn"
            onClick={toggleFull}
            title={t('webSales.command.wallTitle')}
          >
            {isFull ? (
              <IconArrowsMinimize size={14} />
            ) : (
              <IconArrowsMaximize size={14} />
            )}{' '}
            {t('webSales.command.wall')}
          </button>
          <button
            type="button"
            className="cc-btn"
            onClick={() => router.push('/dashboard')}
          >
            <IconArrowLeft size={14} /> {t('webSales.system.back')}
          </button>
        </div>
      </header>

      <div className="sf-stage">
        <div className="sf-view">
          <div className="sf-canvas" ref={hostRef} />
          {!tick && (
            <div className="sf-boot cc-mono">
              {t('webSales.system.connecting')}
            </div>
          )}
          {selected && (
            <Panel
              title={
                SERVICE_IDS.has(selected)
                  ? t(`webSales.system.node.${selected}` as AppKey)
                  : selected
              }
              accent="gold"
              className="sf-detail"
            >
              <p className="sf-detail-text">
                {SERVICE_IDS.has(selected)
                  ? t(`webSales.system.desc.${selected}` as AppKey)
                  : QUEUE_ROUTES[selected]
                    ? t(`webSales.system.q.${selected}` as AppKey)
                    : t('webSales.system.q.other')}
              </p>
              {selectedQueue && (
                <div className="sf-detail-grid cc-mono">
                  <Stat
                    label={t('webSales.system.waiting')}
                    value={selectedQueue.waiting}
                  />
                  <Stat
                    label={t('webSales.system.running')}
                    value={selectedQueue.running}
                  />
                  <Stat
                    label={t('webSales.system.scheduled')}
                    value={selectedQueue.scheduled}
                  />
                  <Stat
                    label={t('webSales.system.donePerSec')}
                    value={selectedQueue.completed}
                  />
                  <Stat
                    label={t('webSales.system.failed7d')}
                    value={selectedQueue.failedTotal}
                    tone={selectedQueue.failedTotal ? 'alert' : undefined}
                  />
                </div>
              )}
            </Panel>
          )}

          <div className="sf-legend cc-mono">
            <span data-tone="live">{t('webSales.system.legendMessages')}</span>
            <span data-tone="gold">{t('webSales.system.legendQueues')}</span>
            <span data-tone="violet">{t('webSales.system.legendAi')}</span>
            <span data-tone="alert">{t('webSales.system.legendFailed')}</span>
            <span className="sf-legend-hint">{t('webSales.system.hint')}</span>
          </div>
          {showQueues && (
            <Panel
              title={t('webSales.system.queues')}
              hint={`${queues.length}`}
              accent="gold"
              className="sf-side sf-left"
            >
              <div className="sf-queues">
                {queues.slice(0, 16).map((q) => (
                  <QueueRow
                    key={q.name}
                    q={q}
                    active={selected === q.name}
                    onClick={() => sceneRef.current?.select(q.name)}
                  />
                ))}
              </div>
            </Panel>
          )}
          {showEvents && (
            <Panel
              title={t('webSales.system.events')}
              accent={failedNow ? 'alert' : 'live'}
              hint={
                failedNow
                  ? t('webSales.system.failedNow', { n: failedNow })
                  : undefined
              }
              className="sf-side sf-right"
            >
              <div className="sf-log cc-mono">
                {log.length === 0 && (
                  <div className="sf-empty">{t('webSales.system.quiet')}</div>
                )}
                {log.map((l) => (
                  <div key={l.id} className="sf-log-row" data-event={l.event}>
                    <span className="sf-log-time">
                      {new Date(l.at).toLocaleTimeString('en-IN', {
                        hour12: false,
                      })}
                    </span>
                    <span className="sf-log-ev">{l.event}</span>
                    <span className="sf-log-q">{l.queue}</span>
                    {l.job && <span className="sf-log-job">{l.job}</span>}
                  </div>
                ))}
              </div>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

function QueueRow({
  q,
  active,
  onClick,
}: {
  q: SystemFlowQueue;
  active: boolean;
  onClick: () => void;
}) {
  const load = Math.min(1, Math.log2(q.waiting + 1) / 10);
  return (
    <button
      type="button"
      className="sf-qrow"
      data-active={active}
      data-busy={q.completed + q.added > 0}
      onClick={onClick}
    >
      <span className="sf-qname">{q.name}</span>
      <span className="sf-qnums cc-mono">
        <b>{q.completed}</b>/s · {q.waiting.toLocaleString('en-IN')}
        {q.failed > 0 && <em> · {q.failed}✕</em>}
      </span>
      <span className="sf-qbar">
        <i style={{ width: `${load * 100}%` }} />
      </span>
    </button>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: 'alert';
}) {
  return (
    <div className="sf-stat" data-tone={tone}>
      <b>{value.toLocaleString('en-IN')}</b>
      <span>{label}</span>
    </div>
  );
}
