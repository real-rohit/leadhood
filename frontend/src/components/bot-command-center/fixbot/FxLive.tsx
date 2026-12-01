'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Group, SegmentedControl, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import type { FxEvent, FxJob } from './api';
import { FxStep } from './FxStep';
import { JobCard } from './FxParts';
import s from './fx.module.css';

type Filter = 'all' | 'talk' | 'tools' | 'problems';

/** Live: what is running now (left) and every step as it happens (right). */
export function FxLive({
  running,
  feed,
  freshFrom,
  now,
  onOpenThread,
  onStop,
}: {
  running: FxJob[];
  feed: FxEvent[];
  freshFrom: number;
  now: number;
  onOpenThread: (root: string) => void;
  onStop: (jobId: string) => void;
}) {
  const { t } = useT();
  const [filter, setFilter] = useState<Filter>('all');
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  const lastByJob = useMemo(() => {
    const m = new Map<string, FxEvent>();
    for (const e of feed) if (e.kind !== 'tool_result') m.set(e.jobId, e);
    return m;
  }, [feed]);

  const shown = useMemo(
    () =>
      feed.filter((e) =>
        filter === 'all' ? true
        : filter === 'talk' ? e.kind === 'text' || e.kind === 'result' || e.kind === 'start'
        : filter === 'tools' ? e.kind === 'tool_use' || e.kind === 'tool_result'
        : (e.kind === 'tool_result' && e.title === 'Error') || e.kind === 'limit' || (e.kind === 'result' && e.title === 'Stopped'),
      ),
    [feed, filter],
  );

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown.length, follow]);

  return (
    <div className={s.split}>
      <section className={s.panel} aria-label={t('webBotCenter.fx.runningNow')}>
        <div className={s.panelHead}>
          <span>{t('webBotCenter.fx.runningNow')}</span>
          <span className={s.muted}>{running.length}</span>
        </div>
        {running.length ? (
          running.map((j) => (
            <JobCard key={j.id} job={j} last={lastByJob.get(j.id)} now={now} onOpen={() => onOpenThread(j.root)} onStop={() => onStop(j.id)} />
          ))
        ) : (
          <div className={s.empty}>{t('webBotCenter.fx.nothingRunning')}</div>
        )}
      </section>

      <section className={s.panel} aria-label={t('webBotCenter.fx.activity')}>
        <div className={s.panelHead}>
          <span>{t('webBotCenter.fx.activity')}</span>
          <Group gap={8} wrap="nowrap">
            <SegmentedControl
              size="xs"
              value={filter}
              onChange={(v) => setFilter(v as Filter)}
              data={(['all', 'talk', 'tools', 'problems'] as Filter[]).map((f) => ({ value: f, label: t(`webBotCenter.fx.filter.${f}`) }))}
            />
            <Button size="compact-xs" variant={follow ? 'light' : 'default'} onClick={() => setFollow((f) => !f)}>
              {follow ? t('webBotCenter.fx.following') : t('webBotCenter.fx.follow')}
            </Button>
          </Group>
        </div>
        <div
          ref={box}
          className={s.stream}
          aria-live="polite"
          onWheel={(ev) => { if (ev.deltaY < 0) setFollow(false); }}
          onTouchMove={() => setFollow(false)}
        >
          {shown.length ? (
            shown.map((e) => <FxStep key={e.id} e={e} showJob fresh={e.id > freshFrom} onOpenThread={onOpenThread} />)
          ) : (
            <div className={s.empty}>
              <Text size="sm">{t('webBotCenter.fx.noActivity')}</Text>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
