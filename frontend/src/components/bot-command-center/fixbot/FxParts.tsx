'use client';

import React, { useEffect, useState } from 'react';
import { Button, Group } from '@mantine/core';
import { useT } from '@/i18n/app';
import { ago, compact, shortModel, type FxEvent, type FxJob } from './api';
import { FxStep } from './FxStep';
import s from './fx.module.css';

/** Re-render every second so "ago" timers tick. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const STATUS_CLS: Record<string, string> = {
  running: s.chipRun,
  fixed: s.chipOk,
  done: s.chipOk,
  nothing: '',
  blocked: s.chipWarn,
  stopped: s.chipWarn,
  failed: s.chipBad,
};

const STATUSES = ['running', 'fixed', 'done', 'nothing', 'blocked', 'stopped', 'failed'] as const;

export function StatusChip({ status }: { status: string }) {
  const { t } = useT();
  const known = (STATUSES as readonly string[]).includes(status);
  return (
    <span className={`${s.chip} ${STATUS_CLS[status] ?? ''}`}>
      {status === 'running' ? <span className={s.spin} aria-hidden /> : null}
      {known ? t(`webBotCenter.fx.status.${status as (typeof STATUSES)[number]}`) : status}
    </span>
  );
}

/** A running job, roster-card style: what it works on, its last step, how long, how much. */
export function JobCard({ job, last, onOpen, onStop, now }: { job: FxJob; last?: FxEvent; onOpen: () => void; onStop?: () => void; now: number }) {
  const { t } = useT();
  const mins = job.startedAt ? (now - new Date(job.startedAt).getTime()) / 60000 : 0;
  const lastLine = last
    ? last.kind === 'tool_use' ? `${last.tool} · ${last.title ?? ''}`
      : last.kind === 'text' ? (last.body ?? '').split('\n')[0]
      : last.kind === 'thinking' ? t('webBotCenter.fx.step.thinking')
      : last.title ?? last.kind
    : t('webBotCenter.fx.starting');
  return (
    <div className={s.jobCard}>
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
        <div style={{ minWidth: 0 }}>
          <div className={s.jobTopic}>{job.topic || job.root}</div>
          <div className={s.meta}>
            <span>{shortModel(job.model)}</span>
            <span>{t('webBotCenter.fx.nSteps', { n: compact(job.steps) })}</span>
            <span>{t('webBotCenter.fx.runningFor', { t: ago(job.startedAt, now) })}</span>
          </div>
        </div>
        <StatusChip status={job.status} />
      </Group>
      <div className={s.lastStep}>
        <span className={s.shimmer}>{lastLine}</span>
      </div>
      <Group gap={8} mt={8} align="center" wrap="nowrap">
        <div className={s.meter} title={t('webBotCenter.fx.timeBudget')}>
          <span className={s.meterFill} style={{ width: `${Math.min(100, (mins / 150) * 100)}%` }} />
        </div>
        <span className={`${s.mono} ${s.muted}`}>{Math.round(mins)}/150m</span>
        <Button size="compact-xs" variant="light" onClick={onOpen}>{t('webBotCenter.fx.open')}</Button>
        {onStop ? <Button size="compact-xs" variant="subtle" color="red" onClick={onStop}>{t('webBotCenter.fx.stop')}</Button> : null}
      </Group>
    </div>
  );
}

type Block = { type: 'steps'; items: FxEvent[] } | { type: 'text'; e: FxEvent } | { type: 'mark'; e: FxEvent };

/** Groups a job's steps the way 21st "Agent Activity" does: replies stand alone, tool work folds into one line. */
export function toBlocks(events: FxEvent[]): Block[] {
  const out: Block[] = [];
  for (const e of events) {
    if (e.kind === 'text' && !e.agent) out.push({ type: 'text', e });
    else if (e.kind === 'start' || e.kind === 'result' || e.kind === 'limit') out.push({ type: 'mark', e });
    else {
      const last = out[out.length - 1];
      if (last && last.type === 'steps') last.items.push(e);
      else out.push({ type: 'steps', items: [e] });
    }
  }
  return out;
}

export function StepGroup({ items, live }: { items: FxEvent[]; live: boolean }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const tools = items.filter((e) => e.kind === 'tool_use').length;
  const thoughts = items.filter((e) => e.kind === 'thinking').length;
  const errors = items.filter((e) => e.kind === 'tool_result' && e.title === 'Error').length;
  const agents = [...new Set(items.map((e) => e.agent).filter(Boolean))] as string[];
  const first = items[0]?.at ? new Date(items[0].at).getTime() : 0;
  const lastAt = items[items.length - 1]?.at ? new Date(items[items.length - 1].at!).getTime() : 0;
  const secs = Math.max(0, Math.round((lastAt - first) / 1000));
  const dur = secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`;
  const lastTool = [...items].reverse().find((e) => e.kind === 'tool_use');
  const summary = [
    tools ? t('webBotCenter.fx.ranTools', { n: tools }) : null,
    thoughts ? t('webBotCenter.fx.thoughts', { n: thoughts }) : null,
    errors ? t('webBotCenter.fx.errors', { n: errors }) : null,
    agents.length ? agents.join(', ') : null,
    dur,
  ].filter(Boolean).join(' · ');
  const expanded = open || live;
  return (
    <div className={s.group}>
      <button type="button" className={s.groupHead} onClick={() => setOpen((o) => !o)} aria-expanded={expanded}>
        {live ? <span className={s.shimmer}>{lastTool ? `${t('webBotCenter.fx.working')} ${lastTool.tool} · ${lastTool.title ?? ''}` : t('webBotCenter.fx.working')}</span> : <span>{summary}</span>}
        <span aria-hidden style={{ transform: expanded ? 'rotate(180deg)' : undefined, transition: 'transform .15s' }}>⌄</span>
      </button>
      {expanded ? (
        <div className={s.groupRows}>
          {(live ? items.slice(-12) : items).map((e) => <FxStep key={e.id} e={e} />)}
        </div>
      ) : null}
    </div>
  );
}
