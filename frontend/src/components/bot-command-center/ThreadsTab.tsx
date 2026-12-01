'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Anchor, Badge, Breadcrumbs, Button, Group, Loader, Modal, MultiSelect, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { MudFace, CLAY_NAMES } from './MudFace';
import { fmtWhen, get, patch, post, type Agent, type Employee, type FeedEvent, type ThreadDetail, type ThreadListItem } from './api';
import s from './bcc.module.css';

const EXPIRY = [
  { value: '60', label: 'h1' },
  { value: '360', label: 'h6' },
  { value: '1440', label: 'd1' },
  { value: '10080', label: 'd7' },
  { value: 'permanent', label: 'permanent' },
] as const;

const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message || (e as Error)?.message || '';

function useExpiryLabel() {
  const { t } = useT();
  return (a: Pick<Agent, 'expiresAt'>) => {
    if (!a.expiresAt) return t('webBotCenter.permanent');
    const ms = new Date(a.expiresAt).getTime() - Date.now();
    if (ms <= 0) return t('webBotCenter.expired');
    const h = Math.floor(ms / 3600_000);
    const m = Math.floor((ms % 3600_000) / 60_000);
    return t('webBotCenter.expiresIn', { time: h ? `${h}h ${m}m` : `${m}m` });
  };
}

