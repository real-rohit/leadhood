'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Drawer,
  Group,
  Modal,
  SegmentedControl,
  Select,
  Skeleton,
  Stack,
  Text,
  TextInput,
  Textarea,
  Timeline,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconEraser, IconHistory, IconPencil, IconPin, IconPinnedOff, IconPlus, IconRestore, IconSearch, IconTrash } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { MEMORY_KEYS, MemoryService, type MemoryFact, type MemoryScopeKind } from '@/services/memory.service';
import { searchLeads, type LeadPick } from '@/components/assistant/leadPicks';
import { AiEmployeesService } from '@/services/ai-employees.service';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

type ScopeKind = Extract<MemoryScopeKind, 'org' | 'member' | 'lead' | 'employee'>;

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Lead picker: searches GET /leads as you type. */
function LeadPicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const { t } = useT();
  const [search, setSearch] = useState('');
  const q = useDebounced(search, 300);
  const leadsQ = useQuery({ queryKey: ['memory', 'lead-pick', q], queryFn: () => searchLeads(q, 20), staleTime: 30_000 });
  const [picked, setPicked] = useState<LeadPick | null>(null);
  const data = useMemo(() => {
    const list = [...(leadsQ.data ?? [])];
    if (picked && !list.some((l) => l.id === picked.id)) list.unshift(picked);
    return list.map((l) => ({ value: l.id, label: l.phone && l.name !== l.phone ? `${l.name} · ${l.phone}` : l.name || l.id }));
  }, [leadsQ.data, picked]);
  return (
    <Select
      size="xs"
      w={280}
      searchable
      clearable
      data={data}
      value={value}
      searchValue={search}
      onSearchChange={setSearch}
      filter={({ options }) => options}
      nothingFoundMessage={leadsQ.isFetching ? t('app.loading') : t('webMemory.brain.noLeads')}
      placeholder={t('webMemory.brain.pickLead')}
      aria-label={t('webMemory.brain.pickLead')}
      onChange={(id) => {
        setPicked((leadsQ.data ?? []).find((l) => l.id === id) ?? picked);
        onChange(id);
      }}
    />
  );
}

function fmtDate(iso: string | null | undefined, locale: string) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "Was true until …": the supersede chain of one fact, plus its text versions. */
function TimelineDrawer({ factId, onClose }: { factId: string | null; onClose: () => void }) {
  const { t, locale } = useT();
  const q = useQuery({ queryKey: MEMORY_KEYS.timeline(factId ?? ''), queryFn: () => MemoryService.timeline(factId!), enabled: !!factId });
  return (
    <Drawer opened={!!factId} onClose={onClose} position="right" size="md" title={t('webMemory.timeline.title')}>
      {q.isLoading && <Skeleton h={120} />}
      {q.isError && <Alert color="danger">{errText(q.error)}</Alert>}
      {q.data && (
        <Stack gap="lg">
          <Timeline active={q.data.facts.length - 1} bulletSize={14} lineWidth={2}>
            {q.data.facts.map((f) => (
              <Timeline.Item
                key={f.id}
                title={
                  <Text size="sm" fw={f.id === factId ? 700 : 500}>
                    {f.text}
                  </Text>
                }
              >
                <Text size="xs" c="dimmed">
                  {f.validTo
                    ? t('webMemory.timeline.wasTrue', { from: fmtDate(f.validFrom, locale), to: fmtDate(f.validTo, locale) })
                    : t('webMemory.timeline.trueNow', { from: fmtDate(f.validFrom, locale) })}
                </Text>
                {f.slotKey && (
                  <Text size="xs" c="dimmed">
                    {t('webMemory.fact.slot', { slot: f.slotKey })}
                  </Text>
                )}
              </Timeline.Item>
            ))}
          </Timeline>
          <Stack gap={6}>
            <Text size="sm" fw={700}>
              {t('webMemory.timeline.versions')}
            </Text>
            {q.data.versions.length === 0 ? (
              <Text size="xs" c="dimmed">
                {t('webMemory.timeline.noVersions')}
              </Text>
            ) : (
              q.data.versions.map((v) => (
                <Card key={`${v.version}-${v.at}`} withBorder padding={8} radius="sm">
                  <Group justify="space-between" gap={4}>
                    <Badge size="xs" variant="light">
                      {t('webMemory.timeline.version', { n: v.version })}
                    </Badge>
                    <Text size="xs" c="dimmed">
                      {fmtDate(v.at, locale)} · {v.change}
                    </Text>
                  </Group>
                  <Text size="sm" mt={4}>
                    {v.text}
                  </Text>
                </Card>
              ))
            )}
          </Stack>
        </Stack>
      )}
    </Drawer>
  );
}

