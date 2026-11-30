'use client';

import React, { useMemo, useState } from 'react';
import { Badge, Button, Group, Menu, Modal, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { errText, fx, until, type FxSchedule, type FxThreadItem } from './api';
import { useNow } from './FxParts';
import s from './fx.module.css';

const REPEATS = [
  { value: 'once', key: 'once' },
  { value: '60', key: 'hourly' },
  { value: '360', key: 'every6h' },
  { value: '1440', key: 'daily' },
  { value: '10080', key: 'weekly' },
] as const;

/** Calendar: checks FixBot runs later (it schedules its own follow-ups; the owner can add more). */
export function FxCalendar({ threads, onOpenThread }: { threads: FxThreadItem[]; onOpenThread: (id: string) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const now = useNow(15000);
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['fx', 'schedules'], queryFn: () => fx.get<{ items: FxSchedule[] }>('/schedules'), refetchInterval: 15000 });
  const act = useMutation({
    mutationFn: (v: { id: string; action: 'cancel' | 'run-now' }) => fx.post(`/schedules/${v.id}/${v.action}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fx'] }),
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });

  const days = useMemo(() => {
    const m = new Map<string, FxSchedule[]>();
    for (const x of q.data?.items ?? []) {
      const d = new Date(x.status === 'fired' && x.firedAt ? x.firedAt : x.runAt ?? '');
      const key = d.toDateString();
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(x);
    }
    return [...m.entries()].sort((a, b) => new Date(a[0]).getTime() - new Date(b[0]).getTime());
  }, [q.data]);

  const today = new Date().toDateString();
  return (
    <section className={s.panel}>
      <div className={s.panelHead}>
        <span>{t('webBotCenter.fx.calendarTitle')}</span>
        <Button size="compact-xs" onClick={() => setOpen(true)}>{t('webBotCenter.fx.addCheck')}</Button>
      </div>
      <Text size="xs" c="dimmed" px="sm" pt="xs">{t('webBotCenter.fx.calendarHelp')}</Text>
      {days.length ? days.map(([day, list]) => (
        <div key={day}>
          <div className={s.dayHead}>{day === today ? t('webBotCenter.fx.today') : new Date(day).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })}</div>
          {list.map((x) => {
            const left = until(x.runAt, now);
            return (
              <div key={x.id} className={s.checkRow} style={{ opacity: x.status === 'fired' ? 0.6 : 1 }}>
                <span className={s.mono}>{new Date((x.status === 'fired' ? x.firedAt : x.runAt) ?? '').toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                <div style={{ minWidth: 0 }}>
                  <Group gap={6}>
                    <Text size="sm" fw={600}>{x.title}</Text>
                    <Badge size="xs" variant="light" color={x.createdVia === 'bot' ? 'blue' : 'gray'}>{x.createdVia === 'bot' ? t('webBotCenter.fx.byBot') : x.createdBy ?? t('webBotCenter.fx.byOwner')}</Badge>
                    {x.repeatMinutes ? <Badge size="xs" variant="outline">{t('webBotCenter.fx.everyN', { n: x.repeatMinutes >= 1440 ? `${Math.round(x.repeatMinutes / 1440)}d` : `${Math.round(x.repeatMinutes / 60)}h` })}</Badge> : null}
                  </Group>
                  <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{x.instruction}</Text>
                  <div className={s.meta}>
                    {x.threadId ? <a href="#" onClick={(e) => { e.preventDefault(); onOpenThread(x.threadId!); }} style={{ color: 'inherit' }}>{x.threadTitle || x.threadId}</a> : <span>{t('webBotCenter.fx.newThreadWhenDue')}</span>}
                    <span>{x.status === 'fired' ? t('webBotCenter.fx.ran') : left ? t('webBotCenter.fx.inT', { t: left }) : t('webBotCenter.fx.dueNow')}</span>
                  </div>
                </div>
                {x.status !== 'fired' ? (
                  <Menu position="bottom-end" withinPortal>
                    <Menu.Target><Button size="compact-xs" variant="subtle">⋯</Button></Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item onClick={() => act.mutate({ id: x.id, action: 'run-now' })}>{t('webBotCenter.fx.runNow')}</Menu.Item>
                      <Menu.Item color="red" onClick={() => act.mutate({ id: x.id, action: 'cancel' })}>{t('webBotCenter.fx.cancelCheck')}</Menu.Item>
                    </Menu.Dropdown>
                  </Menu>
                ) : <span />}
              </div>
            );
          })}
        </div>
      )) : <div className={s.empty}>{t('webBotCenter.fx.noChecks')}</div>}
      <CheckModal opened={open} onClose={() => setOpen(false)} threads={threads} />
    </section>
  );
}

function localInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function CheckModal({ opened, onClose, threads }: { opened: boolean; onClose: () => void; threads: FxThreadItem[] }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [instruction, setInstruction] = useState('');
  const [threadId, setThreadId] = useState<string | null>(null);
  const [at, setAt] = useState(() => localInput(new Date(Date.now() + 60 * 60_000)));
  const [repeat, setRepeat] = useState('once');
  const add = useMutation({
    mutationFn: () => fx.post('/schedules', { title, instruction, threadId, runAt: new Date(at).toISOString(), repeatMinutes: repeat !== 'once' ? Number(repeat) : null }),
    onSuccess: () => { setTitle(''); setInstruction(''); qc.invalidateQueries({ queryKey: ['fx'] }); onClose(); },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={t('webBotCenter.fx.addCheck')} centered>
      <Stack gap="sm">
        <TextInput label={t('webBotCenter.titleField')} placeholder={t('webBotCenter.fx.checkTitleHint')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} maxLength={200} />
        <Textarea label={t('webBotCenter.fx.whatToCheck')} placeholder={t('webBotCenter.fx.whatToCheckHint')} value={instruction} onChange={(e) => setInstruction(e.currentTarget.value)} autosize minRows={3} maxLength={4000} />
        <Select label={t('webBotCenter.fx.inThread')} placeholder={t('webBotCenter.fx.newThreadWhenDue')} clearable searchable value={threadId} onChange={setThreadId}
          data={threads.slice(0, 200).map((x) => ({ value: x.id, label: x.title.slice(0, 90) }))} />
        <Group grow>
          <TextInput type="datetime-local" label={t('webBotCenter.fx.when')} value={at} onChange={(e) => setAt(e.currentTarget.value)} />
          <Select label={t('webBotCenter.fx.repeat')} value={repeat} onChange={(v) => setRepeat(v ?? 'once')} allowDeselect={false} data={REPEATS.map((r) => ({ value: r.value, label: t(`webBotCenter.fx.rep.${r.key}`) }))} />
        </Group>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('webBotCenter.fx.cancel')}</Button>
          <Button loading={add.isPending} disabled={!title.trim() || !instruction.trim() || !at} onClick={() => add.mutate()}>{t('webBotCenter.fx.addCheck')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