export function ThreadsTab({ employees, organizations, feed }: { employees: Employee[]; organizations: Array<{ id: string; name: string }>; feed: FeedEvent[] }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [active, setActive] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ parentThreadId: string | null } | null>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  // On a phone the open thread sits below the list: bring it into view.
  useEffect(() => {
    if (active && typeof window !== 'undefined' && window.innerWidth < 900) viewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [active]);
  const list = useQuery({ queryKey: ['bcc', 'threads'], queryFn: () => get<{ threads: ThreadListItem[] }>('/threads'), refetchInterval: 20_000 });
  const threads = useMemo(() => list.data?.threads ?? [], [list.data]);

  // Live: a thread event for the open thread refreshes it.
  const lastThreadEvent = useMemo(() => [...feed].reverse().find((e) => e.kind === 'thread')?.id ?? null, [feed]);
  useEffect(() => {
    if (!lastThreadEvent) return;
    qc.invalidateQueries({ queryKey: ['bcc', 'thread'] });
    qc.invalidateQueries({ queryKey: ['bcc', 'threads'] });
  }, [lastThreadEvent, qc]);

  const tree = useMemo(() => {
    const kids = new Map<string | null, ThreadListItem[]>();
    const ids = new Set(threads.map((x) => x.id));
    for (const th of threads) {
      const p = th.parentThreadId && ids.has(th.parentThreadId) ? th.parentThreadId : null;
      kids.set(p, [...(kids.get(p) ?? []), th]);
    }
    const out: Array<{ th: ThreadListItem; depth: number }> = [];
    const walk = (p: string | null, depth: number) => {
      for (const th of kids.get(p) ?? []) {
        out.push({ th, depth });
        if (depth < 30) walk(th.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [threads]);

  return (
    <div className={s.threadLayout}>
      <div className={s.tablet}>
        <Group justify="space-between" mb="xs">
          <div className={s.tabletTitle}>{t('webBotCenter.threads')}</div>
          <Button size="xs" variant="light" onClick={() => setCreating({ parentThreadId: null })}>
            {t('webBotCenter.newThread')}
          </Button>
        </Group>
        {list.isLoading ? <Loader size="sm" /> : null}
        {!list.isLoading && !tree.length ? <Text size="sm" c="dimmed">{t('webBotCenter.noThreads')}</Text> : null}
        <div className={s.threadTree}>
          {tree.map(({ th, depth }) => (
            <button key={th.id} type="button" className={`${s.threadItem} ${active === th.id ? s.threadItemActive : ''}`} style={{ paddingLeft: 10 + depth * 16 }} onClick={() => setActive(th.id)}>
              <span aria-hidden>{depth ? '↳' : '❖'}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" fw={600} truncate>{th.title}</Text>
                <Text size="xs" c="dimmed" truncate>
                  {t('webBotCenter.threadLine', { agents: th.agents.length, messages: th.messages })}
                </Text>
              </span>
              {th.pending ? <Loader size={12} /> : null}
            </button>
          ))}
        </div>
      </div>
      <div className={s.tablet} ref={viewRef}>
        {active ? (
          <ThreadView id={active} employees={employees} onOpen={setActive} onBranch={(id) => setCreating({ parentThreadId: id })} />
        ) : (
          <Stack align="center" py="xl" gap="sm">
            <MudFace mood="idle" hue="teal" size={120} />
            <Text c="dimmed" ta="center">{t('webBotCenter.pickThread')}</Text>
          </Stack>
        )}
      </div>
      <NewThreadModal
        opened={!!creating}
        parentThreadId={creating?.parentThreadId ?? null}
        organizations={organizations}
        onClose={() => setCreating(null)}
        onCreated={(id) => {
          setCreating(null);
          setActive(id);
          qc.invalidateQueries({ queryKey: ['bcc', 'threads'] });
        }}
      />
    </div>
  );
}

function NewThreadModal({ opened, parentThreadId, organizations, onClose, onCreated }: { opened: boolean; parentThreadId: string | null; organizations: Array<{ id: string; name: string }>; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useT();
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [org, setOrg] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => post<{ id: string }>('/threads', { title, topic, organizationId: org, parentThreadId }),
    onSuccess: (row) => {
      setTitle('');
      setTopic('');
      onCreated(row.id);
    },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={parentThreadId ? t('webBotCenter.newSubSession') : t('webBotCenter.newThread')}>
      <Stack>
        <TextInput label={t('webBotCenter.titleField')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} required data-autofocus />
        <Textarea label={t('webBotCenter.topic')} value={topic} onChange={(e) => setTopic(e.currentTarget.value)} autosize minRows={2} />
        {!parentThreadId ? (
          <Select label={t('webBotCenter.workspace')} data={organizations.map((o) => ({ value: o.id, label: o.name }))} value={org} onChange={setOrg} required searchable />
        ) : null}
        <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!title.trim() || (!parentThreadId && !org)}>
          {t('webBotCenter.create')}
        </Button>
      </Stack>
    </Modal>
  );
}

function ThreadView({ id, employees, onOpen, onBranch }: { id: string; employees: Employee[]; onOpen: (id: string) => void; onBranch: (id: string) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const expiry = useExpiryLabel();
  const q = useQuery({ queryKey: ['bcc', 'thread', id], queryFn: () => get<ThreadDetail>(`/threads/${id}`), refetchInterval: (query) => (query.state.data?.messages.some((m) => m.status === 'pending') ? 4000 : 20_000) });
  const [text, setText] = useState('');
  const [targets, setTargets] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const d = q.data;
  const agents = useMemo(() => d?.agents ?? [], [d]);
  const byId = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const live = agents.filter((a) => a.status === 'active');
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [d?.messages.length]);
  const send = useMutation({
    mutationFn: () => post(`/threads/${id}/messages`, { text, agentIds: targets }),
    onSuccess: () => {
      setText('');
      qc.invalidateQueries({ queryKey: ['bcc', 'thread', id] });
    },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  const agentAction = useMutation({
    mutationFn: (v: { agentId: string; body: Record<string, unknown> }) => patch(`/agents/${v.agentId}`, v.body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bcc', 'thread', id] }),
  });
  if (q.isLoading || !d) return <Loader />;
  const orgEmployees = employees.filter((e) => e.organizationId === d.thread.organizationId);
  return (
    <Stack gap="sm">
      <Breadcrumbs separator="›">
        {d.path.map((p) => (
          <Anchor key={p.id} size="sm" onClick={() => onOpen(p.id)} className={p.id === id ? s.crumbCurrent : s.crumb}>
            {p.title}
          </Anchor>
        ))}
      </Breadcrumbs>
      {d.thread.topic ? <Text size="sm" c="dimmed">{d.thread.topic}</Text> : null}
      <Group gap="xs" wrap="wrap">
        {agents.map((a) => (
          <Group key={a.id} gap={6} wrap="nowrap" className={s.stat} style={{ opacity: a.status === 'active' ? 1 : 0.5 }}>
            <MudFace mood={d.messages.some((m) => m.agentId === a.id && m.status === 'pending') ? 'thinking' : a.status === 'active' ? 'idle' : 'sleeping'} hue={a.look?.hue || a.id} size={40} />
            <div>
              <Text size="sm" fw={600}>{a.name}</Text>
              <Text size="xs" c="dimmed">{a.status === 'active' ? expiry(a) : t(`webBotCenter.agentStatus.${a.status as 'expired' | 'retired'}`)}</Text>
            </div>
            {a.status === 'active' ? (
              <Button size="compact-xs" variant="subtle" color="red" onClick={() => agentAction.mutate({ agentId: a.id, body: { status: 'retired' } })}>
                {t('webBotCenter.retire')}
              </Button>
            ) : (
              <Button size="compact-xs" variant="subtle" onClick={() => agentAction.mutate({ agentId: a.id, body: { status: 'active', expiresInMinutes: 60 } })}>
                {t('webBotCenter.bringBack')}
              </Button>
            )}
          </Group>
        ))}
        <Button size="xs" variant="light" onClick={() => setAdding(true)}>
          {t('webBotCenter.addAgent')}
        </Button>
        <Button size="xs" variant="light" onClick={() => onBranch(id)}>
          {t('webBotCenter.branch')}
        </Button>
      </Group>
      {d.children.length ? (
        <Group gap={6} wrap="wrap">
          <Text size="xs" c="dimmed">{t('webBotCenter.subSessions')}</Text>
          {d.children.map((c) => (
            <Badge key={c.id} variant="light" color="cyan" style={{ cursor: 'pointer' }} onClick={() => onOpen(c.id)}>
              ↳ {c.title}
            </Badge>
          ))}
        </Group>
      ) : null}
      <div className={s.bubbles}>
        {d.messages.length === 0 ? <Text size="sm" c="dimmed">{t('webBotCenter.noMessages')}</Text> : null}
        {d.messages.map((m) => {
          const a = m.agentId ? byId.get(m.agentId) : null;
          const cls = m.role === 'owner' ? s.bubbleOwner : m.role === 'system' ? s.bubbleSystem : s.bubbleAgent;
          return (
            <div key={m.id} className={`${s.bubble} ${cls} ${m.status === 'failed' ? s.bubbleFailed : ''}`}>
              {a ? (
                <Group gap={6} mb={4} wrap="nowrap">
                  <MudFace mood={m.status === 'pending' ? 'thinking' : m.status === 'failed' ? 'stuck' : 'talking'} hue={a.look?.hue || a.id} size={24} />
                  <Text size="xs" fw={700}>{a.name}</Text>
                </Group>
              ) : null}
              {m.status === 'pending' ? <Text size="sm" c="dimmed">{t('webBotCenter.thinkingNow')}</Text> : m.text}
              <Text size="xs" c="dimmed" mt={4}>{fmtWhen(m.createdAt)}</Text>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      <Stack gap={6}>
        {live.length > 1 ? (
          <MultiSelect className={s.input} size="xs" placeholder={t('webBotCenter.allAgentsAnswer')} data={live.map((a) => ({ value: a.id, label: a.name }))} value={targets} onChange={setTargets} clearable />
        ) : null}
        <Group align="flex-end" wrap="nowrap">
          <Textarea
            className={s.input}
            style={{ flex: 1 }}
            autosize
            minRows={1}
            maxRows={6}
            placeholder={live.length ? t('webBotCenter.writeToAgents') : t('webBotCenter.addAgentFirst')}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && text.trim()) {
                e.preventDefault();
                send.mutate();
              }
            }}
          />
          <Button onClick={() => send.mutate()} loading={send.isPending} disabled={!text.trim()}>
            {t('webBotCenter.send')}
          </Button>
        </Group>
      </Stack>
      <AddAgentModal opened={adding} threadId={id} employees={orgEmployees} onClose={() => setAdding(false)} />
    </Stack>
  );
}

function AddAgentModal({ opened, threadId, employees, onClose }: { opened: boolean; threadId: string; employees: Employee[]; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [personality, setPersonality] = useState('');
  const [responsibility, setResponsibility] = useState('');
  const [exp, setExp] = useState<string>('60');
  const [hue, setHue] = useState<(typeof CLAY_NAMES)[number]>(CLAY_NAMES[0]);
  const add = useMutation({
    mutationFn: () => post(`/threads/${threadId}/agents`, { employeeId, name, personality, responsibility, expiresInMinutes: exp === 'permanent' ? null : Number(exp), look: { hue } }),
    onSuccess: () => {
      setName('');
      setPersonality('');
      setResponsibility('');
      qc.invalidateQueries({ queryKey: ['bcc', 'thread', threadId] });
      onClose();
    },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={t('webBotCenter.addAgent')}>
      <Stack>
        <Group justify="center">
          <MudFace mood="idle" hue={hue} size={90} />
        </Group>
        <Group gap={6} justify="center">
          {CLAY_NAMES.map((h) => (
            <Button key={h} size="compact-xs" variant={h === hue ? 'filled' : 'subtle'} onClick={() => setHue(h)}>
              {t(`webBotCenter.clay.${h}`)}
            </Button>
          ))}
        </Group>
        <Select label={t('webBotCenter.runsOn')} description={t('webBotCenter.runsOnHelp')} data={employees.map((e) => ({ value: e.id, label: e.name }))} value={employeeId} onChange={setEmployeeId} required searchable />
        <TextInput label={t('webBotCenter.agentName')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <Textarea label={t('webBotCenter.personality')} placeholder={t('webBotCenter.personalityHint')} value={personality} onChange={(e) => setPersonality(e.currentTarget.value)} autosize minRows={2} />
        <Textarea label={t('webBotCenter.responsibility')} placeholder={t('webBotCenter.responsibilityHint')} value={responsibility} onChange={(e) => setResponsibility(e.currentTarget.value)} autosize minRows={2} />
        <Select label={t('webBotCenter.expiry')} data={EXPIRY.map((x) => ({ value: x.value, label: t(`webBotCenter.exp.${x.label}`) }))} value={exp} onChange={(v) => setExp(v || '60')} />
        <Button onClick={() => add.mutate()} loading={add.isPending} disabled={!employeeId}>
          {t('webBotCenter.addAgent')}
        </Button>
      </Stack>
    </Modal>
  );
}
