'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Divider,
  Drawer,
  Group,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowDown, IconArrowUp, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import {
  ActionButtonsApi,
  BUTTON_ACTION_TYPES,
  BUTTON_COLORS,
  BUTTON_ICONS,
  BUTTON_PAGES,
  BUTTON_PLACES,
  type ButtonActionSetup,
  type ButtonActionType,
  type ButtonAudience,
  type ButtonPlace,
  type ButtonPreview,
  type ButtonSetup,
  type SavedButton,
  type ValueMap,
} from '@/services/action-buttons.service';
import { TaskEngineAdmin } from '@/services/task-engine.service';
import { dashboardsApi } from '@/components/custom-dashboards/api';
import { memberOptions, useOpsForms, useTeamMembers } from '@/components/task-engine/settings/useTaskEngineRefs';
import { useTe, type TeKey } from '@/i18n/task-engine';
import { MY_BUTTONS_KEY } from './ActionButtonsBar';
import { buttonColor, ButtonIcon } from './buttonLook';

const LIST_KEY = 'action-buttons-setup';
const TOKENS = '{{today}} {{now}} {{time}} {{me}} {{me.name}} · {{record.number}} {{record.<key>}} {{task.id}} · {{lead.name}} {{lead.phone}}';

/** "key = value" lines ↔ a value map (numbers and true/false stay as they are). */
function mapToText(m?: ValueMap) {
  return Object.entries(m ?? {})
    .map(([k, v]) => `${k} = ${v}`)
    .join('\n');
}
function textToMap(s: string): ValueMap {
  const out: ValueMap = {};
  for (const line of s.split('\n')) {
    const i = line.indexOf('=');
    if (i < 1) continue;
    const k = line.slice(0, i).trim();
    const raw = line.slice(i + 1).trim();
    if (!k) continue;
    out[k] = raw === 'true' ? true : raw === 'false' ? false : /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
  }
  return out;
}

const EMPTY: ButtonSetup = {
  label: '',
  icon: null,
  color: null,
  sortOrder: 0,
  places: [{ place: 'tasks' }],
  audience: null,
  actions: [{ type: 'open_form' }],
  confirmText: null,
  chainId: null,
  active: true,
};

function useRefs() {
  const forms = useOpsForms();
  const members = useTeamMembers();
  const chains = useQuery({ queryKey: ['te-templates'], queryFn: () => TaskEngineAdmin.templates(), staleTime: 60_000 });
  const teams = useQuery({ queryKey: ['te-teams'], queryFn: () => TaskEngineAdmin.teams(), staleTime: 60_000, retry: false });
  const groups = useQuery({
    queryKey: ['whatsapp-groups-pick'],
    queryFn: () => api.get<{ items: { id: string; subject: string }[] }>('/whatsapp-groups', { limit: 500 }),
    staleTime: 60_000,
    retry: false,
  });
  const dashboards = useQuery({ queryKey: ['dashboards-pick'], queryFn: () => dashboardsApi.list(), staleTime: 60_000, retry: false });
  const formList = (forms.data as any)?.data ?? forms.data ?? [];
  return {
    forms: (Array.isArray(formList) ? formList : []).map((f: any) => ({ value: f.id as string, label: `${f.name}${f.status !== 'published' ? ' (draft)' : ''}` })),
    members: memberOptions(members.data),
    chains: (chains.data ?? []).map((c) => ({ value: c.id, label: c.name })),
    chainSteps: (id?: string | null) =>
      ((chains.data ?? []).find((c) => c.id === id)?.steps ?? []).map((s: any) => ({ value: s.key as string, label: s.name as string })),
    teams: (teams.data ?? []).map((t: any) => ({ value: t.id as string, label: t.name as string })),
    groups: (groups.data?.items ?? []).map((g) => ({ value: g.id, label: g.subject || g.id })),
    dashboards: (dashboards.data?.dashboards ?? []).map((d: any) => ({ value: d.id as string, label: d.name as string })),
  };
}

