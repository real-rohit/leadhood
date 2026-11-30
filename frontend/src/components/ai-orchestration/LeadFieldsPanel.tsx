'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Table,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { IconBolt, IconInfoCircle, IconLock, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import {
  LEAD_FIELD_KEY_RE,
  LEAD_FIELDS_QUERY_KEY,
  LeadFieldsService,
  useLeadFields,
  type LeadFieldDef,
  type LeadFieldRole,
  type LeadFieldType,
  type LeadFieldsView,
} from '@/services/lead-fields.service';
import { LEAD_FILTER_CATALOG_QUERY_KEY } from '@/services/lead-filter.service';
import { useT, type AppT } from '@/i18n/app';

const fieldTypes = (t: AppT): Array<{ value: LeadFieldType; label: string }> => [
  { value: 'string', label: t('webAi.ctypes.typeText') },
  { value: 'number', label: t('webAi.ctypes.typeNumber') },
  { value: 'boolean', label: t('webAi.ctypes.typeYesNo') },
  { value: 'enum', label: t('webAi.ctypes.typeChoice') },
  { value: 'date', label: t('app.date') },
];
const typeLabel = (t: AppT, type: LeadFieldType) => fieldTypes(t).find((x) => x.value === type)?.label || type;
const roleLabel = (r: string) => r.replace(/_/g, ' ');

/** A field in the editor; `isNew` = not saved yet, so its key may still change. */
type DraftField = LeadFieldDef & { uid: string; isNew: boolean };

let uidSeq = 0;
const nextUid = () => `lf-${++uidSeq}`;

const toDraft = (view: LeadFieldsView): DraftField[] =>
  view.fields.map((f) => ({ ...f, aliases: f.aliases || [], uid: nextUid(), isNew: false }));

const stripDraft = (fields: DraftField[]): LeadFieldDef[] =>
  fields.map((f) => {
    const out: LeadFieldDef = {
      key: f.key.trim(),
      label: f.label.trim(),
      type: f.type,
      aliases: f.aliases,
      storage: f.storage,
    };
    if (f.description?.trim()) out.description = f.description.trim();
    if (f.type === 'enum') out.options = f.options || [];
    if (f.role) out.role = f.role;
    return out;
  });

const isColumn = (f: LeadFieldDef) => f.storage !== 'facts';