function FactRow({
  fact,
  canWrite,
  onTimeline,
  onChanged,
  onDeleted,
}: {
  fact: MemoryFact;
  canWrite: boolean;
  onTimeline: () => void;
  onChanged: () => void;
  onDeleted: (f: MemoryFact) => void;
}) {
  const { t, locale } = useT();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(fact.text);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const edit = useMutation({
    mutationFn: (patch: { text?: string; pinned?: boolean }) => MemoryService.edit(fact.id, patch),
    onSuccess: () => {
      setEditing(false);
      onChanged();
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });
  const del = useMutation({
    mutationFn: () => MemoryService.remove(fact.id),
    onSuccess: () => {
      setConfirmDelete(false);
      onDeleted(fact);
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });
  return (
    <Card withBorder padding="sm" radius="md">
      <Stack gap={6}>
        {editing ? (
          <Stack gap={6}>
            <Textarea autosize minRows={2} maxLength={400} value={text} onChange={(e) => setText(e.currentTarget.value)} aria-label={t('webMemory.fact.edit')} />
            <Group gap="xs">
              <Button size="xs" loading={edit.isPending} disabled={!text.trim() || text.trim() === fact.text} onClick={() => edit.mutate({ text: text.trim() })}>
                {t('app.save')}
              </Button>
              <Button
                size="xs"
                variant="default"
                onClick={() => {
                  setText(fact.text);
                  setEditing(false);
                }}
              >
                {t('webMemory.common.cancel')}
              </Button>
            </Group>
          </Stack>
        ) : (
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            {fact.text}
          </Text>
        )}
        <Group justify="space-between" gap={6} wrap="wrap">
          <Group gap={4} wrap="wrap">
            <Badge size="xs" variant="light">
              {t(`webMemory.type.${fact.memType}` as AppKey)}
            </Badge>
            <Badge size="xs" variant="outline" color="neutral">
              {t(`webMemory.provenance.${fact.provenance}` as AppKey)}
            </Badge>
            {!fact.trusted && (
              <Tooltip label={t('webMemory.fact.untrustedHelp')}>
                <Badge size="xs" color="warning" variant="light">
                  {t('webMemory.fact.untrusted')}
                </Badge>
              </Tooltip>
            )}
            {fact.pinned && (
              <Badge size="xs" color="primary" leftSection={<IconPin size={10} />}>
                {t('webMemory.fact.pinned')}
              </Badge>
            )}
            {fact.slotKey && (
              <Badge size="xs" variant="dot" color="neutral" style={{ textTransform: 'none' }}>
                {fact.slotKey}
              </Badge>
            )}
            <Text size="xs" c="dimmed">
              {t('webMemory.fact.since', { date: fmtDate(fact.validFrom, locale) })}
              {fact.usedCount > 0 ? ` · ${t('webMemory.fact.used', { n: fact.usedCount })}` : ''}
            </Text>
          </Group>
          <Group gap={2}>
            <Tooltip label={t('webMemory.fact.timeline')}>
              <ActionIcon variant="subtle" size="sm" onClick={onTimeline} aria-label={t('webMemory.fact.timeline')}>
                <IconHistory size={14} />
              </ActionIcon>
            </Tooltip>
            {canWrite && !fact.validTo && (
              <>
                <Tooltip label={fact.pinned ? t('webMemory.fact.unpin') : t('webMemory.fact.pin')}>
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    loading={edit.isPending && !editing}
                    onClick={() => edit.mutate({ pinned: !fact.pinned })}
                    aria-label={fact.pinned ? t('webMemory.fact.unpin') : t('webMemory.fact.pin')}
                  >
                    {fact.pinned ? <IconPinnedOff size={14} /> : <IconPin size={14} />}
                  </ActionIcon>
                </Tooltip>
                <Tooltip label={t('webMemory.fact.edit')}>
                  <ActionIcon variant="subtle" size="sm" onClick={() => setEditing(true)} aria-label={t('webMemory.fact.edit')}>
                    <IconPencil size={14} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label={t('webMemory.fact.delete')}>
                  <ActionIcon variant="subtle" color="danger" size="sm" onClick={() => setConfirmDelete(true)} aria-label={t('webMemory.fact.delete')}>
                    <IconTrash size={14} />
                  </ActionIcon>
                </Tooltip>
              </>
            )}
          </Group>
        </Group>
      </Stack>
      <Modal opened={confirmDelete} onClose={() => setConfirmDelete(false)} title={t('webMemory.fact.deleteTitle')} size="sm">
        <Stack gap="sm">
          <Text size="sm">{fact.text}</Text>
          <Text size="xs" c="dimmed">
            {t('webMemory.fact.deleteHelp')}
          </Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" size="xs" onClick={() => setConfirmDelete(false)}>
              {t('webMemory.common.cancel')}
            </Button>
            <Button color="danger" size="xs" loading={del.isPending} onClick={() => del.mutate()}>
              {t('webMemory.fact.delete')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}

/**
 * Brain page → Memory v2 (agentMemoryV2 on): search the facts of a scope the viewer may read,
 * see "was true until …", edit / pin / delete / restore, and forget everything about something.
 * The server checks every scope (MemoryService.assertScope); this only hides what would be refused.
 */
export function MemoryV2Tab({ userId, self }: { userId: string; self: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const role = (useAuthStore((s) => s.userProfile?.role) || 'agent').toLowerCase();
  const isSuper = !!useAuthStore((s) => s.userProfile?.isSuperAdmin);
  const director = isSuper || ['owner', 'admin', 'super_admin'].includes(role);

  const kinds = useMemo<ScopeKind[]>(() => {
    const out: ScopeKind[] = [];
    if (self || director) out.push('member');
    out.push('org', 'lead');
    if (director) out.push('employee');
    return out;
  }, [self, director]);
  const [kind, setKind] = useState<ScopeKind>(kinds[0]);
  useEffect(() => {
    if (!kinds.includes(kind)) setKind(kinds[0]);
  }, [kinds, kind]);
  const [leadId, setLeadId] = useState<string | null>(null);
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const employeesQ = useQuery({ queryKey: ['memory', 'employees'], queryFn: () => AiEmployeesService.list(), enabled: director && kind === 'employee' });

  const scopeId = kind === 'member' ? userId : kind === 'lead' ? leadId : kind === 'employee' ? employeeId : undefined;
  const needsId = kind === 'lead' || kind === 'employee';
  const canWrite = kind === 'org' || kind === 'employee' ? director : kind === 'member' ? self || director : true;

  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 400);
  const factsKey = MEMORY_KEYS.facts(kind, scopeId ?? '', q);
  const factsQ = useQuery({
    queryKey: factsKey,
    queryFn: () => MemoryService.search({ scopeKind: kind, scopeId: scopeId ?? undefined, q: q || undefined }),
    enabled: !needsId || !!scopeId,
  });
  const reload = () => qc.invalidateQueries({ queryKey: ['memory', 'facts'] });

  const [timelineId, setTimelineId] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<MemoryFact[]>([]);
  const restore = useMutation({
    mutationFn: (id: string) => MemoryService.restore(id),
    onSuccess: (_r, id) => {
      setDeleted((d) => d.filter((f) => f.id !== id));
      void reload();
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  const [newText, setNewText] = useState('');
  const [newPinned, setNewPinned] = useState(false);
  const add = useMutation({
    mutationFn: () => MemoryService.add({ scopeKind: kind, scopeId: scopeId ?? undefined, text: newText.trim(), pinned: newPinned }),
    onSuccess: () => {
      setNewText('');
      setNewPinned(false);
      void reload();
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  const [forgetOpen, setForgetOpen] = useState(false);
  const [forgetText, setForgetText] = useState('');
  const forget = useMutation({
    mutationFn: () => MemoryService.forget({ scopeKind: kind, scopeId: scopeId ?? undefined, text: forgetText.trim() }),
    onSuccess: (r) => {
      notifications.show({ color: 'success', title: t('webMemory.forget.done'), message: t('webMemory.forget.removed', { n: r.removed }) });
      setForgetOpen(false);
      setForgetText('');
      void reload();
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  const counts = factsQ.data?.counts;
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {t('webMemory.brain.intro')}
      </Text>
      <Group gap="sm" align="flex-end" wrap="wrap">
        <Stack gap={4}>
          <Text size="xs" fw={600} c="dimmed">
            {t('webMemory.brain.scope')}
          </Text>
          <SegmentedControl
            size="xs"
            value={kind}
            onChange={(v) => setKind(v as ScopeKind)}
            data={kinds.map((k) => ({ value: k, label: t(`webMemory.scope.${k}` as AppKey) }))}
            aria-label={t('webMemory.brain.scope')}
          />
        </Stack>
        {kind === 'lead' && <LeadPicker value={leadId} onChange={setLeadId} />}
        {kind === 'employee' && (
          <Select
            size="xs"
            w={240}
            searchable
            data={(employeesQ.data?.employees ?? []).map((e) => ({ value: e.id, label: e.name }))}
            value={employeeId}
            onChange={setEmployeeId}
            placeholder={t('webMemory.brain.pickEmployee')}
            aria-label={t('webMemory.brain.pickEmployee')}
          />
        )}
        <TextInput
          size="xs"
          style={{ flex: 1, minWidth: 200 }}
          leftSection={<IconSearch size={14} />}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          placeholder={t('webMemory.brain.searchPlaceholder')}
          aria-label={t('webMemory.brain.searchPlaceholder')}
        />
        {canWrite && (!needsId || scopeId) && (
          <Button size="xs" variant="light" color="danger" leftSection={<IconEraser size={14} />} onClick={() => setForgetOpen(true)}>
            {t('webMemory.forget.button')}
          </Button>
        )}
      </Group>

      {counts && (
        <Text size="xs" c="dimmed">
          {t('webMemory.brain.counts', { live: counts.live, past: counts.past, archived: counts.archived })}
        </Text>
      )}

      {needsId && !scopeId ? (
        <Text size="sm" c="dimmed">
          {kind === 'lead' ? t('webMemory.brain.pickLeadFirst') : t('webMemory.brain.pickEmployeeFirst')}
        </Text>
      ) : (
        <>
          {canWrite && (
            <Group gap={6} wrap="nowrap" align="center">
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                maxLength={400}
                value={newText}
                onChange={(e) => setNewText(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newText.trim()) add.mutate();
                }}
                placeholder={t('webMemory.brain.addPlaceholder')}
                aria-label={t('webMemory.brain.addPlaceholder')}
              />
              <Checkbox size="xs" label={t('webMemory.fact.pin')} checked={newPinned} onChange={(e) => setNewPinned(e.currentTarget.checked)} />
              <Button size="xs" leftSection={<IconPlus size={14} />} loading={add.isPending} disabled={!newText.trim()} onClick={() => add.mutate()}>
                {t('webMemory.brain.add')}
              </Button>
            </Group>
          )}

          {deleted.length > 0 && (
            <Alert color="neutral" variant="light" title={t('webMemory.brain.deletedTitle')}>
              <Stack gap={4}>
                {deleted.map((f) => (
                  <Group key={f.id} justify="space-between" gap="xs" wrap="nowrap">
                    <Text size="xs" truncate style={{ flex: 1 }}>
                      {f.text}
                    </Text>
                    <Button size="compact-xs" variant="subtle" leftSection={<IconRestore size={12} />} loading={restore.isPending && restore.variables === f.id} onClick={() => restore.mutate(f.id)}>
                      {t('webMemory.fact.restore')}
                    </Button>
                  </Group>
                ))}
              </Stack>
            </Alert>
          )}

          {factsQ.isLoading && <Skeleton h={80} />}
          {factsQ.isError && <Alert color="danger">{errText(factsQ.error)}</Alert>}
          {factsQ.data && factsQ.data.facts.length === 0 && (
            <Text size="sm" c="dimmed">
              {q ? t('webMemory.brain.noMatch') : t('webMemory.brain.empty')}
            </Text>
          )}
          <Stack gap="xs">
            {(factsQ.data?.facts ?? []).map((f) => (
              <FactRow
                key={`${f.id}-${f.version}-${f.pinned}`}
                fact={f}
                canWrite={canWrite}
                onTimeline={() => setTimelineId(f.id)}
                onChanged={() => void reload()}
                onDeleted={(x) => {
                  setDeleted((d) => [x, ...d.filter((y) => y.id !== x.id)].slice(0, 10));
                  void reload();
                }}
              />
            ))}
          </Stack>
        </>
      )}

      <TimelineDrawer factId={timelineId} onClose={() => setTimelineId(null)} />

      <Modal opened={forgetOpen} onClose={() => setForgetOpen(false)} title={t('webMemory.forget.title')} size="md">
        <Stack gap="sm">
          <Text size="sm">{t('webMemory.forget.help', { scope: t(`webMemory.scope.${kind}` as AppKey) })}</Text>
          <TextInput
            value={forgetText}
            maxLength={200}
            onChange={(e) => setForgetText(e.currentTarget.value)}
            placeholder={t('webMemory.forget.placeholder')}
            aria-label={t('webMemory.forget.placeholder')}
            data-autofocus
          />
          <Text size="xs" c="dimmed">
            {t('webMemory.forget.restoreNote')}
          </Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" size="xs" onClick={() => setForgetOpen(false)}>
              {t('webMemory.common.cancel')}
            </Button>
            <Button color="danger" size="xs" loading={forget.isPending} disabled={!forgetText.trim()} onClick={() => forget.mutate()}>
              {t('webMemory.forget.confirm')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