function ActionFields({
  a,
  onChange,
  refs,
}: {
  a: ButtonActionSetup;
  onChange: (next: ButtonActionSetup) => void;
  refs: ReturnType<typeof useRefs>;
}) {
  const { t } = useTe();
  const set = (patch: Partial<ButtonActionSetup>) => onChange({ ...a, ...patch });
  const pairs = (key: 'prefill' | 'answers' | 'filters', label: TeKey) => (
    <Textarea
      label={t(label)}
      description={t('ab.a.pairsHint', { example: 'date = {{today}}' })}
      autosize
      minRows={2}
      defaultValue={mapToText(a[key])}
      onBlur={(e) => set({ [key]: textToMap(e.currentTarget.value) })}
    />
  );
  switch (a.type) {
    case 'open_form':
      return (
        <Stack gap="xs">
          <Select label={t('ab.a.form')} data={refs.forms} value={a.formId ?? null} onChange={(v) => set({ formId: v ?? undefined })} searchable />
          <Switch label={t('ab.a.canStart')} checked={a.canStart !== false} onChange={(e) => set({ canStart: e.currentTarget.checked })} />
          {pairs('prefill', 'ab.a.prefill')}
          <Text size="sm">{t('ab.a.showEntries')}</Text>
          <SegmentedControl
            value={a.showEntries ?? 'none'}
            onChange={(v) => set({ showEntries: v as ButtonActionSetup['showEntries'] })}
            data={(['none', 'today', 'week', 'all'] as const).map((v) => ({ value: v, label: t(`ab.show.${v}` as TeKey) }))}
          />
          {(a.showEntries ?? 'none') !== 'none' && (
            <>
              <Text size="sm">{t('ab.a.entriesScope')}</Text>
              <SegmentedControl
                value={a.entriesScope ?? 'own'}
                onChange={(v) => set({ entriesScope: v as 'own' | 'all' })}
                data={[
                  { value: 'own', label: t('ep.scope.own') },
                  { value: 'all', label: t('ep.scope.all') },
                ]}
              />
              {a.entriesScope === 'all' && <Text size="xs" c="orange">{t('ep.scopeWarn')}</Text>}
            </>
          )}
        </Stack>
      );
    case 'start_chain':
      return (
        <Stack gap="xs">
          <Select label={t('ab.a.chain')} data={refs.chains} value={a.chainId ?? null} onChange={(v) => set({ chainId: v ?? undefined })} searchable />
          {pairs('prefill', 'ab.a.prefill')}
        </Stack>
      );
    case 'quick_entry':
      return (
        <Stack gap="xs">
          <Select label={t('ab.a.form')} data={refs.forms} value={a.formId ?? null} onChange={(v) => set({ formId: v ?? undefined })} searchable />
          {pairs('answers', 'ab.a.answers')}
        </Stack>
      );
    case 'open_page':
      return (
        <Stack gap="xs">
          <Select
            label={t('ab.a.page')}
            data={BUTTON_PAGES.map((p) => ({ value: p, label: t(`ab.page.${p}` as TeKey) }))}
            value={a.page ?? null}
            onChange={(v) => set({ page: v ?? undefined, filters: {} })}
          />
          {a.page === 'records' && (
            <Select
              label={t('ab.a.chain')}
              data={refs.chains}
              value={(a.filters?.chainId as string) ?? null}
              onChange={(v) => set({ filters: { ...(a.filters ?? {}), ...(v ? { chainId: v } : {}) } })}
              clearable
            />
          )}
          {a.page === 'dashboard' && (
            <Select
              label={t('ab.a.dashboard')}
              data={refs.dashboards}
              value={(a.filters?.dashboardId as string) ?? null}
              onChange={(v) => set({ filters: v ? { dashboardId: v } : {} })}
            />
          )}
          {a.page && a.page !== 'dashboard' && pairs('filters', 'ab.a.filters')}
        </Stack>
      );
    case 'open_link':
      return <TextInput label={t('ab.a.url')} value={a.url ?? ''} onChange={(e) => set({ url: e.currentTarget.value })} placeholder="https://" />;
    case 'give_task':
      return (
        <Stack gap="xs">
          <TextInput label={t('ab.a.title')} value={a.title ?? ''} onChange={(e) => set({ title: e.currentTarget.value })} />
          <Textarea label={t('ab.a.desc')} autosize minRows={2} value={a.description ?? ''} onChange={(e) => set({ description: e.currentTarget.value })} />
          <Select
            label={t('ab.a.assignee')}
            data={[{ value: '', label: t('ab.a.assigneePick') }, ...refs.members]}
            value={a.assigneeId ?? ''}
            onChange={(v) => set({ assigneeId: v || null })}
            searchable
          />
          <Group grow>
            <NumberInput label={t('ab.a.dueHours')} min={1} value={a.dueInHours ?? 24} onChange={(v) => set({ dueInHours: Number(v) || 24 })} />
            <Select
              label={t('ab.a.priority')}
              data={['low', 'medium', 'high', 'urgent']}
              value={a.priority ?? 'medium'}
              onChange={(v) => set({ priority: (v ?? 'medium') as ButtonActionSetup['priority'] })}
            />
          </Group>
        </Stack>
      );
    case 'notify':
      return (
        <Stack gap="xs">
          <Textarea label={t('ab.a.text')} autosize minRows={2} value={a.text ?? ''} onChange={(e) => set({ text: e.currentTarget.value })} />
          <MultiSelect label={t('ab.a.people')} data={refs.members} value={a.userIds ?? []} onChange={(v) => set({ userIds: v })} searchable />
          <MultiSelect
            label={t('ab.a.channels')}
            data={[
              { value: 'inapp', label: 'App' },
              { value: 'whatsapp', label: 'WhatsApp' },
            ]}
            value={a.channels ?? ['inapp']}
            onChange={(v) => set({ channels: v as ('inapp' | 'whatsapp')[] })}
          />
          <Select label={t('ab.a.group')} data={refs.groups} value={a.whatsappGroupId ?? null} onChange={(v) => set({ whatsappGroupId: v })} searchable clearable />
        </Stack>
      );
    default:
      return null;
  }
}

