'use client';

import React, { useMemo, useState } from 'react';
import { Badge, Button, Group, Loader, Modal, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { get, post, type CalendarItem, type Employee } from './api';
import s from './bcc.module.css';

const REPEATS = [
  { value: 'none', label: 'once' },
  { value: '30', label: 'm30' },
  { value: '60', label: 'h1' },
  { value: '360', label: 'h6' },
  { value: '1440', label: 'd1' },
  { value: '10080', label: 'd7' },
] as const;

const startOfWeek = (d: Date) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const localInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message || (e as Error)?.message || '';

export function CalendarTab({ employees, onOpenRun }: { employees: Employee[]; onOpenRun: (id: string) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [week, setWeek] = useState(() => startOfWeek(new Date()));
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<CalendarItem | null>(null);
  const from = week.toISOString();
  const to = addDays(week, 7).toISOString();
  const q = useQuery({ queryKey: ['bcc', 'calendar', from], queryFn: () => get<{ items: CalendarItem[] }>(`/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`), refetchInterval: 30_000 });
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarItem[]>();
    for (const it of q.data?.items ?? []) {
      const k = new Date(it.at).toDateString();
      m.set(k, [...(m.get(k) ?? []), it]);
    }
    return m;
  }, [q.data]);
  const cancel = useMutation({
    mutationFn: (id: string) => post(`/checks/${id}/cancel`),
    onSuccess: () => {
      setOpen(null);
      qc.invalidateQueries({ queryKey: ['bcc', 'calendar'] });
    },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  const today = new Date().toDateString();
  return (
    <Stack gap="sm">
      <Group justify="space-between" wrap="wrap">
        <Group gap={6}>
          <Button size="xs" variant="light" color="cyan" onClick={() => setWeek(addDays(week, -7))}>‹</Button>
          <Button size="xs" variant="light" color="cyan" onClick={() => setWeek(startOfWeek(new Date()))}>{t('webBotCenter.thisWeek')}</Button>
          <Button size="xs" variant="light" color="cyan" onClick={() => setWeek(addDays(week, 7))}>›</Button>
          <Text size="sm" fw={600}>
            {week.toLocaleDateString([], { day: 'numeric', month: 'short' })} – {addDays(week, 6).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}
          </Text>
          {q.isFetching ? <Loader size={14} /> : null}
        </Group>
        <Group gap={6}>
          <Badge variant="outline" color="yellow">{t('webBotCenter.legendCheck')}</Badge>
          <Badge variant="outline" color="green">{t('webBotCenter.legendDuty')}</Badge>
          <Button size="xs" onClick={() => setCreating(true)}>{t('webBotCenter.scheduleCheck')}</Button>
        </Group>
      </Group>
      <div className={s.week}>
        {days.map((d) => {
          const items = byDay.get(d.toDateString()) ?? [];
          return (
            <div key={d.toISOString()} className={`${s.day} ${d.toDateString() === today ? s.dayToday : ''}`}>
              <div className={s.dayHead}>{d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</div>
              {items.length === 0 ? <Text size="xs" c="dimmed">—</Text> : null}
              {items.map((it) => (
                <button
                  key={`${it.id}:${it.at}`}
                  type="button"
                  className={`${s.calItem} ${it.kind === 'duty' ? s.calDuty : ''} ${it.projected ? s.calProjected : ''} ${it.status && it.status !== 'open' ? s.calDone : ''}`}
                  onClick={() => setOpen(it)}
                >
                  <b>{new Date(it.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</b> {it.employeeName}: {it.title}
                  {it.repeatEveryMinutes ? ' ↻' : ''}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <Modal opened={!!open} onClose={() => setOpen(null)} title={open?.title}>
        {open ? (
          <Stack gap="xs">
            <Text size="sm">{open.employeeName} · {new Date(open.at).toLocaleString()}</Text>
            <Group gap={6}>
              <Badge>{open.kind === 'duty' ? t('webBotCenter.legendDuty') : t('webBotCenter.legendCheck')}</Badge>
              {open.status ? <Badge variant="outline">{open.status}</Badge> : null}
              {open.repeatEveryMinutes ? <Badge variant="outline">{t('webBotCenter.everyN', { n: open.repeatEveryMinutes })}</Badge> : null}
              {open.projected ? <Badge variant="outline">{t('webBotCenter.projected')}</Badge> : null}
            </Group>
            {open.instruction ? <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{open.instruction}</Text> : null}
            <Group>
              {open.firedRunId ? <Button size="xs" variant="light" onClick={() => onOpenRun(open.firedRunId!)}>{t('webBotCenter.openRun')}</Button> : null}
              {open.kind === 'wakeup' && open.status === 'open' && !open.projected ? (
                <Button size="xs" color="red" variant="light" loading={cancel.isPending} onClick={() => cancel.mutate(open.id)}>
                  {t('webBotCenter.cancelCheck')}
                </Button>
              ) : null}
            </Group>
          </Stack>
        ) : null}
      </Modal>
      <ScheduleModal opened={creating} employees={employees} onClose={() => setCreating(false)} />
    </Stack>
  );
}

function ScheduleModal({ opened, employees, onClose }: { opened: boolean; employees: Employee[]; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [instruction, setInstruction] = useState('');
  const [at, setAt] = useState(() => localInput(new Date(Date.now() + 30 * 60_000)));
  const [repeat, setRepeat] = useState('none');
  const [until, setUntil] = useState('');
  const save = useMutation({
    mutationFn: () =>
      post('/checks', {
        employeeId,
        title,
        instruction,
        fireAt: new Date(at).toISOString(),
        repeatEveryMinutes: repeat === 'none' ? null : Number(repeat),
        repeatUntil: until ? new Date(until).toISOString() : null,
      }),
    onSuccess: () => {
      setTitle('');
      setInstruction('');
      qc.invalidateQueries({ queryKey: ['bcc', 'calendar'] });
      onClose();
    },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={t('webBotCenter.scheduleCheck')}>
      <Stack>
        <Select label={t('webBotCenter.whichBot')} data={employees.map((e) => ({ value: e.id, label: `${e.name} · ${e.organizationName}` }))} value={employeeId} onChange={setEmployeeId} searchable required />
        <TextInput label={t('webBotCenter.titleField')} placeholder={t('webBotCenter.checkTitleHint')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
        <Textarea label={t('webBotCenter.whatToCheck')} placeholder={t('webBotCenter.whatToCheckHint')} value={instruction} onChange={(e) => setInstruction(e.currentTarget.value)} autosize minRows={3} required />
        <TextInput type="datetime-local" label={t('webBotCenter.firstTime')} value={at} onChange={(e) => setAt(e.currentTarget.value)} required />
        <Select label={t('webBotCenter.repeat')} data={REPEATS.map((r) => ({ value: r.value, label: t(`webBotCenter.rep.${r.label}`) }))} value={repeat} onChange={(v) => setRepeat(v || 'none')} />
        {repeat !== 'none' ? <TextInput type="datetime-local" label={t('webBotCenter.repeatUntil')} value={until} onChange={(e) => setUntil(e.currentTarget.value)} /> : null}
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!employeeId || !instruction.trim() || !at}>
          {t('webBotCenter.schedule')}
        </Button>
      </Stack>
    </Modal>
  );
}
