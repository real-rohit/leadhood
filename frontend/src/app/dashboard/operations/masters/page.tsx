'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { Suspense, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Accordion,
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  NumberInput,
  Popover,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  TagsInput,
  Table,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowLeft,
  IconBuildingFactory2,
  IconCheck,
  IconDiamond,
  IconExternalLink,
  IconGitMerge,
  IconListDetails,
  IconPencil,
  IconPlus,
  IconSearch,
  IconTool,
  IconUsers,
  IconX,
} from '@tabler/icons-react';
import { PageIntro } from '@/components/operations/PageIntro';
import { useOpsNavLabels } from '@/components/operations/opsNav';
import { useMyAccess } from '@/components/task-engine/settings/useTaskEngineRefs';
import { useT, type AppT } from '@/i18n/app';
import {
  OpsFormsService,
  OpsMastersService,
  type OpsFieldDefinition,
  type OpsMasterItem,
  type OpsMasterNewName,
  type OpsMasterConversionPreview,
} from '@/services/operations.service';
import { describeStoredAnswer, isDisplayFieldType } from '@/components/operations/ops-field-types';

/** Masters: lists the forms pick from (quality, factory, machine…), each item with its details. */
export default function MastersPage() {
  return (
    <Suspense fallback={<Center h={300}><Loader /></Center>}>
      <Masters />
    </Suspense>
  );
}

const INLINE_TYPES = new Set(['text', 'textarea', 'phone', 'number', 'integer', 'select', 'boolean']);
const SKIP_TYPES = new Set(['group', 'subform', 'grid']);

