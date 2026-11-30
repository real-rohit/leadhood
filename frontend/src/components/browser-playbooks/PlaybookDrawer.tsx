'use client';

import { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  CopyButton,
  Drawer,
  Group,
  Image,
  Loader,
  Paper,
  PasswordInput,
  Select,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCheck, IconCircle, IconCircleDot, IconExternalLink, IconPlayerSkipForward, IconPlus, IconTrash } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/auth.store';
import { APP_MESSAGES, useT, type AppKey } from '@/i18n/app';
import {
  BrowserPlaybooksService,
  type PlaybookField,
  type PlaybookRunView,
  type PlaybookStepView,
} from '@/services/browser-playbooks.service';

type Member = { name: string; email: string; role: string };

/** i18n text for a server key, else the server's English. */
export function usePbText() {
  const { t } = useT();
  return (key: string, fallback: string) =>
    key in APP_MESSAGES ? t(key as AppKey) : fallback;
}

const STATUS_ICON = {
  done: <ThemeIcon color="green" radius="xl" size="sm"><IconCheck size={12} /></ThemeIcon>,
  current: <ThemeIcon color="blue" radius="xl" size="sm" variant="light"><IconCircleDot size={12} /></ThemeIcon>,
  todo: <ThemeIcon color="gray" radius="xl" size="sm" variant="light"><IconCircle size={12} /></ThemeIcon>,
  skipped: <ThemeIcon color="gray" radius="xl" size="sm" variant="light"><IconPlayerSkipForward size={12} /></ThemeIcon>,
} as const;

/**
 * One setup helper, step by step. Progress comes from the server's done-checks (it resumes on any
 * device); a person's keys are typed here and go straight to their save tool.
 */
