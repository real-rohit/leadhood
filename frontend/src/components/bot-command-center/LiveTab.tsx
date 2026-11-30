'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Badge, Chip, Drawer, Group, Loader, Modal, ScrollArea, Stack, Switch, Table, Tabs, Text, TextInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { MudFace, moodOf, type BotMood } from './MudFace';
import { fmtTime, fmtUsd, fmtWhen, get, type Employee, type FeedEvent, type MemoryRow, type RunDetail } from './api';
import s from './bcc.module.css';

const KIND_ICON: Record<FeedEvent['kind'], string> = {
  ai_call: '✦',
  tool_call: '⚙',
  run: '▶',
  chat: '✉',
  sales_bot: '☏',
  thread: '❖',
  watchdog: '⛨',
};
const KINDS: FeedEvent['kind'][] = ['ai_call', 'tool_call', 'run', 'chat', 'sales_bot', 'thread', 'watchdog'];

/** The time now, refreshed every few seconds (render stays pure). */
export function useNow(everyMs = 5000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

export function useMoods(employees: Employee[], feed: FeedEvent[], now: number): Map<string, BotMood> {
  return useMemo(() => {
    const since = now - 25_000;
    const recent = new Map<string, string[]>();
    for (const e of feed) {
      if (!e.employeeId || new Date(e.at).getTime() < since) continue;
      recent.set(e.employeeId, [...(recent.get(e.employeeId) ?? []), e.kind]);
    }
    return new Map(employees.map((e) => [e.id, moodOf({ ...e, recentKinds: recent.get(e.id) })]));
  }, [employees, feed, now]);
}

export function LiveTab({ employees, feed, moods, onOpenRun, paused, setPaused }: { employees: Employee[]; feed: FeedEvent[]; moods: Map<string, BotMood>; onOpenRun: (id: string) => void; paused: boolean; setPaused: (v: boolean) => void }) {
  const { t } = useT();
  const [kinds, setKinds] = useState<string[]>(KINDS);
  const [q, setQ] = useState('');
  const [bot, setBot] = useState<Employee | null>(null);
  const [orgFilter, setOrgFilter] = useState<string | null>(null);
  const orgs = useMemo(() => [...new Map(employees.map((e) => [e.organizationId, e.organizationName])).entries()], [employees]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return feed
      .filter((e) => kinds.includes(e.kind))
      .filter((e) => !orgFilter || e.organizationId === orgFilter)
      .filter((e) => !needle || `${e.title} ${e.detail ?? ''} ${e.employeeName ?? ''} ${e.model ?? ''}`.toLowerCase().includes(needle))
      .slice(-300)
      .reverse();
  }, [feed, kinds, q, orgFilter]);
  const bots = employees.filter((e) => !orgFilter || e.organizationId === orgFilter);

  return (
    <div className={s.liveLayout}>
      <div className={s.tablet}>
        <Group justify="space-between" mb="xs" wrap="wrap">
          <div className={s.tabletTitle}>{t('webBotCenter.bots')}</div>
          <Group gap={6} wrap="wrap">
            <Chip size="xs" checked={!orgFilter} onChange={() => setOrgFilter(null)} variant="filled">
              {t('webBotCenter.allWorkspaces')}
            </Chip>
            {orgs.map(([id, name]) => (
              <Chip key={id} size="xs" checked={orgFilter === id} onChange={() => setOrgFilter(orgFilter === id ? null : id)} variant="filled">
                {name}
              </Chip>
            ))}
          </Group>
        </Group>
        {bots.length === 0 ? <Text size="sm" c="dimmed">{t('webBotCenter.noBots')}</Text> : null}
        <div className={s.botGrid}>
          {bots.map((e) => {
            const mood = moods.get(e.id) ?? 'idle';
            return (
              <button key={e.id} type="button" className={s.botCard} onClick={() => setBot(e)} aria-label={e.name}>
                <MudFace mood={mood} hue={(e.avatar?.color as string) || e.id} size={84} title={t(`webBotCenter.mood.${mood}`)} />
                <div className={s.botName}>{e.name}</div>
                <div className={s.botOrg}>{e.organizationName}</div>
                <span className={s.moodChip}>{t(`webBotCenter.mood.${mood}`)}</span>
                <Text size="xs" mt={6} c="dimmed">
                  {t('webBotCenter.botLine', { runs: e.runs24h, usd: fmtUsd(e.spend24hUsd) })}
                </Text>
                {e.stuckTasks || e.pendingHolds ? (
                  <Group gap={4} justify="center" mt={4}>
                    {e.stuckTasks ? <Badge size="xs" color="red" variant="light">{t('webBotCenter.stuckN', { n: e.stuckTasks })}</Badge> : null}
                    {e.pendingHolds ? <Badge size="xs" color="yellow" variant="light">{t('webBotCenter.holdsN', { n: e.pendingHolds })}</Badge> : null}
                  </Group>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className={s.tablet}>
        <Group justify="space-between" mb="xs" wrap="nowrap">
          <div className={s.tabletTitle}>{t('webBotCenter.river')}</div>
          <Switch size="sm" checked={!paused} onChange={(ev) => setPaused(!ev.currentTarget.checked)} label={paused ? t('webBotCenter.paused') : t('webBotCenter.flowing')} />
        </Group>
        <Group gap={6} mb={8} wrap="wrap">
          {KINDS.map((k) => (
            <Chip key={k} size="xs" checked={kinds.includes(k)} onChange={() => setKinds(kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k])}>
              {KIND_ICON[k]} {t(`webBotCenter.kind.${k}`)}
            </Chip>
          ))}
        </Group>
        <TextInput className={s.input} size="xs" mb={8} placeholder={t('webBotCenter.searchRiver')} value={q} onChange={(e) => setQ(e.currentTarget.value)} />
        <div className={s.river} aria-live="polite">
          {shown.length === 0 ? <Text size="sm" c="dimmed">{t('webBotCenter.riverEmpty')}</Text> : null}
          {shown.map((e) => (
            <button key={e.id} type="button" className={`${s.event} ${s[`k_${e.kind}`]}`} onClick={() => e.runId && onOpenRun(e.runId)}>
              <span className={s.eventIcon} aria-hidden>{KIND_ICON[e.kind]}</span>
              <span>
                <div className={s.eventTitle}>
                  {e.employeeName ? `${e.employeeName} · ` : ''}
                  {e.title}
                  {e.status ? <Badge ml={6} size="xs" variant="outline" color={e.status === 'failed' || e.status === 'gave_up' ? 'red' : e.status === 'done' || e.status === 'recovered' ? 'green' : 'gray'}>{e.status}</Badge> : null}
                </div>
                {e.detail ? <div className={s.eventDetail}>{e.detail}</div> : null}
                {e.model ? (
                  <div className={`${s.eventDetail} ${s.mono}`}>
                    {e.model} · {t('webBotCenter.tokensN', { n: e.tokens ?? 0 })}
                    {e.credits ? ` · ${t('webBotCenter.creditsN', { n: e.credits.toFixed(2) })}` : ''}
                    {e.usd ? ` · ${fmtUsd(e.usd)}` : ''}
                    {e.latencyMs ? ` · ${(e.latencyMs / 1000).toFixed(1)}s` : ''}
                  </div>
                ) : null}
              </span>
              <span className={s.eventMeta}>{fmtTime(e.at)}</span>
            </button>
          ))}
        </div>
      </div>

      <BotDrawer bot={bot} mood={bot ? moods.get(bot.id) ?? 'idle' : 'idle'} onClose={() => setBot(null)} onOpenRun={onOpenRun} />
    </div>
  );
}

function BotDrawer({ bot, mood, onClose, onOpenRun }: { bot: Employee | null; mood: BotMood; onClose: () => void; onOpenRun: (id: string) => void }) {
  const { t } = useT();
  const memory = useQuery({ queryKey: ['bcc', 'memory', bot?.id], queryFn: () => get<MemoryRow[]>(`/employees/${bot!.id}/memory`), enabled: !!bot });
  const runs = useQuery({ queryKey: ['bcc', 'runs', bot?.id], queryFn: () => get<Array<{ id: string; status: string; trigger: string; dutyKind: string; costUsd: number; tokensUsed: number; startedAt: string; error: string | null }>>(`/employees/${bot!.id}/runs`), enabled: !!bot, refetchInterval: 15_000 });
  const layers = useMemo(() => {
    const m = new Map<string, MemoryRow[]>();
    for (const r of memory.data ?? []) m.set(r.layer, [...(m.get(r.layer) ?? []), r]);
    return [...m.entries()];
  }, [memory.data]);
  return (
    <Drawer opened={!!bot} onClose={onClose} position="right" size="lg" title={bot?.name} scrollAreaComponent={ScrollArea.Autosize}>
      {bot ? (
        <Stack gap="md">
          <Group wrap="nowrap" align="center">
            <MudFace mood={mood} hue={(bot.avatar?.color as string) || bot.id} size={110} />
            <Stack gap={2}>
              <Text fw={700}>{bot.title || bot.preset || bot.template || ''}</Text>
              <Text size="sm" c="dimmed">{bot.organizationName}</Text>
              <Group gap={6}>
                <Badge variant="light">{t(`webBotCenter.mood.${mood}`)}</Badge>
                <Badge variant="outline">{bot.phase}</Badge>
                <Badge variant="outline">{t('webBotCenter.budgetDay', { usd: fmtUsd(bot.dailyBudgetUsd) })}</Badge>
              </Group>
            </Stack>
          </Group>
          <Tabs defaultValue="personality">
            <Tabs.List>
              <Tabs.Tab value="personality">{t('webBotCenter.personality')}</Tabs.Tab>
              <Tabs.Tab value="memory">{t('webBotCenter.memoryN', { n: bot.memoryCount })}</Tabs.Tab>
              <Tabs.Tab value="runs">{t('webBotCenter.runs')}</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="personality" pt="sm">
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{bot.personality || t('webBotCenter.noPersonality')}</Text>
              {bot.duties?.length ? (
                <Stack gap={4} mt="md">
                  <Text fw={600} size="sm">{t('webBotCenter.duties')}</Text>
                  {bot.duties.map((d) => (
                    <Text key={d.id} size="sm" c={d.on ? undefined : 'dimmed'}>
                      {d.at} · {d.days.join(', ')} · {d.kind}{d.text ? `: ${d.text}` : ''}
                    </Text>
                  ))}
                </Stack>
              ) : null}
            </Tabs.Panel>
            <Tabs.Panel value="memory" pt="sm">
              {memory.isLoading ? <Loader size="sm" /> : null}
              {!memory.isLoading && !layers.length ? <Text size="sm" c="dimmed">{t('webBotCenter.noMemory')}</Text> : null}
              {layers.map(([layer, rows]) => (
                <Stack key={layer} gap={4} mb="md">
                  <Text fw={700} size="sm" tt="uppercase">{layer}</Text>
                  {rows.map((r) => (
                    <div key={r.id} className={s.note}>
                      <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{r.text}</Text>
                      <Text size="xs" c="dimmed">
                        {r.provenance} · v{r.version} · {r.trusted ? t('webBotCenter.trusted') : t('webBotCenter.notTrusted')} · {fmtWhen(r.updatedAt)}
                      </Text>
                    </div>
                  ))}
                </Stack>
              ))}
            </Tabs.Panel>
            <Tabs.Panel value="runs" pt="sm">
              <Table striped highlightOnHover>
                <Table.Tbody>
                  {(runs.data ?? []).map((r) => (
                    <Table.Tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => onOpenRun(r.id)}>
                      <Table.Td>{fmtWhen(r.startedAt)}</Table.Td>
                      <Table.Td>{r.trigger} · {r.dutyKind}</Table.Td>
                      <Table.Td><Badge size="xs" color={r.status === 'failed' ? 'red' : r.status === 'done' ? 'green' : 'gray'}>{r.status}</Badge></Table.Td>
                      <Table.Td>{fmtUsd(r.costUsd)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Tabs.Panel>
          </Tabs>
        </Stack>
      ) : null}
    </Drawer>
  );
}

export function RunModal({ runId, onClose }: { runId: string | null; onClose: () => void }) {
  const { t } = useT();
  const q = useQuery({ queryKey: ['bcc', 'run', runId], queryFn: () => get<RunDetail>(`/runs/${runId}`), enabled: !!runId, refetchInterval: (query) => (query.state.data && ['done', 'failed', 'budget', 'stopped'].includes(query.state.data.run.status) ? false : 3000) });
  const d = q.data;
  return (
    <Modal opened={!!runId} onClose={onClose} size="xl" title={d ? `${d.employeeName} · ${d.run.dutyKind}` : t('webBotCenter.run')} scrollAreaComponent={ScrollArea.Autosize}>
      {q.isLoading || !d ? (
        <Loader />
      ) : (
        <Stack gap="md">
          <Group gap={6} wrap="wrap">
            <Badge color={d.run.status === 'failed' ? 'red' : d.run.status === 'done' ? 'green' : 'blue'}>{d.run.status}</Badge>
            <Badge variant="outline">{d.run.trigger}</Badge>
            <Badge variant="outline">{t('webBotCenter.tokensN', { n: d.run.tokensUsed })}</Badge>
            <Badge variant="outline">{fmtUsd(d.run.costUsd)}</Badge>
            <Badge variant="outline">{t('webBotCenter.stepsN', { n: d.run.stepsUsed })}</Badge>
            {d.run.resumeCount ? <Badge variant="outline" color="yellow">{t('webBotCenter.resumedN', { n: d.run.resumeCount })}</Badge> : null}
          </Group>
          {d.run.error ? <Text c="red" size="sm">{d.run.error}</Text> : null}
          {d.run.instruction ? (
            <div>
              <Text fw={700} size="sm">{t('webBotCenter.asked')}</Text>
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} lineClamp={12}>{d.run.instruction}</Text>
            </div>
          ) : null}
          <div>
            <Text fw={700} size="sm" mb={4}>{t('webBotCenter.thinking')}</Text>
            <Stack gap={6}>
              {d.transcript.filter((m) => m.role !== 'system').map((m, i) => (
                <div key={i} className={s.note}>
                  <Text size="xs" c="dimmed" tt="uppercase">{m.role}{m.tool ? ` · ${m.tool}` : ''}{m.tools.length ? ` → ${m.tools.join(', ')}` : ''}</Text>
                  {m.text ? <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} className={m.role === 'tool' ? s.mono : undefined} lineClamp={m.role === 'tool' ? 6 : undefined}>{m.text}</Text> : null}
                </div>
              ))}
            </Stack>
          </div>
          <div>
            <Text fw={700} size="sm" mb={4}>{t('webBotCenter.toolCalls')}</Text>
            <Table striped>
              <Table.Tbody>
                {d.steps.map((st) => (
                  <Table.Tr key={st.id}>
                    <Table.Td className={s.mono}>{st.stepNo}.{st.callIdx}</Table.Td>
                    <Table.Td className={s.mono}>{st.tool}</Table.Td>
                    <Table.Td><Badge size="xs" color={st.status === 'done' ? 'green' : st.status === 'failed' ? 'red' : 'gray'}>{st.status}</Badge></Table.Td>
                    <Table.Td className={s.mono} style={{ maxWidth: 320, wordBreak: 'break-word' }}>{st.error || st.args}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </div>
          <div>
            <Text fw={700} size="sm" mb={4}>{t('webBotCenter.modelCalls')}</Text>
            <Table striped>
              <Table.Tbody>
                {d.calls.map((c) => (
                  <Table.Tr key={c.id}>
                    <Table.Td>{fmtTime(c.at)}</Table.Td>
                    <Table.Td className={s.mono}>{c.model}</Table.Td>
                    <Table.Td>{t('webBotCenter.tokensN', { n: c.tokens })}</Table.Td>
                    <Table.Td>{fmtUsd(c.usd)}</Table.Td>
                    <Table.Td>{(c.latencyMs / 1000).toFixed(1)}s</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </div>
        </Stack>
      )}
    </Modal>
  );
}
