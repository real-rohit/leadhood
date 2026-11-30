'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  Collapse,
  Group,
  Loader,
  Modal,
  MultiSelect,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconChevronDown, IconChevronRight, IconPencil, IconRefresh, IconSearch, IconSettings, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  SEARCH_FEEDBACK_QUERY_KEY,
  SearchFeedbackApi,
  type FeedbackSettings,
  type Proposal,
  type ProposalKind,
  type ProposalStatus,
} from '@/services/search-feedback.service';
import { ProductPickModal } from './ProductPickModal';

const P = 'webSearchFeedback';
const KINDS: ProposalKind[] = ['pair', 'alias', 'not_stocked', 'truth_value', 'miss', 'evidence'];
const err = (e: unknown, fallback: string) => readableApiErrorMessage(e) || fallback;

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <Card withBorder radius="md" p="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="xl" fw={600}>
        {value}
      </Text>
      {hint ? (
        <Text size="xs" c="dimmed">
          {hint}
        </Text>
      ) : null}
    </Card>
  );
}

/** Owner teaching in words: "when someone asks X, show Y" and "X means these lots". */
function TeachCard({ settings }: { settings: FeedbackSettings }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'show' | 'means'>('show');
  const [request, setRequest] = useState('');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    const h = setTimeout(() => setTerm(q.trim()), 300);
    return () => clearTimeout(h);
  }, [q]);
  const list = useQuery({
    queryKey: [...SEARCH_FEEDBACK_QUERY_KEY, 'pick', term],
    queryFn: () => SearchFeedbackApi.products(term),
    enabled: term.length > 0,
    staleTime: 60_000,
  });
  const teach = useMutation({
    mutationFn: () => SearchFeedbackApi.teach({ mode, request: request.trim(), productIds: picked.map((p) => p.id) }),
    onSuccess: (r) => {
      notifications.show({ color: 'success', message: r.appliedAtOnce ? t(`${P}.saved.applied`) : t(`${P}.saved.pending`) });
      setRequest('');
      setPicked([]);
      setQ('');
      void qc.invalidateQueries({ queryKey: [...SEARCH_FEEDBACK_QUERY_KEY] });
    },
    onError: (e) => notifications.show({ color: 'danger', message: err(e, t(`${P}.error`)) }),
  });
  const toggle = (p: { id: string; name: string }) =>
    setPicked((cur) => (cur.some((x) => x.id === p.id) ? cur.filter((x) => x.id !== p.id) : cur.length >= 5 ? cur : [...cur, p]));
  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <div>
          <Text fw={600}>{t(`${P}.teach.title`)}</Text>
          <Text size="sm" c="dimmed">
            {settings.you.appliesAtOnce ? t(`${P}.teach.introApplies`) : t(`${P}.teach.introWaits`)}
          </Text>
        </div>
        <SegmentedControl
          value={mode}
          onChange={(v) => setMode(v as 'show' | 'means')}
          data={[
            { value: 'show', label: t(`${P}.teach.show`) },
            { value: 'means', label: t(`${P}.teach.means`) },
          ]}
        />
        <TextInput
          label={mode === 'show' ? t(`${P}.teach.requestShow`) : t(`${P}.teach.requestMeans`)}
          placeholder={t(`${P}.teach.requestPlaceholder`)}
          value={request}
          maxLength={200}
          onChange={(e) => setRequest(e.currentTarget.value)}
        />
        <TextInput leftSection={<IconSearch size={14} />} label={t(`${P}.teach.products`)} placeholder={t(`${P}.pick.search`)} value={q} onChange={(e) => setQ(e.currentTarget.value)} />
        {picked.length > 0 && (
          <Group gap={6}>
            {picked.map((p) => (
              <Badge key={p.id} variant="light" tt="none" rightSection={<IconX size={10} style={{ cursor: 'pointer' }} onClick={() => toggle(p)} />}>
                {p.name}
              </Badge>
            ))}
          </Group>
        )}
        {term && (
          <Stack gap={4} mah={220} style={{ overflowY: 'auto' }}>
            {list.isLoading ? (
              <Loader size="xs" />
            ) : (list.data ?? []).length === 0 ? (
              <Text size="xs" c="dimmed">
                {t(`${P}.pick.empty`)}
              </Text>
            ) : (
              (list.data ?? []).map((p) => (
                <UnstyledButton key={p.id} onClick={() => toggle({ id: p.id, name: p.name })}>
                  <Group gap="xs" wrap="nowrap">
                    <Checkbox readOnly checked={picked.some((x) => x.id === p.id)} size="xs" aria-label={p.name} />
                    <Avatar src={p.photo || undefined} size={28} radius="sm">
                      {p.name.slice(0, 1)}
                    </Avatar>
                    <Text size="sm" truncate>
                      {p.name}
                    </Text>
                  </Group>
                </UnstyledButton>
              ))
            )}
          </Stack>
        )}
        <Group justify="flex-end">
          <Button disabled={!request.trim() || !picked.length || !settings.active} loading={teach.isPending} onClick={() => teach.mutate()}>
            {t(`${P}.teach.save`)}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function SettingsCard({ settings }: { settings: FeedbackSettings }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: (patch: Parameters<typeof SearchFeedbackApi.updateSettings>[0]) => SearchFeedbackApi.updateSettings(patch),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t(`${P}.settings.saved`) });
      void qc.invalidateQueries({ queryKey: [...SEARCH_FEEDBACK_QUERY_KEY] });
    },
    onError: (e) => notifications.show({ color: 'danger', message: err(e, t(`${P}.error`)) }),
  });
  const run = useMutation({
    mutationFn: () => SearchFeedbackApi.runSignals(),
    onSuccess: (r) => {
      notifications.show({ color: 'success', message: t(`${P}.signals.done`, { n: r.proposed + r.evidence, scanned: r.scanned }) });
      void qc.invalidateQueries({ queryKey: [...SEARCH_FEEDBACK_QUERY_KEY] });
    },
    onError: (e) => notifications.show({ color: 'danger', message: err(e, t(`${P}.error`)) }),
  });
  const can = settings.you.canChangeSettings;
  const roles = ['owner', 'admin', 'manager', 'agent'] as const;
  return (
    <Card withBorder radius="md" p="md">
      <UnstyledButton onClick={() => setOpen((o) => !o)} style={{ width: '100%' }}>
        <Group justify="space-between">
          <Group gap="xs">
            <IconSettings size={16} />
            <Text fw={600}>{t(`${P}.settings.title`)}</Text>
          </Group>
          {open ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
        </Group>
      </UnstyledButton>
      <Collapse expanded={open}>
        <Stack gap="sm" mt="sm">
          {!can && (
            <Text size="xs" c="dimmed">
              {t(`${P}.settings.ownerOnly`)}
            </Text>
          )}
          <Switch
            label={t(`${P}.settings.enabled`)}
            description={t(`${P}.settings.enabledHint`)}
            checked={settings.enabled}
            disabled={!can}
            onChange={(e) => save.mutate({ enabled: e.currentTarget.checked })}
          />
          <Select
            label={t(`${P}.settings.whoMayGive`)}
            value={settings.whoMayGive}
            disabled={!can}
            allowDeselect={false}
            data={[
              { value: 'everyone', label: t(`${P}.settings.who.everyone`) },
              { value: 'managers', label: t(`${P}.settings.who.managers`) },
              { value: 'owner_admin', label: t(`${P}.settings.who.ownerAdmin`) },
            ]}
            onChange={(v) => v && save.mutate({ whoMayGive: v as FeedbackSettings['whoMayGive'] })}
          />
          <MultiSelect
            label={t(`${P}.settings.autoApply`)}
            description={t(`${P}.settings.autoApplyHint`)}
            value={settings.autoApplyRoles}
            disabled={!can}
            data={roles.map((r) => ({ value: r, label: t(`${P}.role.${r}`) }))}
            onChange={(v) => save.mutate({ autoApplyRoles: v as FeedbackSettings['autoApplyRoles'] })}
          />
          <Switch label={t(`${P}.settings.useCorrections`)} description={t(`${P}.settings.useCorrectionsHint`)} checked={settings.useCorrections} disabled={!can} onChange={(e) => save.mutate({ useCorrections: e.currentTarget.checked })} />
          <Switch label={t(`${P}.settings.autoSignals`)} description={t(`${P}.settings.autoSignalsHint`)} checked={settings.autoSignals} disabled={!can} onChange={(e) => save.mutate({ autoSignals: e.currentTarget.checked })} />
          <NumberInput
            label={t(`${P}.settings.undoSeconds`)}
            min={10}
            max={3600}
            value={settings.undoSeconds}
            disabled={!can}
            onBlur={(e) => {
              const n = Number(e.currentTarget.value);
              if (n && n !== settings.undoSeconds) save.mutate({ undoSeconds: n });
            }}
            w={200}
          />
          {can && (
            <Group>
              <Button variant="light" size="xs" leftSection={<IconRefresh size={14} />} loading={run.isPending} onClick={() => run.mutate()}>
                {t(`${P}.signals.run`)}
              </Button>
            </Group>
          )}
        </Stack>
      </Collapse>
    </Card>
  );
}