export function PlaybookDrawer({ playbookKey, opened, onClose }: { playbookKey: string | null; opened: boolean; onClose: () => void }) {
  const { t } = useT();
  const tx = usePbText();
  const qc = useQueryClient();
  const router = useRouter();
  const { userProfile } = useAuthStore();
  const isOwner = userProfile?.role === 'owner' || !!userProfile?.isSuperAdmin;
  const [runId, setRunId] = useState<string | null>(null);
  const [input, setInput] = useState<Record<string, string>>({});
  const [pairNumber, setPairNumber] = useState('');
  const [members, setMembers] = useState<Member[]>([{ name: '', email: '', role: 'agent' }]);

  const start = useMutation({
    mutationFn: (key: string) => BrowserPlaybooksService.start(key),
    onSuccess: (v) => {
      setRunId(v.runId);
      qc.setQueryData(['browser-playbook-run', v.runId, ''], v);
    },
    onError: (e: Error) => notifications.show({ color: 'red', title: t('webBrowserPlaybooks.error'), message: e.message }),
  });

  useEffect(() => {
    if (opened && playbookKey) {
      setRunId(null);
      setInput({});
      start.mutate(playbookKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, playbookKey]);

  const run = useQuery({
    queryKey: ['browser-playbook-run', runId, pairNumber],
    queryFn: () => BrowserPlaybooksService.view(runId!, pairNumber || undefined),
    enabled: opened && !!runId,
    // Re-check while a person's step is open (QR scans, logins, payments); the QR changes every ~20 s.
    refetchInterval: (q) => {
      const v = q.state.data as PlaybookRunView | undefined;
      if (!v || v.status !== 'active') return false;
      const cur = v.steps.find((s) => s.id === v.currentStepId);
      if (cur?.humanOnly === 'scan_qr') return 5000;
      return cur && cur.kind !== 'action' ? 6000 : cur?.holds.some((h) => h.status === 'pending') ? 6000 : false;
    },
  });
  const view = run.data;

  const done = (v: PlaybookRunView) => {
    qc.setQueryData(['browser-playbook-run', v.runId, pairNumber], v);
    qc.invalidateQueries({ queryKey: ['browser-playbooks'] });
    if (v.lastError) notifications.show({ color: 'orange', title: t('webBrowserPlaybooks.error'), message: v.lastError });
  };
  const onErr = (e: Error) => notifications.show({ color: 'red', title: t('webBrowserPlaybooks.error'), message: e.message });

  const step = useMutation({
    mutationFn: (a: { stepId: string; op: 'run' | 'done' | 'skip'; input?: Record<string, unknown> }) =>
      BrowserPlaybooksService.step(runId!, a.stepId, a.op, a.input),
    onSuccess: (v) => {
      // Keys never stay in the form after a save.
      setInput((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !v.steps.some((s) => s.fields.some((f) => f.key === k && f.kind === 'secret')))));
      done(v);
    },
    onError: onErr,
  });
  const decide = useMutation({
    mutationFn: (a: { holdId: string; action: 'approve' | 'reject' }) => BrowserPlaybooksService.decide(runId!, a.holdId, a.action),
    onSuccess: done,
    onError: onErr,
  });
  const stop = useMutation({ mutationFn: () => BrowserPlaybooksService.stop(runId!), onSuccess: done, onError: onErr });

  const openLink = (link: string) => {
    if (link.startsWith('/')) {
      onClose();
      router.push(link);
    } else window.open(link, '_blank', 'noopener');
  };

  const stepInput = (s: PlaybookStepView) => {
    const out: Record<string, unknown> = {};
    for (const f of s.fields) {
      if (f.kind === 'members') out[f.key] = members.filter((m) => m.email.trim());
      else if (input[f.key]?.trim()) out[f.key] = input[f.key].trim();
    }
    return out;
  };

  const field = (f: PlaybookField) => {
    const common = { key: f.key, label: f.label, placeholder: f.placeholder ?? undefined, required: f.required, value: input[f.key] ?? '', onChange: (e: any) => setInput((p) => ({ ...p, [f.key]: typeof e === 'string' ? e : e?.currentTarget?.value ?? '' })) };
    if (f.kind === 'secret')
      return <PasswordInput {...common} autoComplete="off" description={t('webBrowserPlaybooks.secretNote')} />;
    if (f.kind === 'select')
      return <Select key={f.key} label={f.label} data={f.options ?? []} value={input[f.key] ?? null} onChange={(v) => setInput((p) => ({ ...p, [f.key]: v ?? '' }))} />;
    if (f.kind === 'members')
      return (
        <Stack key={f.key} gap={6}>
          {members.map((m, i) => (
            <Group key={i} gap={6} wrap="nowrap" align="flex-end">
              <TextInput size="xs" label={i === 0 ? t('webBrowserPlaybooks.members.name') : undefined} value={m.name} onChange={(e) => setMembers((l) => l.map((x, j) => (j === i ? { ...x, name: e.currentTarget.value } : x)))} style={{ flex: 1 }} />
              <TextInput size="xs" type="email" label={i === 0 ? t('webBrowserPlaybooks.members.email') : undefined} value={m.email} onChange={(e) => setMembers((l) => l.map((x, j) => (j === i ? { ...x, email: e.currentTarget.value } : x)))} style={{ flex: 1.4 }} />
              <Select size="xs" label={i === 0 ? t('webBrowserPlaybooks.members.role') : undefined} data={['agent', 'manager', 'admin']} value={m.role} onChange={(v) => setMembers((l) => l.map((x, j) => (j === i ? { ...x, role: v || 'agent' } : x)))} w={110} allowDeselect={false} />
              <ActionIcon variant="subtle" color="gray" onClick={() => setMembers((l) => (l.length > 1 ? l.filter((_, j) => j !== i) : l))} aria-label="remove"><IconTrash size={14} /></ActionIcon>
            </Group>
          ))}
          <Button size="xs" variant="subtle" leftSection={<IconPlus size={14} />} onClick={() => setMembers((l) => [...l, { name: '', email: '', role: 'agent' }])} w="fit-content">
            {t('webBrowserPlaybooks.members.add')}
          </Button>
        </Stack>
      );
    return <TextInput {...common} />;
  };

  const busy = step.isPending || decide.isPending;

  return (
    <Drawer opened={opened} onClose={onClose} position="right" size="lg" title={view ? tx(`webBrowserPlaybooks.pb.${view.key}.title`, view.title) : t('webBrowserPlaybooks.button')}>
      {!view ? (
        <Group justify="center" p="xl"><Loader size="sm" /></Group>
      ) : (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">{tx(`webBrowserPlaybooks.pb.${view.key}.summary`, view.summary)}</Text>
          <Group gap={6}>
            <Badge variant="light">{t(view.surface === 'phone' ? 'webBrowserPlaybooks.surface.phone' : 'webBrowserPlaybooks.surface.desktop')}</Badge>
            {view.guideOnly && <Badge variant="light" color="grape">{t('webBrowserPlaybooks.guideOnly')}</Badge>}
            <Badge variant="dot" color={view.status === 'done' ? 'green' : view.status === 'stopped' ? 'gray' : 'blue'}>{t(`webBrowserPlaybooks.status.${view.status}` as AppKey)}</Badge>
          </Group>

          {view.status === 'done' && <Alert color="green" icon={<IconCheck size={16} />}>{t('webBrowserPlaybooks.allDone')}</Alert>}
          {view.lastError && <Alert color="orange">{view.lastError}</Alert>}
          {view.browserTask && (
            <Alert color={view.browserTask.status === 'unavailable' ? 'gray' : 'blue'} title={t('webBrowserPlaybooks.browserTask')}>
              {view.browserTask.status === 'unavailable'
                ? t('webBrowserPlaybooks.browserTask.unavailable')
                : t('webBrowserPlaybooks.browserTask.status', { status: view.browserTask.status ?? '-' })}
            </Alert>
          )}

          {view.steps.map((s, i) => {
            const isCur = s.id === view.currentStepId && view.status === 'active';
            return (
              <Paper key={s.id} withBorder p="sm" radius="md" bg={isCur ? 'var(--mantine-color-blue-light)' : undefined}>
                <Group gap="xs" wrap="nowrap" align="flex-start">
                  {STATUS_ICON[s.status]}
                  <Stack gap={4} style={{ flex: 1 }}>
                    <Group gap={6}>
                      <Text fw={600} size="sm">{i + 1}. {tx(`webBrowserPlaybooks.step.${view.key}.${s.id}.title`, s.title)}</Text>
                      {s.optional && <Badge size="xs" variant="outline" color="gray">{t('webBrowserPlaybooks.step.optional')}</Badge>}
                      {s.approveEach && <Badge size="xs" color="orange" variant="light">{t('webBrowserPlaybooks.step.approveEach')}</Badge>}
                      {s.humanOnly && <Badge size="xs" color="yellow" variant="light">{t('webBrowserPlaybooks.yourTurn')}</Badge>}
                    </Group>
                    {(isCur || s.status === 'todo') && <Text size="xs" c="dimmed">{tx(`webBrowserPlaybooks.step.${view.key}.${s.id}.help`, s.help)}</Text>}
                    {isCur && s.humanOnly && <Text size="xs" fw={500}>{tx(`webBrowserPlaybooks.hand.${s.humanOnly}`, s.handOver ?? '')}</Text>}
                    {isCur && s.ownerHold && !isOwner && <Text size="xs" c="orange">{t('webBrowserPlaybooks.step.ownerHold')}</Text>}

                    {s.holds.length > 0 && (
                      <Stack gap={4} mt={4}>
                        {s.holds.some((h) => h.status === 'pending') && <Text size="xs" fw={600}>{t('webBrowserPlaybooks.holds.title')}</Text>}
                        {s.holds.map((h) => (
                          <Group key={h.holdId} gap={6} justify="space-between" wrap="nowrap">
                            <Text size="xs" style={{ flex: 1 }}>{h.label}{h.error ? `: ${h.error}` : ''}</Text>
                            {h.status === 'pending' && isOwner ? (
                              <Group gap={4}>
                                <Button size="compact-xs" color="green" loading={decide.isPending} onClick={() => decide.mutate({ holdId: h.holdId, action: 'approve' })}>{t('webBrowserPlaybooks.holds.approve')}</Button>
                                <Button size="compact-xs" variant="default" loading={decide.isPending} onClick={() => decide.mutate({ holdId: h.holdId, action: 'reject' })}>{t('webBrowserPlaybooks.holds.reject')}</Button>
                              </Group>
                            ) : (
                              <Badge size="xs" variant="light" color={h.status === 'executed' ? 'green' : h.status === 'pending' ? 'yellow' : 'red'}>
                                {tx(`webBrowserPlaybooks.holds.${h.status}`, h.status)}
                              </Badge>
                            )}
                          </Group>
                        ))}
                      </Stack>
                    )}

                    {isCur && (
                      <Stack gap={6} mt={4}>
                        {s.humanOnly === 'scan_qr' && view.display && (
                          <Stack gap={4} align="flex-start">
                            {view.display.image ? (
                              <Image src={view.display.image} alt="WhatsApp QR" w={220} h={220} fit="contain" />
                            ) : view.display.pairingCode ? (
                              <Text>{t('webBrowserPlaybooks.qr.pairing')}: <Text span fw={700} ff="monospace" size="lg">{view.display.pairingCode}</Text></Text>
                            ) : (
                              <Text size="xs" c="dimmed">{view.display.message || t('webBrowserPlaybooks.qr.waiting')}</Text>
                            )}
                            {view.display.expiresInSeconds ? <Text size="xs" c="dimmed">{t('webBrowserPlaybooks.qr.expires', { n: view.display.expiresInSeconds })}</Text> : null}
                          </Stack>
                        )}
                        {s.fields.map(field)}
                        <Group gap={6}>
                          {s.link && (
                            <Button size="xs" variant="light" leftSection={<IconExternalLink size={14} />} onClick={() => openLink(s.link!)}>
                              {t('webBrowserPlaybooks.open')}
                            </Button>
                          )}
                          {s.kind === 'action' && (
                            <Button size="xs" loading={busy} onClick={() => step.mutate({ stepId: s.id, op: 'run', input: stepInput(s) })}>
                              {s.savesSecret ? t('webBrowserPlaybooks.save') : t('webBrowserPlaybooks.run')}
                            </Button>
                          )}
                          {s.humanOnly === 'scan_qr' && s.fields.length > 0 && (
                            <Button size="xs" variant="default" disabled={!input.number?.trim()} onClick={() => setPairNumber(input.number.replace(/\D/g, ''))}>
                              {t('webBrowserPlaybooks.qr.getCode')}
                            </Button>
                          )}
                          {s.kind === 'browser' && view.browserTask?.status !== 'unavailable' && (
                            <Button size="xs" variant="light" loading={busy} onClick={() => step.mutate({ stepId: s.id, op: 'run' })}>
                              {t('webBrowserPlaybooks.browserTask.ask')}
                            </Button>
                          )}
                          {s.kind !== 'action' && (
                            <Button size="xs" variant="default" loading={busy} onClick={() => step.mutate({ stepId: s.id, op: 'done', input: stepInput(s) })}>
                              {t('webBrowserPlaybooks.didIt')}
                            </Button>
                          )}
                          {s.optional && (
                            <Button size="xs" variant="subtle" color="gray" loading={busy} onClick={() => step.mutate({ stepId: s.id, op: 'skip' })}>
                              {t('webBrowserPlaybooks.skip')}
                            </Button>
                          )}
                        </Group>
                      </Stack>
                    )}
                  </Stack>
                </Group>
              </Paper>
            );
          })}

          {!!view.collected.invited?.length && (
            <Paper withBorder p="sm" radius="md">
              <Text fw={600} size="sm" mb={4}>{t('webBrowserPlaybooks.invites')}</Text>
              {view.collected.invited.map((i) => (
                <Group key={i.email} gap={6} justify="space-between" wrap="nowrap">
                  <Text size="xs">{i.email} · {i.role}</Text>
                  {i.inviteUrl && (
                    <CopyButton value={i.inviteUrl}>
                      {({ copied, copy }) => <Button size="compact-xs" variant="light" onClick={copy}>{copied ? t('webBrowserPlaybooks.copied') : t('webBrowserPlaybooks.copy')}</Button>}
                    </CopyButton>
                  )}
                </Group>
              ))}
            </Paper>
          )}

          <Group justify="space-between" mt="xs">
            <Button size="xs" variant="subtle" onClick={() => run.refetch()} loading={run.isFetching}>{t('webBrowserPlaybooks.refresh')}</Button>
            {view.status === 'active' && (
              <Button size="xs" variant="subtle" color="red" onClick={() => stop.mutate()} loading={stop.isPending}>{t('webBrowserPlaybooks.stop')}</Button>
            )}
          </Group>
        </Stack>
      )}
    </Drawer>
  );
}
