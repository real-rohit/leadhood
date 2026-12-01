'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Group, Menu, Modal, SegmentedControl, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { ago, errText, fx, shortModel, until, usd, when, type FxAgent, type FxEvent, type FxThreadDetail, type FxThreadItem } from './api';
import { StatusChip, StepGroup, toBlocks, useNow } from './FxParts';
import s from './fx.module.css';

type ListFilter = 'all' | 'running' | 'web' | 'whatsapp';
const VIAS = ['web', 'desk', 'schedule'] as const;
const viaKey = (v: string) => VIAS.find((x) => x === v) ?? 'whatsapp';

/** Threads: every conversation with FixBot (WhatsApp issues, web threads, branches), its sessions, agents and chat. */
export function FxThreads({ threads, selected, onSelect }: { threads: FxThreadItem[]; selected: string | null; onSelect: (id: string | null) => void }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<ListFilter>('all');
  const [newOpen, setNewOpen] = useState(false);

  // Branches sit under their parent thread (any depth).
  const ordered = useMemo(() => {
    const match = (x: FxThreadItem) =>
      (!q || `${x.title} ${x.id}`.toLowerCase().includes(q.toLowerCase())) &&
      (filter === 'all' || (filter === 'running' ? x.running : filter === 'web' ? x.via === 'web' : x.via !== 'web'));
    const byParent = new Map<string | null, FxThreadItem[]>();
    const ids = new Set(threads.map((x) => x.id));
    for (const x of threads) {
      const p = x.parentId && ids.has(x.parentId) ? x.parentId : null;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p)!.push(x);
    }
    const out: Array<{ x: FxThreadItem; depth: number }> = [];
    const walk = (p: string | null, depth: number) => {
      for (const x of byParent.get(p) ?? []) {
        if (match(x) || (byParent.get(x.id) ?? []).some(match)) out.push({ x, depth });
        if (depth < 8) walk(x.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [threads, q, filter]);

  return (
    <div className={s.split}>
      <section className={s.panel} aria-label={t('webBotCenter.fx.threads')}>
        <div className={s.panelHead}>
          <span>{t('webBotCenter.fx.threads')} <span className={s.muted}>{threads.length}</span></span>
          <Button size="compact-xs" onClick={() => setNewOpen(true)}>{t('webBotCenter.fx.newThread')}</Button>
        </div>
        <Stack gap={8} p="sm" pb={8}>
          <TextInput size="xs" placeholder={t('webBotCenter.fx.searchThreads')} value={q} onChange={(e) => setQ(e.currentTarget.value)} />
          <SegmentedControl size="xs" fullWidth value={filter} onChange={(v) => setFilter(v as ListFilter)}
            data={(['all', 'running', 'web', 'whatsapp'] as ListFilter[]).map((f) => ({ value: f, label: t(`webBotCenter.fx.tf.${f}`) }))} />
        </Stack>
        <div style={{ maxHeight: '64vh', overflowY: 'auto', borderTop: '1px solid var(--color-border-default)' }}>
          {ordered.length ? ordered.map(({ x, depth }) => (
            <button key={x.id} type="button" className={`${s.threadItem} ${selected === x.id ? s.threadActive : ''}`} onClick={() => onSelect(x.id)}>
              <div className={depth ? s.branchIndent : undefined} style={{ marginLeft: depth ? (depth - 1) * 12 + 6 : 0 }}>
                <Group justify="space-between" wrap="nowrap" gap={6} align="flex-start">
                  <span className={s.threadTitle}>{depth ? '↳ ' : ''}{x.title}</span>
                  {x.running ? <StatusChip status="running" /> : x.lastStatus ? <StatusChip status={x.lastStatus} /> : null}
                </Group>
                <div className={s.meta}>
                  <span>{t(`webBotCenter.fx.via.${viaKey(x.via)}`)}</span>
                  <span>{t('webBotCenter.fx.nSessions', { n: x.jobs })}</span>
                  {x.agents ? <span>{t('webBotCenter.fx.nAgents', { n: x.agents })}</span> : null}
                  {x.pending ? <span>{t('webBotCenter.fx.nPending', { n: x.pending })}</span> : null}
                  <span>{ago(x.activeAt)}</span>
                </div>
              </div>
            </button>
          )) : <div className={s.empty}>{t('webBotCenter.fx.noThreads')}</div>}
        </div>
      </section>

      {selected ? <ThreadView id={selected} onSelect={onSelect} /> : (
        <section className={s.panel}><div className={s.empty}>{t('webBotCenter.fx.pickThread')}</div></section>
      )}
      <NewThreadModal opened={newOpen} onClose={() => setNewOpen(false)} onCreated={(id) => { setNewOpen(false); onSelect(id); }} />
    </div>
  );
}

function ThreadView({ id, onSelect }: { id: string; onSelect: (id: string | null) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const now = useNow(5000);
  const [text, setText] = useState('');
  const [branchFrom, setBranchFrom] = useState<string | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [tab, setTab] = useState<'chat' | 'sessions' | 'agents'>('chat');
  const convo = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ['fx', 'thread', id], queryFn: () => fx.get<FxThreadDetail>(`/threads/${encodeURIComponent(id)}`), refetchInterval: 3000 });
  const d = q.data;
  const running = d?.jobs.some((j) => j.status === 'running') ?? false;

  const send = useMutation({
    mutationFn: () => fx.post(`/threads/${encodeURIComponent(id)}/messages`, { text }),
    onSuccess: () => { setText(''); qc.invalidateQueries({ queryKey: ['fx', 'thread', id] }); },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  const jobCmd = useMutation({
    mutationFn: (v: { jobId: string; kind: 'retry' | 'stop' }) => fx.post(`/jobs/${encodeURIComponent(v.jobId)}/${v.kind}`),
    onSuccess: () => { notifications.show({ message: t('webBotCenter.fx.sentToBot') }); qc.invalidateQueries({ queryKey: ['fx'] }); },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  const close = useMutation({
    mutationFn: (status: 'open' | 'closed') => fx.patch(`/threads/${encodeURIComponent(id)}`, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fx'] }),
  });

  // One timeline: the owner's web messages + each session's steps, in time order.
  const items = useMemo(() => {
    if (!d) return [] as Array<{ at: string; node: React.ReactNode }>;
    const list: Array<{ at: string; node: React.ReactNode }> = [];
    for (const m of d.messages) {
      list.push({
        at: m.createdAt ?? '',
        node: (
          <div key={`m${m.id}`} className={s.bubbleOwner}>
            {m.kind === 'branch' ? <Badge size="xs" color="gray" variant="white" mr={6}>{t('webBotCenter.fx.branchMsg')}</Badge> : null}
            {m.text}
            <div style={{ fontSize: '0.68rem', opacity: 0.75, marginTop: 4 }}>
              {m.by} · {when(m.createdAt)} · {m.status === 'pending' ? t('webBotCenter.fx.waitingForBot') : m.status === 'failed' ? `${t('webBotCenter.failed')}: ${m.result ?? ''}` : t('webBotCenter.fx.delivered')}
            </div>
          </div>
        ),
      });
    }
    const byJob = new Map<string, FxEvent[]>();
    for (const e of d.events) { if (!byJob.has(e.jobId)) byJob.set(e.jobId, []); byJob.get(e.jobId)!.push(e); }
    for (const j of d.jobs) {
      const evs = byJob.get(j.id) ?? [];
      list.push({
        at: j.startedAt ?? '',
        node: <div key={`s${j.id}`} className={s.sessionMark}>{t('webBotCenter.fx.sessionStarted', { id: j.id, model: shortModel(j.model) })}</div>,
      });
      const blocks = toBlocks(evs);
      blocks.forEach((b, i) => {
        const live = j.status === 'running' && i === blocks.length - 1 && b.type === 'steps';
        if (b.type === 'steps') list.push({ at: b.items[0].at ?? '', node: <StepGroup key={`g${b.items[0].id}`} items={b.items} live={live} /> });
        else if (b.type === 'text') list.push({ at: b.e.at ?? '', node: <div key={`t${b.e.id}`} className={s.bubbleBot}>{b.e.body}</div> });
        else list.push({ at: b.e.at ?? '', node: <div key={`k${b.e.id}`} className={s.stepLine}>{b.e.kind === 'result' ? `✓ ${b.e.body ?? ''}` : b.e.kind === 'limit' ? `⚠ ${t('webBotCenter.fx.step.limit')} · ${b.e.body ?? ''}` : `▶ ${b.e.body ?? ''}`}</div> });
      });
      if (j.status === 'running' && !evs.length) list.push({ at: j.startedAt ?? '', node: <span key={`w${j.id}`} className={`${s.stepLine} ${s.shimmer}`}>{t('webBotCenter.fx.starting')}</span> });
    }
    return list.sort((a, b) => a.at.localeCompare(b.at));
  }, [d, t]);

  useEffect(() => {
    const el = convo.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 240) el.scrollTop = el.scrollHeight;
  }, [items.length]);

  if (q.isLoading || !d) return <section className={s.panel}><div className={s.empty}>{t('webBotCenter.fx.loading')}</div></section>;
  const lastJob = d.jobs[d.jobs.length - 1];

  return (
    <section className={s.panel} aria-label={d.thread.title}>
      <div className={s.panelHead} style={{ alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0 }}>
          {d.path.length ? (
            <div className={s.meta} style={{ marginTop: 0, marginBottom: 2 }}>
              {d.path.map((p) => <a key={p.id} href="#" onClick={(e) => { e.preventDefault(); onSelect(p.id); }} style={{ color: 'inherit' }}>{p.title.slice(0, 40)} ›</a>)}
            </div>
          ) : null}
          <div style={{ fontSize: '0.95rem', fontWeight: 650, overflowWrap: 'anywhere' }}>{d.thread.title}</div>
          <div className={s.meta}>
            <span className={s.mono}>{d.thread.id}</span>
            <span>{t(`webBotCenter.fx.via.${viaKey(d.thread.via)}`)}</span>
            <span>{t('webBotCenter.fx.nSessions', { n: d.jobs.length })}</span>
            <span>{usd(d.jobs.reduce((a, j) => a + j.costUsd, 0))}</span>
          </div>
        </div>
        <Group gap={6} wrap="nowrap">
          {lastJob ? <Button size="compact-xs" variant="default" onClick={() => setBranchFrom(lastJob.id)}>{t('webBotCenter.fx.branch')}</Button> : null}
          <Menu position="bottom-end" withinPortal>
            <Menu.Target><Button size="compact-xs" variant="subtle">⋯</Button></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => setAgentOpen(true)}>{t('webBotCenter.fx.addAgent')}</Menu.Item>
              {lastJob && !running ? <Menu.Item onClick={() => jobCmd.mutate({ jobId: lastJob.id, kind: 'retry' })}>{t('webBotCenter.fx.retryLast')}</Menu.Item> : null}
              {running && lastJob ? <Menu.Item color="red" onClick={() => jobCmd.mutate({ jobId: lastJob.id, kind: 'stop' })}>{t('webBotCenter.fx.stop')}</Menu.Item> : null}
              <Menu.Item onClick={() => close.mutate(d.thread.status === 'closed' ? 'open' : 'closed')}>{d.thread.status === 'closed' ? t('webBotCenter.fx.reopen') : t('webBotCenter.fx.closeThread')}</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </div>

      <div style={{ padding: '8px 14px 0' }}>
        <SegmentedControl size="xs" value={tab} onChange={(v) => setTab(v as typeof tab)} data={[
          { value: 'chat', label: t('webBotCenter.fx.chat') },
          { value: 'sessions', label: `${t('webBotCenter.fx.sessions')} · ${d.jobs.length}` },
          { value: 'agents', label: `${t('webBotCenter.fx.agents')} · ${d.agents.filter((a) => a.status === 'active').length}` },
        ]} />
      </div>

      {tab === 'chat' ? (
        <>
          <div ref={convo} className={s.convo} aria-live="polite">
            {items.length ? items.map((x) => x.node) : <div className={s.empty}>{t('webBotCenter.fx.emptyThread')}</div>}
          </div>
          <div className={s.composer}>
            <Textarea
              autosize minRows={1} maxRows={6}
              placeholder={running ? t('webBotCenter.fx.composerRunning') : t('webBotCenter.fx.composer')}
              value={text}
              onChange={(e) => setText(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) send.mutate(); }}
            />
            <Group justify="space-between" mt={6}>
              <Text size="xs" c="dimmed">{t('webBotCenter.fx.composerHelp')}</Text>
              <Button size="xs" disabled={!text.trim()} loading={send.isPending} onClick={() => send.mutate()}>{t('webBotCenter.fx.send')}</Button>
            </Group>
          </div>
        </>
      ) : null}

      {tab === 'sessions' ? (
        <div>
          {d.jobs.map((j) => (
            <div key={j.id} className={s.jobCard}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <div style={{ minWidth: 0 }}>
                  <div className={s.mono}>{j.id}{j.parentId ? <span className={s.muted}> ← {j.parentId}</span> : null}</div>
                  <div className={s.meta}>
                    <span>{when(j.startedAt)}</span>
                    <span>{shortModel(j.model)}</span>
                    <span>{t('webBotCenter.fx.nSteps', { n: j.steps })}</span>
                    <span>{usd(j.costUsd)}</span>
                  </div>
                  {j.result ? <div className={s.lastStep}>{j.result}</div> : null}
                </div>
                <Stack gap={6} align="flex-end">
                  <StatusChip status={j.status} />
                  <Group gap={4} wrap="nowrap">
                    <Button size="compact-xs" variant="default" onClick={() => setBranchFrom(j.id)}>{t('webBotCenter.fx.branch')}</Button>
                    {j.status === 'running'
                      ? <Button size="compact-xs" variant="subtle" color="red" onClick={() => jobCmd.mutate({ jobId: j.id, kind: 'stop' })}>{t('webBotCenter.fx.stop')}</Button>
                      : <Button size="compact-xs" variant="subtle" onClick={() => jobCmd.mutate({ jobId: j.id, kind: 'retry' })}>{t('webBotCenter.fx.retry')}</Button>}
                  </Group>
                </Stack>
              </Group>
            </div>
          ))}
          {d.children.length ? (
            <div className={s.panelBody}>
              <Text size="xs" fw={600} c="dimmed" mb={6}>{t('webBotCenter.fx.branches')}</Text>
              <Stack gap={4}>
                {d.children.map((c) => <a key={c.id} href="#" onClick={(e) => { e.preventDefault(); onSelect(c.id); }} style={{ fontSize: '0.84rem' }}>↳ {c.title}</a>)}
              </Stack>
            </div>
          ) : null}
          {!d.jobs.length ? <div className={s.empty}>{t('webBotCenter.fx.noSessions')}</div> : null}
        </div>
      ) : null}

      {tab === 'agents' ? (
        <Stack gap={8} p="sm">
          <Text size="xs" c="dimmed">{t('webBotCenter.fx.agentsHelp')}</Text>
          {d.agents.map((a) => <AgentRow key={a.id} a={a} now={now} threadId={id} />)}
          <Button size="xs" variant="light" onClick={() => setAgentOpen(true)} style={{ alignSelf: 'flex-start' }}>{t('webBotCenter.fx.addAgent')}</Button>
        </Stack>
      ) : null}

      <AgentModal threadId={id} opened={agentOpen} onClose={() => setAgentOpen(false)} />
      <NewThreadModal opened={!!branchFrom} forkJobId={branchFrom} parentId={id} onClose={() => setBranchFrom(null)} onCreated={(nid) => { setBranchFrom(null); onSelect(nid); }} />
    </section>
  );
}

function AgentRow({ a, now, threadId }: { a: FxAgent; now: number; threadId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const upd = useMutation({
    mutationFn: (body: Record<string, unknown>) => fx.patch(`/agents/${a.id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fx', 'thread', threadId] }),
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  const left = until(a.expiresAt, now);
  const hueCls = (s as Record<string, string>)[`hue_${a.hue}`] ?? '';
  return (
    <div className={s.agent} style={{ opacity: a.status === 'active' ? 1 : 0.55 }}>
      <span className={`${s.avatar} ${hueCls}`} aria-hidden>{a.name.slice(0, 2).toUpperCase()}</span>
      <div style={{ minWidth: 0 }}>
        <Group gap={6}>
          <Text size="sm" fw={600}>{a.name}</Text>
          <span className={`${s.chip} ${a.status === 'active' ? s.chipOk : ''}`}>
            {a.status === 'active' ? (a.expiresAt ? t('webBotCenter.fx.expiresIn', { t: left ?? '0s' }) : t('webBotCenter.fx.permanent')) : t(`webBotCenter.fx.agentStatus.${a.status === 'expired' ? 'expired' : 'retired'}`)}
          </span>
        </Group>
        <Text size="xs" mt={2}><b>{t('webBotCenter.fx.responsibility')}:</b> {a.responsibility}</Text>
        <Text size="xs" c="dimmed"><b>{t('webBotCenter.fx.personality')}:</b> {a.personality}</Text>
      </div>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target><Button size="compact-xs" variant="subtle">⋯</Button></Menu.Target>
        <Menu.Dropdown>
          <Menu.Item onClick={() => upd.mutate({ status: 'active', expiresInMinutes: 60 })}>{t('webBotCenter.fx.extendHour')}</Menu.Item>
          <Menu.Item onClick={() => upd.mutate({ status: 'active', expiresInMinutes: 1440 })}>{t('webBotCenter.fx.extendDay')}</Menu.Item>
          <Menu.Item onClick={() => upd.mutate({ status: 'active', expiresInMinutes: null })}>{t('webBotCenter.fx.makePermanent')}</Menu.Item>
          <Menu.Item color="red" onClick={() => upd.mutate({ status: 'retired' })}>{t('webBotCenter.fx.retire')}</Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </div>
  );
}

const LIFETIMES = [
  { value: '60', key: 'hour' },
  { value: '480', key: 'workday' },
  { value: '1440', key: 'day' },
  { value: '10080', key: 'week' },
  { value: '0', key: 'forever' },
] as const;
const HUES = ['teal', 'terracotta', 'ochre', 'indigo', 'rose', 'moss'] as const;

function AgentModal({ threadId, opened, onClose }: { threadId: string; opened: boolean; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [responsibility, setResponsibility] = useState('');
  const [personality, setPersonality] = useState('');
  const [life, setLife] = useState('0');
  const [hue, setHue] = useState('teal');
  const add = useMutation({
    mutationFn: () => fx.post(`/threads/${encodeURIComponent(threadId)}/agents`, { name, responsibility, personality, hue, expiresInMinutes: Number(life) || null }),
    onSuccess: () => {
      setName(''); setResponsibility(''); setPersonality(''); setLife('0');
      qc.invalidateQueries({ queryKey: ['fx'] });
      onClose();
    },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={t('webBotCenter.fx.addAgent')} centered>
      <Stack gap="sm">
        <TextInput label={t('webBotCenter.fx.agentName')} placeholder={t('webBotCenter.fx.agentNameHint')} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={60} />
        <Textarea label={t('webBotCenter.fx.responsibility')} placeholder={t('webBotCenter.fx.responsibilityHint')} value={responsibility} onChange={(e) => setResponsibility(e.currentTarget.value)} autosize minRows={2} maxLength={1000} />
        <Textarea label={t('webBotCenter.fx.personality')} placeholder={t('webBotCenter.fx.personalityHint')} value={personality} onChange={(e) => setPersonality(e.currentTarget.value)} autosize minRows={2} maxLength={1000} />
        <Group grow>
          <Select label={t('webBotCenter.fx.lifetime')} value={life} onChange={(v) => setLife(v ?? '0')} data={LIFETIMES.map((l) => ({ value: l.value, label: t(`webBotCenter.fx.life.${l.key}`) }))} allowDeselect={false} />
          <Select label={t('webBotCenter.fx.colour')} value={hue} onChange={(v) => setHue(v ?? 'teal')} allowDeselect={false}
            data={HUES.map((h) => ({ value: h, label: t(`webBotCenter.fx.hue.${h}`) }))} />
        </Group>
        <Text size="xs" c="dimmed">{t('webBotCenter.fx.agentNextRun')}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('webBotCenter.fx.cancel')}</Button>
          <Button loading={add.isPending} disabled={!name.trim() || !responsibility.trim() || !personality.trim()} onClick={() => add.mutate()}>{t('webBotCenter.fx.addAgent')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export function NewThreadModal({ opened, onClose, onCreated, forkJobId, parentId }: { opened: boolean; onClose: () => void; onCreated: (id: string) => void; forkJobId?: string | null; parentId?: string | null }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const create = useMutation({
    mutationFn: () => fx.post<{ id: string }>('/threads', { text, title: title || undefined, forkJobId: forkJobId || undefined, parentId: parentId || undefined }),
    onSuccess: (r) => { setText(''); setTitle(''); qc.invalidateQueries({ queryKey: ['fx'] }); onCreated(r.id); },
    onError: (e) => notifications.show({ color: 'red', message: errText(e) || t('webBotCenter.failed') }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={forkJobId ? t('webBotCenter.fx.branchTitle') : t('webBotCenter.fx.newThread')} centered size="lg">
      <Stack gap="sm">
        {forkJobId ? <Text size="sm" c="dimmed">{t('webBotCenter.fx.branchHelp', { id: forkJobId })}</Text> : <Text size="sm" c="dimmed">{t('webBotCenter.fx.newThreadHelp')}</Text>}
        <TextInput label={t('webBotCenter.titleField')} placeholder={t('webBotCenter.fx.titleOptional')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} maxLength={200} />
        <Textarea label={t('webBotCenter.fx.whatToDo')} placeholder={t('webBotCenter.fx.whatToDoHint')} value={text} onChange={(e) => setText(e.currentTarget.value)} autosize minRows={4} maxLength={8000} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('webBotCenter.fx.cancel')}</Button>
          <Button loading={create.isPending} disabled={!text.trim()} onClick={() => create.mutate()}>{forkJobId ? t('webBotCenter.fx.startBranch') : t('webBotCenter.fx.startThread')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