function errorText(err: unknown, t: AppT) {
  const msg = (err as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  return typeof msg === 'string' && msg ? msg : t('webMasters.saveFailed');
}

function Masters() {
  const params = useSearchParams();
  const id = params.get('id');
  return id ? <MasterTable formId={id} /> : <MasterList />;
}

// --- list of masters ---------------------------------------------------------

function MasterList() {
  const { t } = useT();
  const { label } = useOpsNavLabels();
  const router = useRouter();
  const canEdit = useMyAccess().can('forms');
  const masters = useQuery({ queryKey: ['ops-masters'], queryFn: () => OpsMastersService.list() });
  const list = masters.data?.data ?? [];
  const [creating, setCreating] = useState(false);
  const empty = !masters.isLoading && list.length === 0;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <PageIntro title={label('ops-masters', t('webMasters.nav'))} line={t('webMasters.intro')} />
        {canEdit && !empty && !creating && (
          <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
            {t('webMasters.newBtn')}
          </Button>
        )}
      </Group>

      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {([
          ['webMasters.how1T', 'webMasters.how1'],
          ['webMasters.how2T', 'webMasters.how2'],
          ['webMasters.how3T', 'webMasters.how3'],
        ] as const).map(([title, line]) => (
          <Card key={title} withBorder radius="md" padding="md">
            <Text fw={600} size="sm">{t(title)}</Text>
            <Text size="sm" c="dimmed">{t(line)}</Text>
          </Card>
        ))}
      </SimpleGrid>

      {masters.isLoading ? (
        <Center h={160}><Loader /></Center>
      ) : (
        list.length > 0 && (
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
            {list.map((m) => (
              <Card key={m.id} withBorder radius="md" padding="md">
                <Stack gap={6}>
                  <Group justify="space-between" wrap="nowrap">
                    <Text fw={600} truncate>{m.name}</Text>
                    {m.status !== 'published' && <Badge color="yellow" variant="light">{m.status}</Badge>}
                  </Group>
                  <Group gap={6}>
                    <Badge variant="light">{t('webMasters.items', { count: m.activeItems })}</Badge>
                    {m.inactiveItems > 0 && (
                      <Badge variant="light" color="gray">{t('webMasters.inactiveCount', { count: m.inactiveItems })}</Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed">
                    {m.usedBy.length
                      ? `${t('webMasters.usedBy')}: ${m.usedBy.map((u) => `${u.formName} · ${u.question}`).join(', ')}`
                      : t('webMasters.usedNowhere')}
                  </Text>
                  <Group justify="flex-end">
                    <Button size="xs" variant="light" leftSection={<IconListDetails size={14} />}
                      onClick={() => router.push(`/dashboard/operations/masters?id=${m.id}`)}>
                      {t('webMasters.open')}
                    </Button>
                  </Group>
                </Stack>
              </Card>
            ))}
          </SimpleGrid>
        )
      )}

      {canEdit && (empty || creating) && (
        <NewMaster onCancel={empty ? undefined : () => setCreating(false)} />
      )}
      {canEdit && !masters.isLoading && (
        <Accordion variant="contained" radius="md">
          <Accordion.Item value="form">
            <Accordion.Control>{t('webMasters.fromForm')}</Accordion.Control>
            <Accordion.Panel>
              <MakeMaster existing={new Set(list.map((m) => m.id))} />
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      )}
    </Stack>
  );
}

const PRESETS = [
  { id: 'Quality', icon: IconDiamond, details: ['dCategory', 'dRate'] },
  { id: 'Factory', icon: IconBuildingFactory2, details: ['dLocation'] },
  { id: 'Machine', icon: IconTool, details: ['dType', 'dCapacity'] },
  { id: 'Party', icon: IconUsers, details: ['dPhone', 'dCity'] },
  { id: 'Other', icon: IconPlus, details: ['dNotes'] },
] as const;

/** Guided start: name the list and its details; the form behind it is made for the owner. */
function NewMaster({ onCancel }: { onCancel?: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const [preset, setPreset] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [details, setDetails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const pick = (p: (typeof PRESETS)[number]) => {
    setPreset(p.id);
    setName(p.id === 'Other' ? '' : t(`webMasters.preset${p.id}`));
    setDetails(p.details.map((d) => t(`webMasters.${d}`)));
  };

  const create = async () => {
    const title = name.trim();
    if (!title) return;
    setBusy(true);
    try {
      const keys = new Set<string>(['name']);
      const fields: OpsFieldDefinition[] = [
        { key: 'name', label: t('webMasters.nameOf', { name: title }), type: 'text', required: true, unique: true },
      ];
      for (const d of details.map((x) => x.trim()).filter(Boolean)) {
        const base = d.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'detail';
        let key = base;
        for (let i = 2; keys.has(key); i++) key = `${base}_${i}`;
        keys.add(key);
        fields.push({ key, label: d, type: /rate|capacity|price|amount/i.test(d) ? 'number' : 'text' });
      }
      const form = await OpsFormsService.createForm({ name: title, fields });
      await OpsFormsService.publishForm(form.id);
      await OpsMastersService.setup(form.id, 'name');
      notifications.show({ color: 'green', message: t('webMasters.made', { name: title }) });
      await qc.invalidateQueries({ queryKey: ['ops-masters'] });
      router.push(`/dashboard/operations/masters?id=${form.id}`);
    } catch (err) {
      notifications.show({ color: 'red', message: errorText(err, t) || t('webMasters.createFailed') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack gap="md">
        <div>
          <Title order={4}>{t('webMasters.newTitle')}</Title>
          <Text size="sm" c="dimmed">{t('webMasters.newHelp')}</Text>
        </div>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 5 }}>
          {PRESETS.map((p) => {
            const Icon = p.icon;
            const on = preset === p.id;
            return (
              <UnstyledButton key={p.id} onClick={() => pick(p)}>
                <Card withBorder radius="md" padding="sm" h="100%"
                  style={{ borderColor: on ? 'var(--mantine-primary-color-filled)' : undefined, borderWidth: on ? 2 : 1 }}>
                  <Group gap={8} mb={4} wrap="nowrap">
                    <ThemeIcon variant="light" size="md"><Icon size={16} /></ThemeIcon>
                    <Text fw={600} size="sm">{t(`webMasters.preset${p.id}`)}</Text>
                  </Group>
                  <Text size="xs" c="dimmed">{t(`webMasters.preset${p.id}D`)}</Text>
                </Card>
              </UnstyledButton>
            );
          })}
        </SimpleGrid>
        {preset && (
          <>
            <TextInput label={t('webMasters.listName')} placeholder={t('webMasters.listNamePh')} value={name}
              onChange={(e) => setName(e.currentTarget.value)} maw={420} />
            <TagsInput label={t('webMasters.detailsLabel')} description={t('webMasters.detailsHelp')}
              value={details} onChange={setDetails} maw={560} />
            <Group>
              <Button onClick={create} loading={busy} disabled={!name.trim()}>{t('webMasters.createBtn')}</Button>
              {onCancel && <Button variant="default" onClick={onCancel}>{t('webMasters.cancel')}</Button>}
            </Group>
          </>
        )}
      </Stack>
    </Card>
  );
}

function MakeMaster({ existing }: { existing: Set<string> }) {
  const { t } = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const forms = useQuery({ queryKey: ['ops-forms-for-masters'], queryFn: () => OpsFormsService.listForms() });
  const [formId, setFormId] = useState<string | null>(null);
  const [nameKey, setNameKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const options = (forms.data ?? [])
    .filter((f) => f.status !== 'archived' && !existing.has(f.id))
    .map((f) => ({ value: f.id, label: f.name }));
  const form = (forms.data ?? []).find((f) => f.id === formId);
  const textQuestions = (form?.fields ?? []).filter((f) => f.type === 'text' && f.key);

  const make = async () => {
    if (!formId || !nameKey) return;
    setBusy(true);
    try {
      await OpsMastersService.setup(formId, nameKey);
      notifications.show({ color: 'green', message: t('webMasters.made', { name: form?.name ?? '' }) });
      await qc.invalidateQueries({ queryKey: ['ops-masters'] });
      router.push(`/dashboard/operations/masters?id=${formId}`);
    } catch (err) {
      notifications.show({ color: 'red', message: errorText(err, t) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">{t('webMasters.makeHelp')}</Text>
        <Group align="flex-end" gap="sm">
          <Select
            label={t('webMasters.form')}
            placeholder={t('webMasters.pickForm')}
            data={options}
            value={formId}
            onChange={(v) => {
              setFormId(v);
              const f = (forms.data ?? []).find((x) => x.id === v);
              setNameKey((f?.fields ?? []).find((q) => q.type === 'text' && q.key)?.key ?? null);
            }}
            searchable
            w={280}
          />
          <Select
            label={t('webMasters.nameQuestion')}
            data={textQuestions.map((q) => ({ value: q.key, label: q.label || q.key }))}
            value={nameKey}
            onChange={setNameKey}
            disabled={!formId || textQuestions.length === 0}
            w={240}
          />
          <Button onClick={make} loading={busy} disabled={!formId || !nameKey}>
            {t('webMasters.makeBtn')}
          </Button>
        </Group>
        {formId && textQuestions.length === 0 && (
          <Text size="sm" c="orange">{t('webMasters.noTextQuestion')}</Text>
        )}
      </Stack>
    </>
  );
}

// --- one master: its items as an editable table ------------------------------

function MasterTable({ formId }: { formId: string }) {
  const { t } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const canEdit = useMyAccess().can('forms');
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const key = ['ops-master', formId, q.trim(), showInactive];
  const detail = useQuery({
    queryKey: key,
    queryFn: () => OpsMastersService.get(formId, { q: q.trim(), inactive: showInactive }),
    placeholderData: (prev) => prev,
  });
  const data = detail.data;
  const columns = useMemo(() => {
    const fields = data?.form.fields ?? [];
    const name = fields.find((f) => f.key === data?.nameKey);
    const rest = fields.filter(
      (f) => f.key && f.key !== data?.nameKey && !isDisplayFieldType(f.type) && !SKIP_TYPES.has(f.type),
    );
    return name ? [name, ...rest] : rest;
  }, [data]);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['ops-master', formId] });
    qc.invalidateQueries({ queryKey: ['ops-masters'] });
  };
  const published = data?.form.status === 'published';

  if (detail.isLoading) return <Center h={300}><Loader /></Center>;
  if (!data) {
    return (
      <Stack>
        <BackLink onClick={() => router.push(pathname)} t={t} />
        <Text c="dimmed">{t('webMasters.notFound')}</Text>
      </Stack>
    );
  }

  const publish = async () => {
    try {
      await OpsFormsService.publishForm(formId);
      refresh();
    } catch (err) {
      notifications.show({ color: 'red', message: errorText(err, t) });
    }
  };

  const addAliasQuestion = async () => {
    try {
      await OpsMastersService.setup(formId, data.nameKey);
      refresh();
    } catch (err) {
      notifications.show({ color: 'red', message: errorText(err, t) });
    }
  };

  const stop = async () => {
    if (!(await askConfirm(t('webMasters.stopConfirm', { name: data.form.name }), { danger: true }))) return;
    try {
      await OpsMastersService.setup(formId, null);
      notifications.show({ message: t('webMasters.stopped', { name: data.form.name }) });
      await qc.invalidateQueries({ queryKey: ['ops-masters'] });
      router.push(pathname);
    } catch (err) {
      notifications.show({ color: 'red', message: errorText(err, t) });
    }
  };

  return (
    <Stack gap="md">
      <BackLink onClick={() => router.push(pathname)} t={t} />
      <Group justify="space-between" align="flex-start">
        <PageIntro title={data.form.name} line={data.form.description || t('webMasters.intro')} />
        {canEdit && (
          <Group gap="xs">
            <Button variant="default" size="xs" leftSection={<IconPencil size={14} />}
              onClick={() => router.push(`/dashboard/operations/forms/builder?id=${formId}`)}>
              {t('webMasters.addDetail')}
            </Button>
            <Button variant="subtle" color="red" size="xs" onClick={stop}>{t('webMasters.stop')}</Button>
          </Group>
        )}
      </Group>

      {canEdit && !(data.form.fields ?? []).some((f) => f.key === data.aliasKey) && (
        <Alert color="blue">
          <Group justify="space-between">
            <Text size="sm">{t('webMasters.noAlias')}</Text>
            <Button size="xs" onClick={addAliasQuestion}>{t('webMasters.addAlias')}</Button>
          </Group>
        </Alert>
      )}

      {canEdit && data.newNames.length > 0 && (
        <NewNames formId={formId} names={data.newNames} items={data.items} nameKey={data.nameKey}
          aliasKey={data.aliasKey} onDone={refresh} />
      )}

      {canEdit && published && (
        <ConvertQuestion masterId={formId} masterFields={data.form.fields} onDone={refresh} />
      )}

      {!published && (
        <Alert color="yellow">
          <Group justify="space-between">
            <Text size="sm">{t('webMasters.draft')}</Text>
            {canEdit && data.form.status === 'draft' && <Button size="xs" onClick={publish}>{t('webMasters.publish')}</Button>}
          </Group>
        </Alert>
      )}

      <Group justify="space-between">
        <Group gap="sm">
          <TextInput
            leftSection={<IconSearch size={14} />}
            placeholder={t('webMasters.search')}
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            w={260}
          />
          <Switch label={t('webMasters.showInactive')} checked={showInactive}
            onChange={(e) => setShowInactive(e.currentTarget.checked)} />
        </Group>
        {canEdit && published && (
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setAdding(true)} disabled={adding}>
            {t('webMasters.add')}
          </Button>
        )}
      </Group>

      <Table.ScrollContainer minWidth={600}>
        <Table striped highlightOnHover verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              {columns.map((c) => <Table.Th key={c.key}>{c.label || c.key}</Table.Th>)}
              <Table.Th>
                <Tooltip label={t('webMasters.activeHelp')} multiline w={240}>
                  <span>{t('webMasters.active')}</span>
                </Tooltip>
              </Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {adding && (
              <ItemRow
                formId={formId}
                columns={columns}
                nameKey={data.nameKey}
                canEdit
                startEditing
                onDone={() => { setAdding(false); refresh(); }}
                onCancel={() => setAdding(false)}
              />
            )}
            {data.items.map((item) => (
              <ItemRow
                key={item.id}
                formId={formId}
                item={item}
                columns={columns}
                nameKey={data.nameKey}
                canEdit={canEdit && published}
                others={data.items.filter((o) => o.id !== item.id && o.active)}
                onDone={refresh}
              />
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {data.items.length === 0 && !adding && (
        <Text c="dimmed" size="sm">{q.trim() ? t('webMasters.noMatch') : t('webMasters.noItems')}</Text>
      )}
    </Stack>
  );
}

/** Names the bot, MCP or an import used that match no item: add as an item, add as another spelling, or drop. */
function NewNames({
  formId,
  names,
  items,
  nameKey,
  onDone,
}: {
  formId: string;
  names: OpsMasterNewName[];
  items: OpsMasterItem[];
  nameKey: string;
  aliasKey: string;
  onDone: () => void;
}) {
  const { t } = useT();
  const [busy, setBusy] = useState<string | null>(null);
  const [target, setTarget] = useState<Record<string, string | null>>({});
  const options = items.filter((i) => i.active).map((i) => ({ value: i.id, label: i.name }));

  const run = async (name: string, job: () => Promise<unknown>, done: string) => {
    setBusy(name);
    try {
      await job();
      notifications.show({ color: 'green', message: done });
      onDone();
    } catch (err) {
      notifications.show({ color: 'red', message: errorText(err, t) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="xs">
        <Title order={5}>{t('webMasters.newNames')}</Title>
        <Text size="sm" c="dimmed">{t('webMasters.newNamesHelp')}</Text>
        {names.map((n) => (
          <Group key={n.name} gap="sm" wrap="wrap">
            <Text fw={600} size="sm" w={180} truncate>{n.name}</Text>
            <Badge variant="light" color="gray">{t('webMasters.seen', { count: n.count })}</Badge>
            <Select size="xs" placeholder={t('webMasters.sameAs')} data={options} searchable clearable w={200}
              value={target[n.name] ?? null} onChange={(v) => setTarget((s) => ({ ...s, [n.name]: v }))} />
            <Button size="xs" variant="light" disabled={!target[n.name]} loading={busy === n.name}
              onClick={() => run(n.name, () => OpsMastersService.addAlias(formId, target[n.name]!, n.name),
                t('webMasters.aliasAdded', { name: n.name }))}>
              {t('webMasters.addAsSpelling')}
            </Button>
            <Button size="xs" variant="light" color="green" loading={busy === n.name}
              onClick={() => run(n.name, () => OpsMastersService.addItem(formId, { [nameKey]: n.name }),
                t('webMasters.added', { name: n.name }))}>
              {t('webMasters.addAsItem')}
            </Button>
            <Button size="xs" variant="subtle" color="gray" loading={busy === n.name}
              onClick={() => run(n.name, () => OpsMastersService.dismissNewName(formId, n.name), t('webMasters.dismissed'))}>
              {t('webMasters.dismiss')}
            </Button>
          </Group>
        ))}
      </Stack>
    </Card>
  );
}

/** Turn a typed question of a form into a pick from this master; old answers become links. */
function ConvertQuestion({
  masterId,
  masterFields,
  onDone,
}: {
  masterId: string;
  masterFields: OpsFieldDefinition[];
  onDone: () => void;
}) {
  const { t } = useT();
  const forms = useQuery({ queryKey: ['ops-forms-for-masters'], queryFn: () => OpsFormsService.listForms() });
  const [open, setOpen] = useState(false);
  const [formId, setFormId] = useState<string | null>(null);
  const [fieldKey, setFieldKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<OpsMasterConversionPreview | null>(null);
  const [map, setMap] = useState<Record<string, string | null>>({});
  const [acceptSpelling, setAcceptSpelling] = useState(true);
  const [fill, setFill] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);
  const [undoId, setUndoId] = useState<string | null>(null);
  const items = useQuery({
    queryKey: ['ops-master', masterId, '', false],
    queryFn: () => OpsMastersService.get(masterId, {}),
    enabled: open,
  });
  const form = (forms.data ?? []).find((f) => f.id === formId);
  const questions = (form?.fields ?? []).filter((f) => ['select', 'text'].includes(f.type) && f.key);
  const itemOptions = (items.data?.items ?? []).map((i) => ({ value: i.id, label: i.name }));
  const fillTargets = (form?.fields ?? []).filter(
    (f) => ['select', 'text'].includes(f.type) && f.key && f.key !== fieldKey,
  );
  const detailQuestions = masterFields.filter(
    (f) => f.key && f.key !== items.data?.nameKey && f.key !== items.data?.aliasKey,
  );

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    try {
      await job();
    } catch (err) {
      notifications.show({ color: 'red', message: errorText(err, t) });
    } finally {
      setBusy(false);
    }
  };

  const doPreview = () =>
    run(async () => {
      const out = await OpsMastersService.previewConversion({ formId: formId!, fieldKey: fieldKey!, masterId });
      setPreview(out);
      setMap({});
      setUndoId(null);
    });

  const unresolved = (preview?.rows ?? []).filter((r) => {
    if (map[r.value]) return false;
    if (r.kind === 'exact' || r.kind === 'alias') return false;
    if (r.kind === 'spelling') return !acceptSpelling;
    return true;
  });

  const apply = () =>
    run(async () => {
      if (!preview || !(await askConfirm(t('webMasters.convertConfirm', { count: preview.answers })))) return;
      const mappings: Record<string, string> = {};
      for (const [k, v] of Object.entries(map)) if (v) mappings[k] = v;
      const fillMap: Record<string, string> = {};
      for (const [k, v] of Object.entries(fill)) if (v) fillMap[k] = v;
      const out = await OpsMastersService.applyConversion({
        formId: formId!, fieldKey: fieldKey!, masterId, mappings, acceptSpelling, fillMap,
      });
      notifications.show({ color: 'green', message: t('webMasters.converted', { count: out.slipsChanged }) });
      setUndoId(out.undoId);
      setPreview(null);
      onDone();
    });

  const undo = () =>
    run(async () => {
      if (!undoId) return;
      const out = await OpsMastersService.undoConversion(undoId);
      notifications.show({ message: t('webMasters.undone', { count: out.restored }) });
      setUndoId(null);
      onDone();
    });

  if (!open) {
    return (
      <Group>
        <Button variant="light" size="xs" onClick={() => setOpen(true)}>{t('webMasters.convert')}</Button>
      </Group>
    );
  }
  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={5}>{t('webMasters.convert')}</Title>
          <ActionIcon variant="subtle" onClick={() => setOpen(false)} aria-label={t('app.cancel')}><IconX size={16} /></ActionIcon>
        </Group>
        <Text size="sm" c="dimmed">{t('webMasters.convertHelp')}</Text>
        <Group align="flex-end" gap="sm">
          <Select label={t('webMasters.form')} placeholder={t('webMasters.pickForm')} searchable w={260}
            data={(forms.data ?? []).filter((f) => f.status !== 'archived' && f.id !== masterId).map((f) => ({ value: f.id, label: f.name }))}
            value={formId} onChange={(v) => { setFormId(v); setFieldKey(null); setPreview(null); }} />
          <Select label={t('webMasters.question')} searchable w={240}
            data={questions.map((q) => ({ value: q.key, label: q.label || q.key }))}
            value={fieldKey} onChange={(v) => { setFieldKey(v); setPreview(null); }} disabled={!formId} />
          <Button onClick={doPreview} loading={busy} disabled={!formId || !fieldKey}>{t('webMasters.previewBtn')}</Button>
        </Group>
        {undoId && (
          <Alert color="green">
            <Group justify="space-between">
              <Text size="sm">{t('webMasters.undoHelp')}</Text>
              <Button size="xs" variant="default" onClick={undo} loading={busy}>{t('webMasters.undoBtn')}</Button>
            </Group>
          </Alert>
        )}
        {preview && (
          <Stack gap="xs">
            <Group gap={6}>
              <Badge color="green" variant="light">{t('webMasters.tallyMatch', { count: preview.tally.exact + preview.tally.alias })}</Badge>
              <Badge color="yellow" variant="light">{t('webMasters.tallySpelling', { count: preview.tally.spelling })}</Badge>
              <Badge color="red" variant="light">{t('webMasters.tallyUnknown', { count: preview.tally.none })}</Badge>
            </Group>
            <Switch label={t('webMasters.acceptSpelling')} checked={acceptSpelling}
              onChange={(e) => setAcceptSpelling(e.currentTarget.checked)} />
            <Table.ScrollContainer minWidth={560}>
              <Table verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webMasters.typedAnswer')}</Table.Th>
                    <Table.Th>{t('webMasters.times')}</Table.Th>
                    <Table.Th>{t('webMasters.becomes')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {preview.rows.map((r) => (
                    <Table.Tr key={r.value}>
                      <Table.Td><Text size="sm">{r.value}</Text></Table.Td>
                      <Table.Td><Text size="sm">{r.count}</Text></Table.Td>
                      <Table.Td>
                        <Group gap="xs" wrap="nowrap">
                          {(r.kind === 'exact' || r.kind === 'alias') && !map[r.value] && (
                            <Badge color="green" variant="light">{r.itemName}</Badge>
                          )}
                          {r.kind === 'spelling' && !map[r.value] && (
                            <Badge color="yellow" variant="light">{r.itemName}?</Badge>
                          )}
                          <Select size="xs" w={220} clearable searchable
                            placeholder={r.kind === 'none' ? t('webMasters.pickItem') : t('webMasters.change')}
                            data={[{ value: '__new__', label: t('webMasters.createItem', { name: r.value }) }, ...itemOptions]}
                            value={map[r.value] ?? null}
                            onChange={(v) => setMap((m) => ({ ...m, [r.value]: v }))} />
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
            {detailQuestions.length > 0 && fillTargets.length > 0 && (
              <Stack gap={4}>
                <Text size="sm" fw={600}>{t('webMasters.fillTitle')}</Text>
                <Text size="xs" c="dimmed">{t('webMasters.fillHelp')}</Text>
                {detailQuestions.map((d) => (
                  <Group key={d.key} gap="xs">
                    <Text size="sm" w={160}>{d.label || d.key}</Text>
                    <Select size="xs" w={240} clearable placeholder={t('webMasters.fillInto')}
                      data={fillTargets.map((q) => ({ value: q.key, label: q.label || q.key }))}
                      value={Object.entries(fill).find(([, v]) => v === d.key)?.[0] ?? null}
                      onChange={(v) => setFill((f) => {
                        const next = { ...f };
                        for (const k of Object.keys(next)) if (next[k] === d.key) delete next[k];
                        if (v) next[v] = d.key;
                        return next;
                      })} />
                  </Group>
                ))}
              </Stack>
            )}
            <Group justify="flex-end">
              {unresolved.length > 0 && <Text size="sm" c="red">{t('webMasters.stillUnknown', { count: unresolved.length })}</Text>}
              <Button color="green" onClick={apply} loading={busy} disabled={unresolved.length > 0}>
                {t('webMasters.applyBtn')}
              </Button>
            </Group>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

function BackLink({ onClick, t }: { onClick: () => void; t: AppT }) {
  return (
    <Anchor size="sm" onClick={onClick} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <IconArrowLeft size={14} /> {t('webMasters.back')}
    </Anchor>
  );
}

function cellText(field: OpsFieldDefinition, value: unknown, t: AppT) {
  if (field.type === 'boolean') return value === true ? t('app.yes') : value === false ? t('app.no') : '';
  return describeStoredAnswer(value);
}

/** One item: shows its answers; in edit mode the simple questions become inputs. */
function ItemRow({
  formId,
  item,
  columns,
  nameKey,
  canEdit,
  startEditing = false,
  others = [],
  onDone,
  onCancel,
}: {
  formId: string;
  item?: OpsMasterItem;
  others?: OpsMasterItem[];
  columns: OpsFieldDefinition[];
  nameKey: string;
  canEdit: boolean;
  startEditing?: boolean;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const { t } = useT();
  const [editing, setEditing] = useState(startEditing);
  const [draft, setDraft] = useState<Record<string, unknown>>(item?.payload ?? {});
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const name = String(draft[nameKey] ?? '').trim();
    if (!name) {
      notifications.show({ color: 'red', message: t('webMasters.nameRequired') });
      return;
    }
    setBusy(true);
    try {
      const payload = { ...draft, [nameKey]: name };
      if (item) {
        await OpsMastersService.editItem(formId, item.id, payload);
        notifications.show({ color: 'green', message: t('webMasters.saved') });
      } else {
        await OpsMastersService.addItem(formId, payload);
        notifications.show({ color: 'green', message: t('webMasters.added', { name }) });
      }
      setEditing(false);
      onDone();
    } catch (err) {
      notifications.show({ color: 'red', message: errorText(err, t) });
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (active: boolean) => {
    if (!item) return;
    try {
      const out = await OpsMastersService.setActive(formId, item.id, active);
      notifications.show({
        message: active ? t('webMasters.madeActive', { name: out.name }) : t('webMasters.madeInactive', { name: out.name }),
      });
      onDone();
    } catch (err) {
      notifications.show({ color: 'red', message: errorText(err, t) });
    }
  };

  const cancel = () => {
    setDraft(item?.payload ?? {});
    setEditing(false);
    onCancel?.();
  };

  return (
    <Table.Tr style={item && !item.active ? { opacity: 0.55 } : undefined}>
      {columns.map((field) => (
        <Table.Td key={field.key} style={{ minWidth: field.key === nameKey ? 180 : 120 }}>
          {editing && INLINE_TYPES.has(field.type) ? (
            <CellInput field={field} value={draft[field.key]}
              onChange={(v) => setDraft((d) => ({ ...d, [field.key]: v }))} />
          ) : editing ? (
            <Tooltip label={t('webMasters.notInline')}>
              <Text size="sm" c="dimmed">{cellText(field, draft[field.key], t) || '—'}</Text>
            </Tooltip>
          ) : (
            <Text size="sm" fw={field.key === nameKey ? 600 : undefined}>
              {cellText(field, item?.payload[field.key], t)}
            </Text>
          )}
        </Table.Td>
      ))}
      <Table.Td>
        {item && (
          <Switch size="sm" checked={item.active} disabled={!canEdit} onChange={(e) => toggle(e.currentTarget.checked)}
            aria-label={t('webMasters.active')} />
        )}
      </Table.Td>
      <Table.Td>
        <Group gap={4} wrap="nowrap">
          {editing ? (
            <>
              <ActionIcon color="green" variant="light" onClick={save} loading={busy} aria-label={t('app.save')}>
                <IconCheck size={16} />
              </ActionIcon>
              <ActionIcon variant="subtle" onClick={cancel} aria-label={t('app.cancel')}>
                <IconX size={16} />
              </ActionIcon>
            </>
          ) : (
            canEdit && item && (
              <>
                <ActionIcon variant="subtle" onClick={() => { setDraft(item.payload); setEditing(true); }} aria-label={t('app.edit')}>
                  <IconPencil size={16} />
                </ActionIcon>
                <MergeInto formId={formId} item={item} others={others} onDone={onDone} />
                <Tooltip label={t('webMasters.fullEdit')}>
                  <ActionIcon variant="subtle" component="a"
                    href={`/dashboard/operations/forms/${formId}?mode=fill&edit=${item.id}`}
                    aria-label={t('webMasters.fullEdit')}>
                    <IconExternalLink size={16} />
                  </ActionIcon>
                </Tooltip>
              </>
            )
          )}
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

/** Merge this item into another one (same thing, spelled differently). Counts first, then asks. */
function MergeInto({
  formId,
  item,
  others,
  onDone,
}: {
  formId: string;
  item: OpsMasterItem;
  others: OpsMasterItem[];
  onDone: () => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const count = await OpsMastersService.mergeItems(formId, item.id, target, false);
      if (!(await askConfirm(t('webMasters.mergeConfirm', { from: count.from, into: count.into, count: count.slips })))) return;
      await OpsMastersService.mergeItems(formId, item.id, target, true);
      notifications.show({ color: 'green', message: t('webMasters.merged', { from: count.from, into: count.into }) });
      setOpen(false);
      onDone();
    } catch (err) {
      notifications.show({ color: 'red', message: errorText(err, t) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popover opened={open} onChange={setOpen} position="bottom-end" withArrow>
      <Popover.Target>
        <Tooltip label={t('webMasters.mergeInto')}>
          <ActionIcon variant="subtle" onClick={() => setOpen((o) => !o)} aria-label={t('webMasters.mergeInto')}>
            <IconGitMerge size={16} />
          </ActionIcon>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs" w={240}>
          <Text size="sm">{t('webMasters.mergeHelp', { name: item.name })}</Text>
          <Select size="xs" searchable placeholder={t('webMasters.pickItem')} value={target} onChange={setTarget}
            data={others.map((o) => ({ value: o.id, label: o.name }))} />
          <Button size="xs" color="red" disabled={!target} loading={busy} onClick={go}>{t('webMasters.mergeBtn')}</Button>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

function CellInput({
  field,
  value,
  onChange,
}: {
  field: OpsFieldDefinition;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  if (field.type === 'select') {
    return (
      <Select size="xs" data={field.options ?? []} value={value == null || value === '' ? null : String(value)}
        onChange={(v) => onChange(v ?? '')} clearable searchable />
    );
  }
  if (field.type === 'number' || field.type === 'integer') {
    return (
      <NumberInput size="xs" value={typeof value === 'number' ? value : value === '' || value == null ? '' : Number(value)}
        allowDecimal={field.type === 'number'}
        onChange={(v) => onChange(v === '' ? null : Number(v))} />
    );
  }
  if (field.type === 'boolean') {
    return <Switch size="sm" checked={value === true} onChange={(e) => onChange(e.currentTarget.checked)} />;
  }
  if (field.type === 'textarea') {
    return <Textarea size="xs" autosize minRows={1} value={String(value ?? '')} onChange={(e) => onChange(e.currentTarget.value)} />;
  }
  return <TextInput size="xs" value={String(value ?? '')} onChange={(e) => onChange(e.currentTarget.value)} />;
}
