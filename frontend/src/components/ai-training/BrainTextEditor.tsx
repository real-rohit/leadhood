'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  List,
  Loader,
  NumberInput,
  Paper,
  SegmentedControl,
  Stack,
  Tabs,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { LEARNING_QUERY_KEY, LearningApi, type BrainDiff, type BrainText } from './learning-api';

const KEY = [...LEARNING_QUERY_KEY, 'briefing'] as const;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const tokens = (t: string) => Math.ceil(t.length / 4);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * F5: edit the new reply AI's own text directly — briefing, handbook topics (add / remove / reorder),
 * business facts, hard-limit summary, team contacts — with a diff against the live version. Every save is
 * a new AI version (draft, shadow or live; change summary required); test a version, make it live at a
 * share of chats, roll back in one tap; the history shows who changed what.
 */
export function BrainTextEditor() {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: LearningApi.briefing, retry: false });
  const [draft, setDraft] = useState<BrainText | null>(null);
  const [summary, setSummary] = useState('');
  const [mode, setMode] = useState<'draft' | 'shadow' | 'live'>('draft');
  const [percent, setPercent] = useState(100);
  const [check, setCheck] = useState<{ warnings: string[]; diff: BrainDiff; briefingTokens: number } | null>(null);
  const [testLimit, setTestLimit] = useState(12);
  const [testBudget, setTestBudget] = useState(2);
  const [testEstimate, setTestEstimate] = useState<number | null>(null);
  const [livePct, setLivePct] = useState(100);

  const live = q.data?.live ?? null;
  useEffect(() => {
    if (live && !draft)
      setDraft({ briefing: live.briefing, handbook: live.handbook, businessFacts: live.businessFacts, hardPolicySummary: live.hardPolicySummary, teamContacts: live.teamContacts });
  }, [live, draft]);
  const dirty = useMemo(
    () => !!live && !!draft && (['briefing', 'handbook', 'businessFacts', 'hardPolicySummary', 'teamContacts'] as const).some((k) => !same(draft[k], live[k])),
    [draft, live],
  );
  useEffect(() => setCheck(null), [draft]);

  const refresh = () => qc.invalidateQueries({ queryKey: LEARNING_QUERY_KEY });
  const fail = (title: string) => (e: unknown) => notifications.show({ color: 'danger', title, message: errText(e) });
  const preview = useMutation({ mutationFn: () => LearningApi.briefingPreview(draft!), onSuccess: setCheck, onError: fail(t('webBrainEditor.checkFailed')) });
  const save = useMutation({
    mutationFn: () => LearningApi.briefingSave({ ...draft!, changeSummary: summary.trim(), mode, rolloutPercent: mode === 'live' ? percent : undefined }),
    onSuccess: (r) => {
      notifications.show({ color: 'success', message: t('webBrainEditor.saved', { n: r.versionNo }) });
      setSummary('');
      setDraft(null);
      refresh();
    },
    onError: fail(t('webBrainEditor.saveFailed')),
  });
  const test = useMutation({
    mutationFn: (estimateOnly: boolean) => LearningApi.briefingTest(q.data!.pending!.versionId, { limit: testLimit, budgetUsd: testBudget, estimateOnly }),
    onSuccess: (r, estimateOnly) => {
      if (estimateOnly) setTestEstimate(r.estimate.totalUsd);
      else {
        notifications.show({ color: 'success', message: t('webBrainEditor.testStarted', { n: r.scenarios }) });
        refresh();
      }
    },
    onError: fail(t('webBrainEditor.testFailed')),
  });
  const goLive = useMutation({
    mutationFn: () => LearningApi.briefingGoLive(q.data!.pending!.versionId, livePct),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webBrainEditor.wentLive') });
      setDraft(null);
      refresh();
    },
    onError: fail(t('webBrainEditor.saveFailed')),
  });
  const rollback = useMutation({
    mutationFn: (id: string) => LearningApi.briefingRollback(id),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webBrainEditor.rolledBack') });
      setDraft(null);
      refresh();
    },
    onError: fail(t('webBrainEditor.saveFailed')),
  });

  if (q.isLoading) return <Loader size="sm" />;
  if (q.isError) return <Alert color="danger" variant="light">{errText(q.error)}</Alert>;
  const s = q.data!;
  if (!live || !draft) return <Text size="sm" c="dimmed">{t('webBrainEditor.nothing')}</Text>;
  const ro = !s.canEdit;
  const set = (p: Partial<BrainText>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const topics = draft.handbook;
  const moveTopic = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= topics.length) return;
    const next = [...topics];
    [next[i], next[j]] = [next[j], next[i]];
    set({ handbook: next });
  };
  const bt = tokens(draft.briefing);
  const liveOnly = s.history.filter((h) => h.status !== 'draft');
  const liveNo = live.versionNo;

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {live.versionId ? t('webBrainEditor.editingLive', { n: liveNo, percent: live.rolloutPercent }) : t('webBrainEditor.editingSetup')}
      </Text>

      <Tabs defaultValue="briefing" variant="outline">
        <Tabs.List>
          <Tabs.Tab value="briefing">{t('webBrainEditor.tabBriefing')}</Tabs.Tab>
          <Tabs.Tab value="handbook">{t('webBrainEditor.tabHandbook', { n: topics.length })}</Tabs.Tab>
          <Tabs.Tab value="facts">{t('webBrainEditor.tabFacts', { n: draft.businessFacts.length })}</Tabs.Tab>
          <Tabs.Tab value="limits">{t('webBrainEditor.tabLimits')}</Tabs.Tab>
          <Tabs.Tab value="contacts">{t('webBrainEditor.tabContacts', { n: draft.teamContacts.length })}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="briefing" pt="sm">
          <Textarea
            autosize
            minRows={10}
            maxRows={30}
            value={draft.briefing}
            readOnly={ro}
            onChange={(e) => set({ briefing: e.currentTarget.value })}
            description={t('webBrainEditor.tokens', { n: bt, max: s.limits.briefingMaxTokens })}
            error={bt > s.limits.briefingMaxTokens ? t('webBrainEditor.tooLong') : undefined}
          />
        </Tabs.Panel>
        <Tabs.Panel value="handbook" pt="sm">
          <Stack gap="sm">
            {topics.map((tp, i) => (
              <Paper key={i} withBorder p="sm" radius="sm">
                <Group gap="xs" align="flex-end" wrap="nowrap">
                  <TextInput size="xs" style={{ flex: 1 }} label={t('webBrainEditor.topicName')} value={tp.topic} readOnly={ro} onChange={(e) => { const v = e.currentTarget.value; set({ handbook: topics.map((x, j) => (j === i ? { ...x, topic: v } : x)) }); }} />
                  <TextInput size="xs" style={{ flex: 2 }} label={t('webBrainEditor.topicTitle')} value={tp.title} readOnly={ro} onChange={(e) => { const v = e.currentTarget.value; set({ handbook: topics.map((x, j) => (j === i ? { ...x, title: v } : x)) }); }} />
                  {!ro ? (
                    <Group gap={2} wrap="nowrap">
                      <ActionIcon variant="subtle" aria-label={t('webBrainEditor.up')} onClick={() => moveTopic(i, -1)} disabled={i === 0}><IconArrowUp size={14} /></ActionIcon>
                      <ActionIcon variant="subtle" aria-label={t('webBrainEditor.down')} onClick={() => moveTopic(i, 1)} disabled={i === topics.length - 1}><IconArrowDown size={14} /></ActionIcon>
                      <ActionIcon variant="subtle" color="danger" aria-label={t('webBrainEditor.remove')} onClick={() => set({ handbook: topics.filter((_, j) => j !== i) })}><IconTrash size={14} /></ActionIcon>
                    </Group>
                  ) : null}
                </Group>
                <Textarea mt="xs" size="xs" autosize minRows={3} value={tp.body} readOnly={ro} onChange={(e) => { const v = e.currentTarget.value; set({ handbook: topics.map((x, j) => (j === i ? { ...x, body: v } : x)) }); }} />
              </Paper>
            ))}
            {!ro && topics.length < s.limits.topicsMax ? (
              <Button variant="default" size="xs" leftSection={<IconPlus size={14} />} onClick={() => set({ handbook: [...topics, { topic: '', title: '', body: '' }] })}>
                {t('webBrainEditor.addTopic')}
              </Button>
            ) : null}
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="facts" pt="sm">
          <Stack gap="xs">
            {draft.businessFacts.map((f, i) => (
              <Group key={i} gap="xs" wrap="nowrap" align="flex-start">
                <TextInput size="xs" w={180} value={f.key} readOnly={ro} placeholder={t('webBrainEditor.factKey')} onChange={(e) => { const v = e.currentTarget.value; set({ businessFacts: draft.businessFacts.map((x, j) => (j === i ? { ...x, key: v } : x)) }); }} />
                <Textarea size="xs" style={{ flex: 1 }} autosize minRows={1} value={f.value} readOnly={ro} onChange={(e) => { const v = e.currentTarget.value; set({ businessFacts: draft.businessFacts.map((x, j) => (j === i ? { ...x, value: v } : x)) }); }} />
                {!ro ? <ActionIcon variant="subtle" color="danger" aria-label={t('webBrainEditor.remove')} onClick={() => set({ businessFacts: draft.businessFacts.filter((_, j) => j !== i) })}><IconTrash size={14} /></ActionIcon> : null}
              </Group>
            ))}
            {!ro ? <Button variant="default" size="xs" leftSection={<IconPlus size={14} />} onClick={() => set({ businessFacts: [...draft.businessFacts, { key: '', value: '' }] })}>{t('webBrainEditor.addFact')}</Button> : null}
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="limits" pt="sm">
          <Textarea autosize minRows={6} value={draft.hardPolicySummary} readOnly={ro} description={t('webBrainEditor.limitsHelp')} onChange={(e) => set({ hardPolicySummary: e.currentTarget.value })} />
        </Tabs.Panel>
        <Tabs.Panel value="contacts" pt="sm">
          <Stack gap="xs">
            {draft.teamContacts.map((c, i) => (
              <Group key={i} gap="xs" wrap="nowrap">
                <TextInput size="xs" style={{ flex: 1 }} placeholder={t('webBrainEditor.contactName')} value={c.name} readOnly={ro} onChange={(e) => { const v = e.currentTarget.value; set({ teamContacts: draft.teamContacts.map((x, j) => (j === i ? { ...x, name: v } : x)) }); }} />
                <TextInput size="xs" w={170} placeholder="+91…" value={c.phone} readOnly={ro} onChange={(e) => { const v = e.currentTarget.value; set({ teamContacts: draft.teamContacts.map((x, j) => (j === i ? { ...x, phone: v } : x)) }); }} />
                <TextInput size="xs" w={150} placeholder={t('webBrainEditor.contactRole')} value={c.role ?? ''} readOnly={ro} onChange={(e) => { const v = e.currentTarget.value; set({ teamContacts: draft.teamContacts.map((x, j) => (j === i ? { ...x, role: v } : x)) }); }} />
                {!ro ? <ActionIcon variant="subtle" color="danger" aria-label={t('webBrainEditor.remove')} onClick={() => set({ teamContacts: draft.teamContacts.filter((_, j) => j !== i) })}><IconTrash size={14} /></ActionIcon> : null}
              </Group>
            ))}
            {!ro ? <Button variant="default" size="xs" leftSection={<IconPlus size={14} />} onClick={() => set({ teamContacts: [...draft.teamContacts, { name: '', phone: '' }] })}>{t('webBrainEditor.addContact')}</Button> : null}
          </Stack>
        </Tabs.Panel>
      </Tabs>

      {!ro && dirty ? (
        <Paper withBorder p="md" radius="sm">
          <Stack gap="sm">
            <Group justify="space-between">
              <Text fw={600} size="sm">{t('webBrainEditor.yourChange')}</Text>
              <Group gap="xs">
                <Button size="xs" variant="subtle" onClick={() => setDraft(null)}>{t('webBrainEditor.discard')}</Button>
                <Button size="xs" variant="default" loading={preview.isPending} onClick={() => preview.mutate()}>{t('webBrainEditor.check')}</Button>
              </Group>
            </Group>
            {check ? <DiffSummary diff={check.diff} /> : null}
            {check?.warnings.length ? (
              <Alert color="warning" variant="light" title={t('webBrainEditor.warnings')}>
                <List size="sm">{check.warnings.map((w) => <List.Item key={w}>{w}</List.Item>)}</List>
              </Alert>
            ) : null}
            <TextInput label={t('webBrainEditor.summary')} placeholder={t('webBrainEditor.summaryPlaceholder')} value={summary} onChange={(e) => setSummary(e.currentTarget.value)} required />
            <Group align="flex-end">
              <SegmentedControl
                value={mode}
                onChange={(v) => setMode(v as typeof mode)}
                data={[
                  { value: 'draft', label: t('webBrainEditor.asDraft') },
                  { value: 'shadow', label: t('webBrainV3.modeShadow'), disabled: !s.canGoLive },
                  { value: 'live', label: t('webBrainV3.modeLive'), disabled: !s.canGoLive },
                ]}
              />
              {mode === 'live' ? <NumberInput w={140} min={1} max={100} suffix="%" label={t('webBrainV3.rollout')} value={percent} onChange={(v) => setPercent(Math.max(1, Math.min(100, Number(v) || 1)))} /> : null}
            </Group>
            {!s.canGoLive ? <Text size="xs" c="dimmed">{t('webBrainEditor.ownerOnly')}</Text> : null}
            <Group justify="flex-end">
              <Button
                loading={save.isPending}
                disabled={summary.trim().length < 5 || !check}
                onClick={() => (mode !== 'live' || window.confirm(t('webBrainV3.liveConfirm'))) && save.mutate()}
              >
                {t('webBrainEditor.save')}
              </Button>
            </Group>
            {!check ? <Text size="xs" c="dimmed">{t('webBrainEditor.checkFirst')}</Text> : null}
          </Stack>
        </Paper>
      ) : null}

      {s.pending ? (
        <Paper withBorder p="md" radius="sm">
          <Stack gap="sm">
            <Group gap="xs">
              <Text fw={600} size="sm">{t('webBrainEditor.pending', { n: s.pending.versionNo })}</Text>
              <Badge variant="light">{s.pending.status}</Badge>
            </Group>
            {s.pending.changeSummary ? <Text size="sm">{s.pending.changeSummary}</Text> : null}
            {s.pending.diff ? <DiffSummary diff={s.pending.diff} /> : null}
            {s.canEdit ? (
              <Group align="flex-end">
                <NumberInput w={130} size="xs" min={4} max={40} label={t('webBrainEditor.testChats')} value={testLimit} onChange={(v) => { setTestLimit(Number(v) || 12); setTestEstimate(null); }} />
                <NumberInput w={130} size="xs" min={0.5} max={25} step={0.5} decimalScale={2} prefix="$" label={t('webBrainEditor.testCap')} value={testBudget} onChange={(v) => { setTestBudget(Number(v) || 2); setTestEstimate(null); }} />
                {testEstimate == null ? (
                  <Button size="xs" variant="default" loading={test.isPending} onClick={() => test.mutate(true)}>{t('webBrainEditor.estimate')}</Button>
                ) : (
                  <Button size="xs" variant="default" loading={test.isPending} disabled={testEstimate > testBudget} onClick={() => test.mutate(false)}>
                    {t('webBrainEditor.runTest', { usd: testEstimate.toFixed(2) })}
                  </Button>
                )}
              </Group>
            ) : null}
            <Text size="xs" c="dimmed">{t('webBrainEditor.testNote')}</Text>
            {s.pending.evaluationId ? <Text size="xs">{t('webBrainEditor.testRun', { id: s.pending.evaluationId.slice(0, 8) })}</Text> : null}
            {s.canGoLive ? (
              <Group align="flex-end" justify="flex-end">
                <NumberInput w={140} size="xs" min={1} max={100} suffix="%" label={t('webBrainV3.rollout')} value={livePct} onChange={(v) => setLivePct(Math.max(1, Math.min(100, Number(v) || 1)))} />
                <Button size="xs" loading={goLive.isPending} onClick={() => window.confirm(t('webBrainV3.liveConfirm')) && goLive.mutate()}>{t('webBrainEditor.goLive')}</Button>
              </Group>
            ) : null}
          </Stack>
        </Paper>
      ) : null}

      <Stack gap={6}>
        <Text fw={600} size="sm">{t('webBrainEditor.history')}</Text>
        {liveOnly.slice(0, 12).map((h) => (
          <Group key={h.versionId} justify="space-between" wrap="nowrap" gap="xs">
            <Stack gap={0} style={{ minWidth: 0 }}>
              <Group gap={6}>
                <Text size="sm" fw={600}>v{h.versionNo}</Text>
                <Badge size="xs" variant={h.status === 'live' ? 'filled' : 'light'} color={h.status === 'live' ? 'success' : 'neutral'}>{h.status}{h.status === 'live' && h.rolloutPercent < 100 ? ` ${h.rolloutPercent}%` : ''}</Badge>
                {h.evalScore != null ? <Badge size="xs" variant="outline">{t('webBrainEditor.score', { n: Math.round(h.evalScore) })}</Badge> : null}
              </Group>
              <Text size="xs" c="dimmed" lineClamp={1}>
                {h.changeSummary ?? ''} · {h.authorName ?? h.authorKind} · {new Date(h.createdAt).toLocaleDateString()}
              </Text>
            </Stack>
            {s.canGoLive && h.status === 'retired' && h.versionNo < liveNo ? (
              <Button size="compact-xs" variant="subtle" loading={rollback.isPending} onClick={() => window.confirm(t('webBrainEditor.rollbackConfirm', { n: h.versionNo })) && rollback.mutate(h.versionId)}>
                {t('webBrainEditor.rollback')}
              </Button>
            ) : null}
          </Group>
        ))}
      </Stack>
    </Stack>
  );
}

function DiffSummary({ diff }: { diff: BrainDiff }) {
  const { t } = useT();
  const parts: string[] = [];
  if (diff.briefingChanged) parts.push(t('webBrainEditor.diffBriefing', { added: diff.briefing.addedLines, removed: diff.briefing.removedLines }));
  const h = diff.handbook;
  if (h.added.length + h.changed.length + h.removed.length)
    parts.push(t('webBrainEditor.diffHandbook', { added: h.added.length, changed: h.changed.length, removed: h.removed.length }));
  const f = diff.facts;
  if (f.added.length + f.changed.length + f.removed.length)
    parts.push(t('webBrainEditor.diffFacts', { added: f.added.length, changed: f.changed.length, removed: f.removed.length }));
  if (diff.limitsChanged) parts.push(t('webBrainEditor.diffLimits'));
  if (diff.contactsChanged) parts.push(t('webBrainEditor.diffContacts'));
  return <Text size="sm">{parts.length ? parts.join(' · ') : t('webBrainEditor.diffOrder')}</Text>;
}
