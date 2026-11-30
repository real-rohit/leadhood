'use client';

import React from 'react';
import { Button, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { ago, errText, fx, until, when, type FxOverview, type FxThreadItem } from './api';
import { StatusChip } from './FxParts';
import s from './fx.module.css';

/** Watchdog: is the PC up, is the bot limited, what waits in line, what got stuck and is being retried. */
export function FxWatchdog({ o, now, onOpenThread }: { o: FxOverview; now: number; onOpenThread: (id: string) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const retry = useMutation({
    mutationFn: (jobId: string) => fx.post(`/jobs/${encodeURIComponent(jobId)}/retry`),
    onSuccess: () => { notifications.show({ message: t('webBotCenter.fx.sentToBot') }); qc.invalidateQueries({ queryKey: ['fx'] }); },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  const titleOf = (root: string | null) => (root ? o.threads.find((x) => x.id === root)?.title ?? root : '—');
  const stuck: FxThreadItem[] = o.threads.filter((x) => !x.running && (x.lastStatus === 'failed' || x.lastStatus === 'stopped')).slice(0, 25);
  const offline = o.presence === 'offline';
  const pusherOff = !o.pusherAt || now - new Date(o.pusherAt).getTime() > 3 * 60_000;
  const limitLeft = until(o.limitUntil, now);

  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
        <Health ok={!offline} title={t('webBotCenter.fx.pcBot')} line={offline ? t('webBotCenter.fx.offlineSince', { t: ago(o.heartbeatAt, now) }) : t('webBotCenter.fx.lastBeat', { t: ago(o.heartbeatAt, now) })} help={offline ? t('webBotCenter.fx.offlineHelp') : undefined} />
        <Health ok={!pusherOff} title={t('webBotCenter.fx.liveFeed')} line={o.pusherAt ? t('webBotCenter.fx.lastBeat', { t: ago(o.pusherAt, now) }) : t('webBotCenter.fx.neverSeen')} help={pusherOff ? t('webBotCenter.fx.pusherHelp') : undefined} />
        <Health ok={!limitLeft} warn={!!limitLeft} title={t('webBotCenter.fx.usageLimit')} line={limitLeft ? t('webBotCenter.fx.limitFor', { t: limitLeft }) : t('webBotCenter.fx.noLimit')} help={limitLeft ? t('webBotCenter.fx.limitHelp') : undefined} />
      </SimpleGrid>

      <section className={s.panel}>
        <div className={s.panelHead}><span>{t('webBotCenter.fx.retrying')}</span><span className={s.muted}>{o.retries.length}</span></div>
        {o.retries.length ? o.retries.map((r) => (
          <div key={r.root} className={s.checkRow}>
            <span className={s.mono}>{r.n}/3</span>
            <div style={{ minWidth: 0 }}>
              <a href="#" onClick={(e) => { e.preventDefault(); onOpenThread(r.root); }} style={{ color: 'inherit', fontWeight: 600, fontSize: '0.85rem' }}>{titleOf(r.root)}</a>
              <div className={s.meta}>
                <span>{r.reason}</span>
                <span>{r.state === 'gave_up' ? t('webBotCenter.fx.gaveUp') : r.nextAt ? (until(r.nextAt, now) ? t('webBotCenter.fx.nextTryIn', { t: until(r.nextAt, now)! }) : t('webBotCenter.fx.tryingNow')) : ''}</span>
              </div>
            </div>
            {r.lastJob ? <Button size="compact-xs" variant="light" onClick={() => retry.mutate(r.lastJob!)}>{t('webBotCenter.fx.retryNow')}</Button> : <span />}
          </div>
        )) : <div className={s.empty}>{t('webBotCenter.fx.noRetries')}</div>}
      </section>

      <section className={s.panel}>
        <div className={s.panelHead}><span>{t('webBotCenter.fx.queue')}</span><span className={s.muted}>{o.queue.length}</span></div>
        {o.queue.length ? o.queue.map((w, i) => (
          <div key={`${w.root}-${i}`} className={s.checkRow}>
            <span className={s.mono}>#{i + 1}</span>
            <div style={{ minWidth: 0 }}>
              <Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>{w.topic || titleOf(w.root)}</Text>
              <div className={s.meta}>
                {w.notBefore && until(w.notBefore, now) ? <span>{t('webBotCenter.fx.startsIn', { t: until(w.notBefore, now)! })}</span> : <span>{t('webBotCenter.fx.nextUp')}</span>}
                {w.messages ? <span>{t('webBotCenter.fx.nMessages', { n: w.messages })}</span> : null}
              </div>
            </div>
            {w.root ? <Button size="compact-xs" variant="subtle" onClick={() => onOpenThread(w.root!)}>{t('webBotCenter.fx.open')}</Button> : <span />}
          </div>
        )) : <div className={s.empty}>{t('webBotCenter.fx.queueEmpty')}</div>}
      </section>

      <section className={s.panel}>
        <div className={s.panelHead}><span>{t('webBotCenter.fx.stoppedRuns')}</span><span className={s.muted}>{stuck.length}</span></div>
        {stuck.length ? stuck.map((x) => (
          <div key={x.id} className={s.checkRow}>
            <span className={s.mono}>{ago(x.activeAt, now)}</span>
            <div style={{ minWidth: 0 }}>
              <a href="#" onClick={(e) => { e.preventDefault(); onOpenThread(x.id); }} style={{ color: 'inherit', fontWeight: 600, fontSize: '0.85rem' }}>{x.title}</a>
              <div className={s.meta}><span>{x.lastResult ?? ''}</span><span>{when(x.activeAt)}</span></div>
            </div>
            <StatusChip status={x.lastStatus ?? 'stopped'} />
          </div>
        )) : <div className={s.empty}>{t('webBotCenter.fx.noStopped')}</div>}
      </section>
    </Stack>
  );
}

function Health({ ok, warn, title, line, help }: { ok: boolean; warn?: boolean; title: string; line: string; help?: string }) {
  return (
    <div className={s.panel} style={{ padding: '12px 14px' }}>
      <Group gap={8} wrap="nowrap">
        <span className={`${s.dot} ${ok ? s.dotLive : warn ? s.dotWarn : s.dotBad}`} aria-hidden />
        <Text size="sm" fw={600}>{title}</Text>
      </Group>
      <Text size="xs" c="dimmed" mt={4}>{line}</Text>
      {help ? <Text size="xs" mt={6}>{help}</Text> : null}
    </div>
  );
}