const inputStyles = { input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' } };

/** Field editor modal (add or edit). Validates what the browser can; the server has the last word. */
function FieldModal({
  opened,
  initial,
  fields,
  roles,
  signalKeys,
  onClose,
  onDone,
}: {
  opened: boolean;
  initial: DraftField | null;
  fields: DraftField[];
  roles: string[];
  /** System signal keys — not usable as a field key or alias. */
  signalKeys: string[];
  onClose: () => void;
  onDone: (f: DraftField) => void;
}) {
  const { t } = useT();
  const [f, setF] = useState<DraftField | null>(initial);
  useEffect(() => setF(initial), [initial]);
  if (!f) return null;

  const column = isColumn(f);
  const others = fields.filter((o) => o.uid !== f.uid);
  const key = f.key.trim();
  const otherNames = new Map<string, string>();
  for (const o of others) {
    otherNames.set(o.key.toLowerCase(), o.label || o.key);
    for (const a of o.aliases) otherNames.set(a.toLowerCase(), o.label || o.key);
  }
  const isSignal = (name: string) => signalKeys.some((s) => s.toLowerCase() === name.toLowerCase());
  const keyError = !key
    ? t('app.required')
    : !LEAD_FIELD_KEY_RE.test(key)
      ? t('webAi.fields.keyFormat')
      : isSignal(key)
        ? t('webAi.fields.keyIsSignal', { key })
        : otherNames.has(key.toLowerCase())
          ? t('webAi.fields.keyUsedBy', { name: otherNames.get(key.toLowerCase()) })
          : null;
  const badAliases = f.aliases.filter((a) => !LEAD_FIELD_KEY_RE.test(a));
  const signalAliases = f.aliases.filter(isSignal);
  const clashAliases = f.aliases.filter((a) => otherNames.has(a.toLowerCase()));
  const aliasError = badAliases.length
    ? t('webAi.fields.aliasInvalid', { names: badAliases.join(', ') })
    : signalAliases.length
      ? t('webAi.fields.aliasSignal', { names: signalAliases.join(', ') })
      : clashAliases.length
        ? t('webAi.fields.aliasClash', {
            names: clashAliases.map((a) => `${a} (${otherNames.get(a.toLowerCase())})`).join(', '),
          })
        : null;
  const optionsError = f.type === 'enum' && !(f.options || []).length ? t('webAi.fields.addOption') : null;
  const usedRoles = new Map(others.filter((o) => o.role).map((o) => [o.role as string, o.label || o.key]));
  const invalid = !!keyError || !!aliasError || !!optionsError || !f.label.trim();

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={f.isNew ? t('webAi.fields.newField') : t('webAi.fields.editNamed', { name: f.label || f.key })}
      size="lg"
    >
      <Stack gap="sm">
        {column && (
          <Alert variant="light" color="neutral" icon={<IconLock size={16} />}>
            {t('webAi.fields.columnNote', { storage: f.storage })}
          </Alert>
        )}
        <Group grow align="flex-start">
          <TextInput
            label={t('webAi.ctypes.colLabel')}
            required
            maxLength={80}
            value={f.label}
            onChange={(e) => setF({ ...f, label: e.currentTarget.value })}
            styles={inputStyles}
          />
          <TextInput
            label={t('webAi.ctypes.colKey')}
            description={f.isNew ? t('webAi.fields.keyNewHint') : t('webAi.fields.keyFixedHint')}
            required
            readOnly={!f.isNew}
            value={f.key}
            error={f.isNew ? keyError : null}
            onChange={(e) => setF({ ...f, key: e.currentTarget.value.trim() })}
            styles={inputStyles}
          />
        </Group>
        <Textarea
          label={t('webAi.fields.meaning')}
          description={t('webAi.fields.meaningHint')}
          autosize
          minRows={2}
          maxLength={400}
          value={f.description || ''}
          onChange={(e) => setF({ ...f, description: e.currentTarget.value })}
          styles={inputStyles}
        />
        <Group grow align="flex-start">
          <Select
            label={t('webAi.ctypes.colType')}
            data={fieldTypes(t)}
            value={f.type}
            allowDeselect={false}
            disabled={column}
            onChange={(v) => setF({ ...f, type: (v || 'string') as LeadFieldType })}
            comboboxProps={{ withinPortal: true }}
            styles={inputStyles}
          />
          <Select
            label={t('webAi.fields.role')}
            description={t('webAi.fields.roleHint')}
            placeholder={t('app.none')}
            clearable
            disabled={column}
            data={roles.map((r) => ({
              value: r,
              label: usedRoles.has(r) ? t('webAi.fields.roleOn', { role: roleLabel(r), name: usedRoles.get(r) }) : roleLabel(r),
              disabled: usedRoles.has(r),
            }))}
            value={f.role || null}
            onChange={(v) => setF({ ...f, role: (v || undefined) as LeadFieldRole | undefined })}
            comboboxProps={{ withinPortal: true }}
            styles={inputStyles}
          />
        </Group>
        {f.type === 'enum' && (
          <TagsInput
            label={t('webAi.fields.options')}
            description={t('webAi.fields.optionsHint')}
            placeholder={t('webAi.ctypes.optionPh')}
            value={f.options || []}
            onChange={(options) => setF({ ...f, options })}
            maxTags={60}
            error={optionsError}
            styles={inputStyles}
          />
        )}
        <TagsInput
          label={t('webAi.fields.aliases')}
          description={t('webAi.fields.aliasesHint')}
          placeholder={t('webAi.fields.aliasPh')}
          value={f.aliases}
          onChange={(aliases) =>
            setF({
              ...f,
              // Names are matched case-insensitively, like the server does.
              aliases: aliases
                .map((a) => a.trim())
                .filter(
                  (a, i, all) =>
                    a &&
                    a.toLowerCase() !== f.key.trim().toLowerCase() &&
                    all.findIndex((x) => x.toLowerCase() === a.toLowerCase()) === i,
                ),
            })
          }
          maxTags={40}
          splitChars={[',', ' ']}
          error={aliasError}
          styles={inputStyles}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button disabled={invalid} onClick={() => onDone({ ...f, key: f.key.trim(), label: f.label.trim() })}>
            {f.isNew ? t('webAi.ctypes.addField') : t('app.done')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/**
 * Lead Fields — the org's dictionary of what a lead can know. One name per fact; old names are
 * aliases. Stage exit criteria and customer-type fields pick their keys from here.
 */
export function LeadFieldsPanel() {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission(Permission.MANAGE_WORKFLOWS);
  const { data: view, isLoading, error } = useLeadFields();

  const [draft, setDraft] = useState<DraftField[]>([]);
  useEffect(() => {
    if (view) setDraft(toDraft(view));
  }, [view]);
  const [editing, setEditing] = useState<DraftField | null>(null);

  const dirty = useMemo(
    () => !!view && JSON.stringify(stripDraft(draft)) !== JSON.stringify(stripDraft(toDraft(view))),
    [draft, view],
  );

  const save = useMutation({
    mutationFn: () => LeadFieldsService.save(stripDraft(draft)),
    onSuccess: (next) => {
      queryClient.setQueryData(LEAD_FIELDS_QUERY_KEY, next);
      // Filters and Lead Intelligence list the Lead Fields by label.
      queryClient.invalidateQueries({ queryKey: LEAD_FILTER_CATALOG_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ['leads-extraction-insights'] });
      notifications.show({ title: t('app.saved'), message: t('webAi.fields.updated'), color: 'success' });
    },
    onError: (err: any) =>
      notifications.show({
        title: t('webAi.fields.saveFailed'),
        message: err?.message || t('app.tryAgain'),
        color: 'danger',
        autoClose: 10000,
      }),
  });

  if (isLoading) return <Text c="dimmed">{t('app.loading')}</Text>;
  if (error || !view)
    return (
      <Alert color="danger" variant="light">
        {t('webAi.fields.loadFailed')}
        {(error as any)?.message ? `: ${(error as any).message}` : ''}
      </Alert>
    );

  const roles = view.roles?.length ? view.roles : [];
  const columns = draft.filter(isColumn);
  const facts = draft.filter((f) => !isColumn(f));

  const onDone = (f: DraftField) => {
    setDraft((prev) => (prev.some((p) => p.uid === f.uid) ? prev.map((p) => (p.uid === f.uid ? f : p)) : [...prev, f]));
    setEditing(null);
  };

  const row = (f: DraftField) => (
    <Table.Tr key={f.uid}>
      <Table.Td>
        <Text size="sm" fw={600}>
          {f.label}
        </Text>
        <Group gap={6} wrap="nowrap">
          <Text size="xs" c="dimmed" ff="monospace">
            {f.key}
          </Text>
          {f.isNew && (
            <Badge size="xs" color="primary" variant="light">
              {t('webAi.fields.newBadge')}
            </Badge>
          )}
          {isColumn(f) && (
            <Tooltip label={t('webAi.fields.columnTip')}>
              <IconLock size={12} style={{ color: 'var(--mantine-color-dimmed)' }} />
            </Tooltip>
          )}
        </Group>
        {f.description && (
          <Text size="xs" c="dimmed" mt={2} maw={360}>
            {f.description}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <Text size="sm">{typeLabel(t, f.type)}</Text>
        {f.type === 'enum' && (f.options || []).length > 0 && (
          <Text size="xs" c="dimmed" maw={200} lineClamp={2}>
            {(f.options || []).join(', ')}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        {f.role ? (
          <Badge variant="light" color="primary" size="sm" style={{ textTransform: 'none' }}>
            {roleLabel(f.role)}
          </Badge>
        ) : (
          <Text size="xs" c="dimmed">
            —
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <Group gap={4}>
          {f.aliases.length ? (
            f.aliases.map((a) => (
              <Badge key={a} size="xs" variant="outline" color="neutral" style={{ textTransform: 'none' }}>
                {a}
              </Badge>
            ))
          ) : (
            <Text size="xs" c="dimmed">
              —
            </Text>
          )}
        </Group>
      </Table.Td>
      <Table.Td>
        {canEdit && (
          <Group gap={4} wrap="nowrap" justify="flex-end">
            <ActionIcon variant="subtle" aria-label={t('webAi.fields.editNamed', { name: f.label })} onClick={() => setEditing(f)}>
              <IconPencil size={16} />
            </ActionIcon>
            {!isColumn(f) && (
              <ActionIcon
                variant="subtle"
                color="danger"
                aria-label={t('webAi.ctypes.deleteNamed', { name: f.label })}
                onClick={async () => {
                  if (
                    await askConfirm(t('webAi.fields.confirmRemove', { name: f.label, key: f.key }), { danger: true })
                  )
                    setDraft((prev) => prev.filter((p) => p.uid !== f.uid));
                }}
              >
                <IconTrash size={16} />
              </ActionIcon>
            )}
          </Group>
        )}
      </Table.Td>
    </Table.Tr>
  );

  const table = (list: DraftField[]) => (
    <Table.ScrollContainer minWidth={720}>
      <Table verticalSpacing="sm" highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webAi.fields.colField')}</Table.Th>
            <Table.Th w={140}>{t('webAi.ctypes.colType')}</Table.Th>
            <Table.Th w={130}>{t('webAi.fields.role')}</Table.Th>
            <Table.Th>{t('webAi.fields.aliases')}</Table.Th>
            <Table.Th w={80} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>{list.map(row)}</Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );

  return (
    <Stack gap="md">
      <Alert variant="light" color="info" icon={<IconInfoCircle size={16} />}>
        {t('webAi.fields.intro')}
      </Alert>

      {!view.saved && (
        <Alert variant="light" color="warning" title={t('webAi.fields.proposedTitle')}>
          {t('webAi.fields.proposedBody')}
        </Alert>
      )}
      {!canEdit && (
        <Text size="xs" c="dimmed">
          {t('webAi.fields.readOnly')}
        </Text>
      )}

      <Card withBorder radius="md" p="md">
        <Group justify="space-between" mb="xs">
          <div>
            <Text fw={600}>{t('webAi.fields.facts')}</Text>
            <Text size="xs" c="dimmed">
              {t('webAi.fields.count', { n: facts.length })}
            </Text>
          </div>
          {canEdit && (
            <Button
              size="xs"
              variant="default"
              leftSection={<IconPlus size={14} />}
              onClick={() =>
                setEditing({ uid: nextUid(), isNew: true, key: '', label: '', type: 'string', aliases: [], storage: 'facts' })
              }
            >
              {t('webAi.ctypes.addField')}
            </Button>
          )}
        </Group>
        {facts.length ? table(facts) : <Text c="dimmed" size="sm">{t('webAi.fields.none')}</Text>}
      </Card>

      <Card withBorder radius="md" p="md">
        <Text fw={600}>{t('webAi.fields.columns')}</Text>
        <Text size="xs" c="dimmed" mb="xs">
          {t('webAi.fields.columnsHint')}
        </Text>
        {table(columns)}
      </Card>

      {canEdit && (
        <Group justify="flex-end" gap="xs">
          {dirty ? (
            <Text size="xs" c="warning" mr="auto">
              {t('webAi.fields.unsaved')}
            </Text>
          ) : (
            view.saved &&
            view.savedAt && (
              <Text size="xs" c="dimmed" mr="auto">
                {t('webAi.fields.lastSaved', { when: new Date(view.savedAt).toLocaleString(locale) })}
              </Text>
            )
          )}
          <Button variant="default" disabled={!dirty || save.isPending} onClick={() => setDraft(toDraft(view))}>
            {t('webAi.ctypes.reset')}
          </Button>
          <Button loading={save.isPending} disabled={!dirty && view.saved} onClick={() => save.mutate()}>
            {view.saved ? t('webAi.fields.save') : t('webAi.fields.saveAsOurs')}
          </Button>
        </Group>
      )}

      <Card withBorder radius="md" p="md">
        <Group gap={6} mb={4}>
          <IconBolt size={16} />
          <Text fw={600}>{t('webAi.fields.signals')}</Text>
        </Group>
        <Text size="xs" c="dimmed" mb="sm">
          {t('webAi.fields.signalsHint')}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
          {view.signals.map((s) => (
            <Card key={s.key} withBorder radius="sm" p="xs" style={{ background: 'var(--color-bg-subtle, var(--color-bg-input))' }}>
              <Group gap={6}>
                <Text size="sm" fw={500}>
                  {s.label}
                </Text>
                <Text size="xs" c="dimmed" ff="monospace">
                  {s.key}
                </Text>
              </Group>
              <Text size="xs" c="dimmed">
                {s.description}
              </Text>
            </Card>
          ))}
        </SimpleGrid>
      </Card>

      <FieldModal
        opened={!!editing}
        initial={editing}
        fields={draft}
        roles={roles}
        signalKeys={view.signals.map((s) => s.key)}
        onClose={() => setEditing(null)}
        onDone={onDone}
      />
    </Stack>
  );
}