function whoMode(a: ButtonAudience | null): 'all' | 'roles' | 'users' | 'teams' {
  return a?.mode ?? 'all';
}

/** Make or change one button: name, look, places, who, actions, then check and save. */
export function ActionButtonEditor({
  opened,
  onClose,
  initial,
  presetChainId,
}: {
  opened: boolean;
  onClose: () => void;
  initial: SavedButton | null;
  presetChainId?: string | null;
}) {
  const { t } = useTe();
  const queryClient = useQueryClient();
  const refs = useRefs();
  const [b, setB] = useState<ButtonSetup>(EMPTY);
  const [check, setCheck] = useState<ButtonPreview | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!opened) return;
    setCheck(null);
    if (initial) {
      setB({
        label: initial.label,
        icon: initial.icon,
        color: initial.color,
        sortOrder: initial.sortOrder,
        places: initial.places,
        audience: initial.audience,
        actions: initial.actions,
        confirmText: initial.confirmText,
        chainId: initial.chainId,
        active: initial.active,
      });
    } else {
      setB({
        ...EMPTY,
        chainId: presetChainId ?? null,
        actions: presetChainId ? [{ type: 'start_chain', chainId: presetChainId }] : EMPTY.actions,
      });
    }
  }, [opened, initial, presetChainId]);

  const set = (patch: Partial<ButtonSetup>) => {
    setCheck(null);
    setB((prev) => ({ ...prev, ...patch }));
  };
  const setAction = (i: number, next: ButtonActionSetup) => set({ actions: b.actions.map((x, j) => (j === i ? next : x)) });

  const places = useMemo(() => new Set(b.places.map((p) => p.place)), [b.places]);
  const togglePlace = (p: ButtonPlace, on: boolean) =>
    set({ places: on ? [...b.places, { place: p }] : b.places.filter((x) => x.place !== p) });
  const placeChain = (p: ButtonPlace) => b.places.find((x) => x.place === p)?.chainId ?? null;
  const setPlace = (p: ButtonPlace, patch: { chainId?: string | null; stepKey?: string | null }) =>
    set({ places: b.places.map((x) => (x.place === p ? { ...x, ...patch } : x)) });

  const runCheck = async () => {
    try {
      setCheck(await ActionButtonsApi.preview({ ...b, ...(initial ? { id: initial.id } : {}) }));
    } catch (err) {
      notifications.show({ color: 'red', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      if (initial) await ActionButtonsApi.update(initial.id, b);
      else await ActionButtonsApi.create(b);
      notifications.show({ color: 'green', message: t('ab.saved') });
      void queryClient.invalidateQueries({ queryKey: [LIST_KEY] });
      void queryClient.invalidateQueries({ queryKey: [MY_BUTTONS_KEY] });
      onClose();
    } catch (err) {
      notifications.show({ color: 'red', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const mode = whoMode(b.audience);
  return (
    <Drawer opened={opened} onClose={onClose} position="right" size="lg" title={initial ? t('ab.f.editTitle') : t('ab.f.newTitle')}>
      <Stack gap="md">
        <Card withBorder padding="sm">
          <Text size="xs" c="dimmed" mb={6}>
            {t('ab.f.preview')}
          </Text>
          <Button color={buttonColor(b.color)} leftSection={<ButtonIcon name={b.icon} fallback={b.actions[0]?.type} />}>
            {b.label || '…'}
          </Button>
        </Card>

        <TextInput label={t('ab.f.label')} maxLength={40} value={b.label} onChange={(e) => set({ label: e.currentTarget.value })} required />
        <Group grow>
          <Select
            label={t('ab.f.icon')}
            data={BUTTON_ICONS.map((i) => ({ value: i, label: i }))}
            value={b.icon}
            onChange={(v) => set({ icon: v })}
            clearable
            renderOption={({ option }) => (
              <Group gap="xs">
                <ButtonIcon name={option.value} />
                {option.label}
              </Group>
            )}
          />
          <Select label={t('ab.f.color')} data={[...BUTTON_COLORS]} value={b.color} onChange={(v) => set({ color: v })} clearable />
        </Group>

        <Divider label={t('ab.f.places')} labelPosition="left" />
        <Stack gap={6}>
          {BUTTON_PLACES.map((p) => (
            <Stack key={p} gap={4}>
              <Switch label={t(`ab.place.${p}` as TeKey)} checked={places.has(p)} onChange={(e) => togglePlace(p, e.currentTarget.checked)} />
              {places.has(p) && (p === 'records' || p === 'task') && (
                <Group grow pl="xl">
                  <Select
                    size="xs"
                    data={[{ value: '', label: t('ab.place.anyChain') }, ...refs.chains]}
                    value={placeChain(p) ?? ''}
                    onChange={(v) => setPlace(p, { chainId: v || null, stepKey: null })}
                  />
                  {p === 'task' && placeChain(p) && (
                    <Select
                      size="xs"
                      data={[{ value: '', label: t('ab.place.anyStep') }, ...refs.chainSteps(placeChain(p))]}
                      value={b.places.find((x) => x.place === 'task')?.stepKey ?? ''}
                      onChange={(v) => setPlace(p, { stepKey: v || null })}
                    />
                  )}
                </Group>
              )}
            </Stack>
          ))}
        </Stack>

        <Divider label={t('ab.f.who')} labelPosition="left" />
        <SegmentedControl
          value={mode}
          onChange={(v) =>
            set({
              audience:
                v === 'all'
                  ? null
                  : v === 'roles'
                    ? { mode: 'roles', roles: ['agent'] }
                    : v === 'users'
                      ? { mode: 'users', userIds: [] }
                      : { mode: 'teams', teamIds: [] },
            })
          }
          data={(['all', 'roles', 'users', 'teams'] as const).map((v) => ({ value: v, label: t(`ab.who.${v}` as TeKey) }))}
        />
        {b.audience?.mode === 'roles' && (
          <MultiSelect
            data={(['owner', 'admin', 'manager', 'agent'] as const).map((r) => ({ value: r, label: t(`ab.role.${r}` as TeKey) }))}
            value={b.audience.roles}
            onChange={(v) => set({ audience: { mode: 'roles', roles: v as ('owner' | 'admin' | 'manager' | 'agent')[] } })}
          />
        )}
        {b.audience?.mode === 'users' && (
          <MultiSelect data={refs.members} value={b.audience.userIds} onChange={(v) => set({ audience: { mode: 'users', userIds: v } })} searchable />
        )}
        {b.audience?.mode === 'teams' && (
          <MultiSelect data={refs.teams} value={b.audience.teamIds} onChange={(v) => set({ audience: { mode: 'teams', teamIds: v } })} searchable />
        )}

        <Divider label={t('ab.f.actions')} labelPosition="left" />
        <Text size="xs" c="dimmed">
          {t('ab.f.tokens', { list: TOKENS })}
        </Text>
        {b.actions.map((a, i) => (
          <Card key={i} withBorder padding="sm">
            <Group justify="space-between" mb="xs">
              <Select
                data={BUTTON_ACTION_TYPES.map((x) => ({ value: x, label: t(`ab.act.${x}` as TeKey) }))}
                value={a.type}
                onChange={(v) => v && setAction(i, { type: v as ButtonActionType })}
                style={{ flex: 1 }}
              />
              {b.actions.length > 1 && (
                <ActionIcon variant="subtle" color="red" onClick={() => set({ actions: b.actions.filter((_, j) => j !== i) })} aria-label={t('ab.f.removeStep')}>
                  <IconTrash size={16} />
                </ActionIcon>
              )}
            </Group>
            <ActionFields key={`${i}-${a.type}`} a={a} onChange={(next) => setAction(i, next)} refs={refs} />
          </Card>
        ))}
        {b.actions.length < 3 && (
          <Button variant="subtle" leftSection={<IconPlus size={16} />} onClick={() => set({ actions: [...b.actions, { type: 'open_page' }] })}>
            {t('ab.f.addAction')}
          </Button>
        )}

        <Divider />
        <TextInput label={t('ab.f.confirm')} description={t('ab.f.confirmHint')} value={b.confirmText ?? ''} onChange={(e) => set({ confirmText: e.currentTarget.value || null })} />
        <Select label={t('ab.f.chain')} description={t('ab.f.chainHint')} data={refs.chains} value={b.chainId} onChange={(v) => set({ chainId: v })} clearable />
        <Switch label={t('ab.f.active')} checked={b.active} onChange={(e) => set({ active: e.currentTarget.checked })} />

        {check && (
          <Alert color={check.ok ? 'green' : 'orange'} title={check.ok ? t('ab.f.ok') : undefined}>
            <Stack gap={4}>
              {check.problems.map((p, i) => (
                <Text key={i} size="sm">
                  • {p}
                </Text>
              ))}
              <Text size="sm">
                {t('ab.f.seenBy', { n: check.seenBy.count })}
                {check.seenBy.names.length ? `: ${check.seenBy.names.join(', ')}` : ''}
              </Text>
            </Stack>
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={() => void runCheck()}>
            {t('ab.f.check')}
          </Button>
          <Button loading={saving} disabled={!b.label.trim()} onClick={() => void save()}>
            {t('ab.f.save')}
          </Button>
        </Group>
      </Stack>
    </Drawer>
  );
}

/** The owner's list of buttons (all, or one chain's), with add / edit / order / delete. */
export function ActionButtonsList({ chainId, compact = false }: { chainId?: string | null; compact?: boolean }) {
  const { t } = useTe();
  const queryClient = useQueryClient();
  const [place, setPlace] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: [LIST_KEY, chainId ?? null, place],
    queryFn: () => ActionButtonsApi.list({ chainId, place }),
    retry: false,
  });
  const [editing, setEditing] = useState<SavedButton | null>(null);
  const [open, setOpen] = useState(false);
  const rows = data?.data ?? [];
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: [LIST_KEY] });
    void queryClient.invalidateQueries({ queryKey: [MY_BUTTONS_KEY] });
  };
  const move = async (i: number, d: -1 | 1) => {
    const ids = rows.map((r) => r.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await ActionButtonsApi.reorder(ids);
    refresh();
  };
  const remove = async (b: SavedButton) => {
    if (!(await askConfirm(t('ab.deleteConfirm', { name: b.label }), { danger: true }))) return;
    await ActionButtonsApi.remove(b.id);
    notifications.show({ color: 'green', message: t('ab.deleted') });
    refresh();
  };

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        {!compact ? (
          <Select
            placeholder={t('ab.allPlaces')}
            data={BUTTON_PLACES.map((p) => ({ value: p, label: t(`ab.place.${p}` as TeKey) }))}
            value={place}
            onChange={setPlace}
            clearable
            w={220}
          />
        ) : (
          <span />
        )}
        <Button
          leftSection={<IconPlus size={16} />}
          onClick={() => {
            setEditing(null);
            setOpen(true);
          }}
        >
          {t('ab.add')}
        </Button>
      </Group>
      {!isLoading && !rows.length && (
        <Card withBorder padding="md">
          <Text fw={600}>{t('ab.empty')}</Text>
          <Text size="sm" c="dimmed">
            {t('ab.emptyExample')}
          </Text>
        </Card>
      )}
      {rows.map((b, i) => (
        <Card key={b.id} withBorder padding="sm">
          <Group justify="space-between" wrap="nowrap" align="flex-start">
            <Stack gap={4} style={{ minWidth: 0 }}>
              <Group gap="xs">
                <Button size="xs" color={buttonColor(b.color)} leftSection={<ButtonIcon name={b.icon} fallback={b.actions[0]?.type} size={14} />}>
                  {b.label}
                </Button>
                <Badge color={b.working ? 'green' : b.active ? 'orange' : 'gray'} variant="light">
                  {b.working ? t('ab.working') : b.active ? `${b.problems.length} !` : t('ab.off')}
                </Badge>
              </Group>
              <Text size="xs" c="dimmed">
                {b.places.map((p) => t(`ab.place.${p.place}` as TeKey)).join(' · ')} — {b.actions.map((a) => t(`ab.act.${a.type}` as TeKey)).join(' → ')}
              </Text>
              {b.problems.map((p, k) => (
                <Text key={k} size="xs" c="orange">
                  • {p}
                </Text>
              ))}
              {b.pressCount > 0 && (
                <Text size="xs" c="dimmed">
                  {t('ab.pressed', { n: b.pressCount })}
                </Text>
              )}
            </Stack>
            <Group gap={2} wrap="nowrap">
              <ActionIcon variant="subtle" onClick={() => void move(i, -1)} disabled={i === 0} aria-label="Up">
                <IconArrowUp size={16} />
              </ActionIcon>
              <ActionIcon variant="subtle" onClick={() => void move(i, 1)} disabled={i === rows.length - 1} aria-label="Down">
                <IconArrowDown size={16} />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                onClick={() => {
                  setEditing(b);
                  setOpen(true);
                }}
                aria-label={t('ab.edit')}
              >
                <IconPencil size={16} />
              </ActionIcon>
              <ActionIcon variant="subtle" color="red" onClick={() => void remove(b)} aria-label={t('ab.delete')}>
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          </Group>
        </Card>
      ))}
      <ActionButtonEditor opened={open} onClose={() => setOpen(false)} initial={editing} presetChainId={chainId} />
    </Stack>
  );
}

/** Chain editor section: this chain's buttons (replaces the old Tasks-page entry points). */
export function ChainButtonsSection({ chainId }: { chainId: string }) {
  const { t } = useTe();
  return (
    <Stack gap="xs">
      <Title order={4}>{t('ab.chainSection')}</Title>
      <Text size="sm" c="dimmed">
        {t('ab.chainHint')}
      </Text>
      <ActionButtonsList chainId={chainId} compact />
    </Stack>
  );
}
