'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge, Button, Card, Group, NumberInput, Stack, Table, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

interface MemberSettings {
  dailyCap?: number | null;
  workStart?: string | null;
  workEnd?: string | null;
}

interface TaskLoadMember {
  userId: string;
  name: string;
  role: string;
  cap: number | null;
  assignedToday: number;
  openToday: number;
  overflowIn: number;
  overflowOut: number;
  capFull: boolean;
  activeRecently: boolean;
  skip: 'blocked' | 'on_leave' | 'outside_hours' | 'cap_full' | null;
  inOverflowPool: boolean;
}

export interface TaskLoadView {
  settings: {
    dailyCap: number | null;
    workStart: string | null;
    workEnd: string | null;
    members: Record<string, MemberSettings>;
  };
  dayStart: string;
  members: TaskLoadMember[];
  totals: { overflow: number; fallback: number; atCap: number; unassignedOpen: number };
}

export const TASK_LOAD_QUERY_KEY = ['task-load'] as const;

const SKIP_KEY: Record<string, AppKey> = {
  on_leave: 'webSettings.taskLoad.skipLeave',
  outside_hours: 'webSettings.taskLoad.skipHours',
  cap_full: 'webSettings.taskLoad.skipCap',
  blocked: 'webSettings.taskLoad.skipBlocked',
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const timeOk = (v: string) => !v || HHMM.test(v);

/**
 * Audit R8: daily task cap per agent (org default + per-member override), working hours, and
 * today's load. A full agent's new automatic tasks go to another calling agent; the lead keeps its
 * owner. Settings → Lead routing.
 */
export function TaskLoadCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: TASK_LOAD_QUERY_KEY,
    queryFn: () => api.get<TaskLoadView>('/organizations/task-load'),
    refetchInterval: 60_000,
  });
  const [cap, setCap] = useState<number | ''>('');
  const [workStart, setWorkStart] = useState('');
  const [workEnd, setWorkEnd] = useState('');
  const [members, setMembers] = useState<Record<string, MemberSettings>>({});

  useEffect(() => {
    if (!data) return;
    // An empty or partial answer (new org, server error page) must not crash the card.
    const s = data.settings ?? ({} as Partial<TaskLoadView['settings']>);
    setCap(s.dailyCap ?? '');
    setWorkStart(s.workStart ?? '');
    setWorkEnd(s.workEnd ?? '');
    setMembers(s.members ?? {});
  }, [data]);

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch<TaskLoadView>('/organizations/task-load', body),
    onSuccess: (next) => {
      queryClient.setQueryData(TASK_LOAD_QUERY_KEY, next);
      notifications.show({ title: t('app.saved'), message: t('webSettings.taskLoad.saved'), color: 'success' });
    },
    onError: (err: unknown) =>
      notifications.show({
        title: t('app.notSaved'),
        message: err instanceof Error && err.message ? err.message : t('webSettings.taskLoad.saveFailed'),
        color: 'danger',
      }),
  });

  const setMember = (userId: string, patch: MemberSettings) =>
    setMembers((m) => ({ ...m, [userId]: { ...(m[userId] ?? {}), ...patch } }));

  const valid =
    timeOk(workStart) &&
    timeOk(workEnd) &&
    Object.values(members).every((m) => timeOk(m.workStart ?? '') && timeOk(m.workEnd ?? ''));

  const onSave = () => {
    const memberPatch: Record<string, MemberSettings | null> = {};
    const rows = data?.members ?? [];
    for (const r of rows) {
      const m = members[r.userId];
      const empty = !m || ((m.dailyCap ?? null) === null && !m.workStart && !m.workEnd);
      memberPatch[r.userId] = empty
        ? null
        : { dailyCap: m.dailyCap ?? null, workStart: m.workStart || null, workEnd: m.workEnd || null };
    }
    save.mutate({
      dailyCap: cap === '' ? null : cap,
      workStart: workStart || null,
      workEnd: workEnd || null,
      members: memberPatch,
    });
  };

  const totals = data?.totals;
  return (
    <Card withBorder padding="md" radius="md">
      <Stack gap="sm">
        <div>
          <Text fw={600} size="sm">{t('webSettings.taskLoad.title')}</Text>
          <Text size="xs" c="dimmed">{t('webSettings.taskLoad.body')}</Text>
        </div>
        {totals && (
          <Group gap="xs">
            <Badge variant="light" color="primary">{t('webSettings.taskLoad.overflowToday', { n: totals.overflow })}</Badge>
            <Badge variant="light" color={totals.atCap ? 'warning' : 'gray'}>{t('webSettings.taskLoad.atCapToday', { n: totals.atCap })}</Badge>
            <Badge variant="light" color="gray">{t('webSettings.taskLoad.fallbackToday', { n: totals.fallback })}</Badge>
            <Badge variant="light" color={totals.unassignedOpen ? 'danger' : 'gray'}>{t('webSettings.taskLoad.unassigned', { n: totals.unassignedOpen })}</Badge>
          </Group>
        )}
        <Group align="flex-end" gap="sm" wrap="wrap">
          <NumberInput
            label={t('webSettings.taskLoad.defaultCap')}
            description={t('webSettings.taskLoad.defaultCapHint')}
            value={cap}
            onChange={(v) => setCap(typeof v === 'number' ? v : '')}
            min={0}
            max={500}
            allowDecimal={false}
            w={{ base: '100%', sm: 220 }}
          />
          <TextInput
            label={t('webSettings.taskLoad.workStart')}
            placeholder="09:30"
            value={workStart}
            onChange={(e) => setWorkStart(e.currentTarget.value.trim())}
            error={timeOk(workStart) ? undefined : t('webSettings.taskLoad.timeFormat')}
            w={120}
          />
          <TextInput
            label={t('webSettings.taskLoad.workEnd')}
            placeholder="19:00"
            value={workEnd}
            onChange={(e) => setWorkEnd(e.currentTarget.value.trim())}
            error={timeOk(workEnd) ? undefined : t('webSettings.taskLoad.timeFormat')}
            w={120}
          />
        </Group>
        <Table.ScrollContainer minWidth={640}>
          <Table striped withTableBorder verticalSpacing={4} fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webSettings.taskLoad.colMember')}</Table.Th>
                <Table.Th>{t('webSettings.taskLoad.colToday')}</Table.Th>
                <Table.Th>{t('webSettings.taskLoad.colOverflow')}</Table.Th>
                <Table.Th>{t('webSettings.taskLoad.colCap')}</Table.Th>
                <Table.Th>{t('webSettings.taskLoad.colHours')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(data?.members ?? []).map((m) => {
                const own = members[m.userId] ?? {};
                return (
                  <Table.Tr key={m.userId}>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <Text size="sm" fw={500}>{m.name}</Text>
                        {m.activeRecently && <Badge size="xs" variant="dot" color="success">{t('webSettings.taskLoad.active')}</Badge>}
                        {m.skip && <Badge size="xs" variant="light" color="warning">{t(SKIP_KEY[m.skip])}</Badge>}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      {t('webSettings.taskLoad.todayCount', { n: m.assignedToday, open: m.openToday })}
                      {m.cap ? ` / ${m.cap}` : ''}
                    </Table.Td>
                    <Table.Td>{t('webSettings.taskLoad.overflowCount', { in: m.overflowIn, out: m.overflowOut })}</Table.Td>
                    <Table.Td>
                      <NumberInput
                        size="xs"
                        placeholder={cap === '' ? t('webSettings.taskLoad.noCap') : String(cap)}
                        value={own.dailyCap ?? ''}
                        onChange={(v) => setMember(m.userId, { dailyCap: typeof v === 'number' ? v : null })}
                        min={0}
                        max={500}
                        allowDecimal={false}
                        w={100}
                      />
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} wrap="nowrap">
                        <TextInput
                          size="xs"
                          placeholder={workStart || '—'}
                          value={own.workStart ?? ''}
                          onChange={(e) => setMember(m.userId, { workStart: e.currentTarget.value.trim() || null })}
                          error={timeOk(own.workStart ?? '') ? undefined : true}
                          w={72}
                        />
                        <TextInput
                          size="xs"
                          placeholder={workEnd || '—'}
                          value={own.workEnd ?? ''}
                          onChange={(e) => setMember(m.userId, { workEnd: e.currentTarget.value.trim() || null })}
                          error={timeOk(own.workEnd ?? '') ? undefined : true}
                          w={72}
                        />
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <Text size="xs" c="dimmed">{t('webSettings.taskLoad.leaveHint')}</Text>
        <Group justify="flex-end">
          <Button size="xs" onClick={onSave} loading={save.isPending} disabled={!valid || !data}>
            {t('app.save')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

/** One line on the Tasks page for people who manage the team: today's overflow and limits. */
export function TaskLoadStrip() {
  const { t } = useT();
  const { data } = useQuery({
    queryKey: TASK_LOAD_QUERY_KEY,
    queryFn: () => api.get<TaskLoadView>('/organizations/task-load'),
    refetchInterval: 120_000,
    retry: false,
  });
  // An empty or partial answer hides the strip instead of crashing the Tasks window.
  if (!data?.settings || !data.totals) return null;
  const capOn = data.settings.dailyCap || Object.values(data.settings.members ?? {}).some((m) => m.dailyCap);
  const { overflow, atCap, fallback, unassignedOpen } = data.totals;
  if (!capOn && !overflow && !fallback && !unassignedOpen) return null;
  return (
    <Group gap="xs" wrap="wrap">
      <Text size="xs" c="dimmed">{t('webSettings.taskLoad.stripLabel')}</Text>
      <Badge variant="light" color="primary" size="sm">{t('webSettings.taskLoad.overflowToday', { n: overflow })}</Badge>
      <Badge variant="light" color={atCap ? 'warning' : 'gray'} size="sm">{t('webSettings.taskLoad.atCapToday', { n: atCap })}</Badge>
      {fallback > 0 && <Badge variant="light" color="gray" size="sm">{t('webSettings.taskLoad.fallbackToday', { n: fallback })}</Badge>}
      {unassignedOpen > 0 && <Badge variant="light" color="danger" size="sm">{t('webSettings.taskLoad.unassigned', { n: unassignedOpen })}</Badge>}
      <Text component={Link} href="/dashboard/settings/lead-routing" size="xs" c="primary">
        {t('webSettings.taskLoad.stripOpen')}
      </Text>
    </Group>
  );
}