function ProposalRow({
  p,
  canDecide,
  selected,
  onSelect,
  onOpenChat,
}: {
  p: Proposal;
  canDecide: boolean;
  selected: boolean;
  onSelect: (v: boolean) => void;
  onOpenChat?: (conversationId: string) => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [showChat, setShowChat] = useState(false);
  const [edit, setEdit] = useState(false);
  const [pick, setPick] = useState(false);
  const [text, setText] = useState('');
  const decide = useMutation({
    mutationFn: (b: Parameters<typeof SearchFeedbackApi.decide>[1]) => SearchFeedbackApi.decide(p.id, b),
    onSuccess: () => {
      setEdit(false);
      setPick(false);
      void qc.invalidateQueries({ queryKey: [...SEARCH_FEEDBACK_QUERY_KEY] });
    },
    onError: (e) => notifications.show({ color: 'danger', message: err(e, t(`${P}.error`)) }),
  });
  const lines = p.evidence?.messages?.length ? p.evidence.messages : p.evidence?.context ?? [];
  const counts = p.evidence?.counts;
  const editable = p.kind === 'alias' || p.kind === 'not_stocked' || p.kind === 'truth_value';
  const statusColor: Record<ProposalStatus, string> = { pending: 'warning', approved: 'success', rejected: 'neutral', undone: 'neutral' };
  return (
    <Paper withBorder radius="md" p="sm">
      <Group align="flex-start" wrap="nowrap" gap="sm">
        {canDecide && p.status === 'pending' ? <Checkbox mt={2} checked={selected} onChange={(e) => onSelect(e.currentTarget.checked)} aria-label={t(`${P}.queue.select`)} /> : null}
        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} wrap="wrap">
            <Badge size="sm" variant="light" tt="none">
              {t(`${P}.kind.${p.kind}`)}
            </Badge>
            <Badge size="sm" variant="outline" color="neutral" tt="none">
              {p.signal ? t(`${P}.signal.${p.signal}` as 'webSearchFeedback.signal.outcome') : t(`${P}.origin.${p.origin}`)}
            </Badge>
            <Badge size="sm" variant="dot" color={statusColor[p.status]} tt="none">
              {t(`${P}.status.${p.status}`)}
            </Badge>
          </Group>
          <Text size="sm" fw={500}>
            {p.title}
          </Text>
          {counts ? (
            <Text size="xs" c="dimmed">
              {t(`${P}.queue.counts`, { visits: counts.visits, proformas: counts.proformas, sales: counts.sales, leads: counts.leads })}
            </Text>
          ) : null}
          {p.evidence?.shown?.length ? (
            <Group gap={4} wrap="wrap">
              <Text size="xs" c="dimmed">
                {t(`${P}.queue.shown`)}
              </Text>
              {p.evidence.shown.slice(0, 4).map((s) => (
                <Badge key={s.productId} size="xs" variant="default" tt="none" leftSection={s.photo ? <Avatar src={s.photo} size={12} radius="xl" /> : null}>
                  {s.name}
                </Badge>
              ))}
            </Group>
          ) : null}
          {lines.length > 0 && (
            <>
              <UnstyledButton onClick={() => setShowChat((v) => !v)}>
                <Group gap={4}>
                  {showChat ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
                  <Text size="xs" c="dimmed">
                    {t(`${P}.queue.chat`)}
                  </Text>
                </Group>
              </UnstyledButton>
              <Collapse expanded={showChat}>
                <Stack gap={2} pl="sm" style={{ borderLeft: '2px solid var(--color-border-default)' }}>
                  {lines.map((l, i) => (
                    <Text key={i} size="xs">
                      <Text span fw={600} size="xs">
                        {l.who === 'customer' ? t(`${P}.queue.customer`) : t(`${P}.queue.business`)}:
                      </Text>{' '}
                      {l.text}
                    </Text>
                  ))}
                  {p.conversationId && onOpenChat ? (
                    <Button size="compact-xs" variant="subtle" w="fit-content" onClick={() => onOpenChat(p.conversationId!)}>
                      {t(`${P}.queue.openChat`)}
                    </Button>
                  ) : null}
                </Stack>
              </Collapse>
            </>
          )}
          {p.status === 'approved' && (
            <Text size="xs" c="dimmed">
              {t(`${P}.queue.changed`, { n: p.changedSearches })}
              {p.effect?.caseId ? ` · ${t(`${P}.queue.case`, { id: p.effect.caseId })}` : ''}
              {p.decidedRole ? ` · ${t(`${P}.queue.decidedBy`, { role: t(`${P}.role.${p.decidedRole}` as 'webSearchFeedback.role.owner'), date: (p.decidedAt || '').slice(0, 10) })}` : ''}
            </Text>
          )}
        </Stack>
        {canDecide && p.status === 'pending' && (
          <Group gap={4} wrap="nowrap">
            <Button size="compact-sm" variant="light" color="success" leftSection={<IconCheck size={14} />} loading={decide.isPending} onClick={() => decide.mutate({ decision: 'approve' })}>
              {t(`${P}.queue.approve`)}
            </Button>
            {(editable || p.kind === 'pair') && (
              <Button
                size="compact-sm"
                variant="subtle"
                color="neutral"
                leftSection={<IconPencil size={14} />}
                onClick={() => {
                  if (p.kind === 'pair') setPick(true);
                  else {
                    setText(String(p.payload?.alias ?? p.payload?.name ?? p.payload?.value ?? ''));
                    setEdit(true);
                  }
                }}
              >
                {t(`${P}.queue.edit`)}
              </Button>
            )}
            <Button size="compact-sm" variant="subtle" color="neutral" leftSection={<IconX size={14} />} loading={decide.isPending} onClick={() => decide.mutate({ decision: 'reject' })}>
              {t(`${P}.queue.reject`)}
            </Button>
          </Group>
        )}
      </Group>
      <Modal opened={edit} onClose={() => setEdit(false)} title={t(`${P}.queue.editTitle`)}>
        <Stack gap="sm">
          <Textarea autosize minRows={1} value={text} maxLength={120} onChange={(e) => setText(e.currentTarget.value)} />
          <Group justify="flex-end">
            <Button
              loading={decide.isPending}
              disabled={!text.trim()}
              onClick={() =>
                decide.mutate({
                  decision: 'approve',
                  edit: p.kind === 'alias' ? { alias: text.trim() } : p.kind === 'not_stocked' ? { name: text.trim() } : { value: text.trim() },
                })
              }
            >
              {t(`${P}.queue.approveEdited`)}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <ProductPickModal
        opened={pick}
        onClose={() => setPick(false)}
        shown={[]}
        pickRequired
        title={t(`${P}.queue.pickOther`)}
        saving={decide.isPending}
        onSave={(productId, note) => productId && decide.mutate({ decision: 'approve', note, edit: { correctProductId: productId } })}
      />
    </Paper>
  );
}

/**
 * Train your AI → Product search (chat brain v3, D5): the corrections queue (feedback, automatic
 * signals, owner teaching) with approve / edit / reject and bulk approve, what changed because of
 * each, counts and the weekly summary, teaching in words, and the settings.
 */
export function SearchCorrectionsTab({ onOpenChat }: { onOpenChat?: (conversationId: string) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [status, setStatus] = useState<ProposalStatus>('pending');
  const [kind, setKind] = useState<string | null>(null);
  const [origin, setOrigin] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const settings = useQuery({ queryKey: [...SEARCH_FEEDBACK_QUERY_KEY, 'settings'], queryFn: () => SearchFeedbackApi.settings() });
  const summary = useQuery({ queryKey: [...SEARCH_FEEDBACK_QUERY_KEY, 'summary'], queryFn: () => SearchFeedbackApi.summary(7), enabled: !!settings.data?.you.canReadQueue });
  const list = useQuery({
    queryKey: [...SEARCH_FEEDBACK_QUERY_KEY, 'proposals', status, kind, origin],
    queryFn: () => SearchFeedbackApi.proposals({ status, kind: kind || undefined, origin: origin || undefined, limit: 50 }),
    enabled: !!settings.data?.you.canReadQueue,
  });
  useEffect(() => setSelected([]), [status, kind, origin]);
  const bulk = useMutation({
    mutationFn: (decision: 'approve' | 'reject') => SearchFeedbackApi.decideMany(selected, decision),
    onSuccess: (r) => {
      notifications.show({ color: 'success', message: t(`${P}.queue.bulkDone`, { n: r.done }) });
      setSelected([]);
      void qc.invalidateQueries({ queryKey: [...SEARCH_FEEDBACK_QUERY_KEY] });
    },
    onError: (e) => notifications.show({ color: 'danger', message: err(e, t(`${P}.error`)) }),
  });
  const pendingIds = useMemo(() => (list.data?.items ?? []).filter((p) => p.status === 'pending').map((p) => p.id), [list.data]);

  if (settings.isLoading)
    return (
      <Group justify="center" py="xl">
        <Loader size="sm" />
      </Group>
    );
  if (settings.isError || !settings.data) return <Alert color="danger">{err(settings.error, t(`${P}.loadError`))}</Alert>;
  const s = settings.data;
  if (!s.you.canReadQueue) return <Alert color="neutral">{t(`${P}.queue.noAccess`)}</Alert>;
  const sum = summary.data;
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed" maw={760}>
        {t(`${P}.intro`)}
      </Text>
      {!s.engineV2 && <Alert color="warning">{t(`${P}.engineOff`)}</Alert>}
      {s.engineV2 && !s.enabled && <Alert color="warning">{t(`${P}.featureOff`)}</Alert>}
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
        <Stat label={t(`${P}.stat.waiting`)} value={sum?.proposals.pending ?? '—'} />
        <Stat label={t(`${P}.stat.learned`)} value={sum?.learned.length ?? '—'} hint={t(`${P}.stat.thisWeek`)} />
        <Stat label={t(`${P}.stat.changed`)} value={sum ? `${sum.searches.changed} / ${sum.searches.total}` : '—'} hint={t(`${P}.stat.thisWeek`)} />
        <Stat label={t(`${P}.stat.cases`)} value={sum?.newTestCases ?? '—'} hint={t(`${P}.stat.thisWeek`)} />
      </SimpleGrid>
      {sum && sum.learned.length > 0 && (
        <Card withBorder radius="md" p="md">
          <Text fw={600} mb={4}>
            {t(`${P}.weekly.title`)}
          </Text>
          <Text size="xs" c="dimmed" mb="xs">
            {t(`${P}.weekly.feedback`, { right: sum.feedback.right, wrong: sum.feedback.wrong, notHave: sum.feedback.not_have, notRequest: sum.feedback.not_request })}
          </Text>
          <Stack gap={2}>
            {sum.learned.map((l) => (
              <Text key={l.id} size="sm">
                • {l.title}
              </Text>
            ))}
          </Stack>
        </Card>
      )}
      <Group justify="space-between" wrap="wrap" gap="sm">
        <SegmentedControl
          value={status}
          onChange={(v) => setStatus(v as ProposalStatus)}
          data={(['pending', 'approved', 'rejected'] as const).map((v) => ({ value: v, label: t(`${P}.status.${v}`) }))}
        />
        <Group gap="xs">
          <Select size="xs" w={190} clearable placeholder={t(`${P}.filter.kind`)} value={kind} onChange={setKind} data={KINDS.map((k) => ({ value: k, label: t(`${P}.kind.${k}`) }))} />
          <Select
            size="xs"
            w={170}
            clearable
            placeholder={t(`${P}.filter.origin`)}
            value={origin}
            onChange={setOrigin}
            data={(['feedback', 'signal', 'teach'] as const).map((o) => ({ value: o, label: t(`${P}.origin.${o}`) }))}
          />
        </Group>
      </Group>
      {list.data?.canDecide && status === 'pending' && pendingIds.length > 0 && (
        <Group gap="xs">
          <Checkbox
            label={t(`${P}.queue.selectAll`)}
            checked={selected.length === pendingIds.length}
            indeterminate={selected.length > 0 && selected.length < pendingIds.length}
            onChange={(e) => setSelected(e.currentTarget.checked ? pendingIds : [])}
          />
          <Button size="xs" variant="light" color="success" disabled={!selected.length} loading={bulk.isPending} onClick={() => bulk.mutate('approve')}>
            {t(`${P}.queue.approveSelected`, { n: selected.length })}
          </Button>
          <Button size="xs" variant="subtle" color="neutral" disabled={!selected.length} loading={bulk.isPending} onClick={() => bulk.mutate('reject')}>
            {t(`${P}.queue.rejectSelected`, { n: selected.length })}
          </Button>
        </Group>
      )}
      {list.isLoading ? (
        <Group justify="center" py="md">
          <Loader size="sm" />
        </Group>
      ) : list.isError ? (
        <Alert color="danger">{err(list.error, t(`${P}.loadError`))}</Alert>
      ) : !list.data?.items.length ? (
        <Paper withBorder radius="md" p="lg">
          <Text size="sm" c="dimmed" ta="center">
            {status === 'pending' ? t(`${P}.queue.emptyPending`) : t(`${P}.queue.empty`)}
          </Text>
        </Paper>
      ) : (
        <Stack gap="xs">
          {list.data.items.map((p) => (
            <ProposalRow
              key={p.id}
              p={p}
              canDecide={list.data!.canDecide}
              selected={selected.includes(p.id)}
              onSelect={(v) => setSelected((cur) => (v ? [...cur, p.id] : cur.filter((x) => x !== p.id)))}
              onOpenChat={onOpenChat}
            />
          ))}
        </Stack>
      )}
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <TeachCard settings={s} />
        <SettingsCard settings={s} />
      </SimpleGrid>
    </Stack>
  );
}
