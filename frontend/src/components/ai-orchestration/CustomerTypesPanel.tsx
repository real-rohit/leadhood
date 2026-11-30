'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useState } from 'react';
import {
  Accordion,
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  Select,
  Stack,
  Switch,
  Table,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Modal,
  Tooltip,
} from '@mantine/core';
import { IconInfoCircle, IconPhone, IconPlus, IconSparkles, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import {
  LEAD_FIELDS_QUERY_KEY,
  buildLeadKeyPickerData,
  resolveLeadKey,
  useLeadFields,
  type LeadFieldDef,
} from '@/services/lead-fields.service';
import { useT, type AppT } from '@/i18n/app';

type FieldType = 'string' | 'number' | 'boolean' | 'enum' | 'array';
type RequiredField = { key: string; label: string; type: FieldType; enumValues?: string[]; description?: string };

type PhoneRuleType = 'not_country_code' | 'country_code_in';
type PhoneRule = { type: PhoneRuleType; countryCodes: string[] };

type CustomerType = {
  segmentId: string;
  slug: string;
  label: string;
  description: string | null;
  segmentActive: boolean;
  leadCount: number;
  phoneRule: PhoneRule | null;
  /** Recognition criteria sent to the classifier; labelAliases is a matching rule (chat labels / tags). */
  criteria?: { keySignals: string[]; exampleQuotes: string[]; distinguishesFrom: string | null; labelAliases: string[] };
  playbook: {
    id: string;
    toneGuidance: string | null;
    requiredFields: RequiredField[];
    isActive: boolean;
    mode?: CustomerTypeMode;
    replyTask?: ReplyTask;
    version: number;
    updatedAt: string;
  } | null;
};

type CustomerTypeMode = 'sell' | 'collect' | 'ignore' | 'support';
/** A contact of this type writes while the AI is off on the chat (backend: segment_playbooks.reply_task). */
type ReplyTask = 'auto' | 'off' | 'low' | 'normal';

type Draft = {
  description: string;
  toneGuidance: string;
  fields: Array<RequiredField & { options: string[] }>;
  isActive: boolean;
  mode: CustomerTypeMode;
  replyTask: ReplyTask;
  phoneMode: 'none' | PhoneRuleType;
  phoneCodes: string[];
  keySignals: string[];
  exampleQuotes: string[];
  distinguishesFrom: string;
  labelAliases: string[];
};

const typeModes = (t: AppT): Array<{ value: CustomerTypeMode; label: string; help: string }> => [
  { value: 'sell', label: t('webAi.ctypes.modeSell'), help: t('webAi.ctypes.modeSellHelp') },
  { value: 'collect', label: t('webAi.ctypes.modeCollect'), help: t('webAi.ctypes.modeCollectHelp') },
  { value: 'ignore', label: t('webAi.ctypes.modeIgnore'), help: t('webAi.ctypes.modeIgnoreHelp') },
  { value: 'support', label: t('webAi.ctypes.modeSupport'), help: t('webAi.ctypes.modeSupportHelp') },
];

const replyTasks = (t: AppT): Array<{ value: ReplyTask; label: string; help: string }> => [
  { value: 'auto', label: t('webAi.ctypes.replyTaskAuto'), help: t('webAi.ctypes.replyTaskAutoHelp') },
  { value: 'low', label: t('webAi.ctypes.replyTaskLow'), help: t('webAi.ctypes.replyTaskLowHelp') },
  { value: 'normal', label: t('webAi.ctypes.replyTaskNormal'), help: t('webAi.ctypes.replyTaskNormalHelp') },
  { value: 'off', label: t('webAi.ctypes.replyTaskOff'), help: t('webAi.ctypes.replyTaskOffHelp') },
];

const phoneModes = (t: AppT) => [
  { value: 'none', label: t('webAi.ctypes.phoneNone') },
  { value: 'not_country_code', label: t('webAi.ctypes.phoneNot') },
  { value: 'country_code_in', label: t('webAi.ctypes.phoneIn') },
];

export const describePhoneRule = (r: PhoneRule) =>
  `${r.type === 'not_country_code' ? 'not +' : '+'}${r.countryCodes.join(r.type === 'not_country_code' ? ', not +' : ' / +')}`;

const fieldTypes = (t: AppT): Array<{ value: FieldType; label: string }> => [
  { value: 'string', label: t('webAi.ctypes.typeText') },
  { value: 'number', label: t('webAi.ctypes.typeNumber') },
  { value: 'boolean', label: t('webAi.ctypes.typeYesNo') },
  { value: 'enum', label: t('webAi.ctypes.typeChoice') },
  { value: 'array', label: t('webAi.ctypes.typeList') },
];

const toDraft = (ct: CustomerType): Draft => ({
  description: ct.description || '',
  toneGuidance: ct.playbook?.toneGuidance || '',
  fields: (ct.playbook?.requiredFields || []).map((f) => ({ ...f, options: f.enumValues || [] })),
  isActive: ct.playbook ? ct.playbook.isActive : true,
  mode: ct.playbook?.mode || 'sell',
  replyTask: ct.playbook?.replyTask || 'auto',
  phoneMode: ct.phoneRule?.type || 'none',
  phoneCodes: ct.phoneRule?.countryCodes || [],
  keySignals: ct.criteria?.keySignals || [],
  exampleQuotes: ct.criteria?.exampleQuotes || [],
  distinguishesFrom: ct.criteria?.distinguishesFrom || '',
  labelAliases: ct.criteria?.labelAliases || [],
});

/** Customer types collect facts; of the lead columns only name and phone make sense to ask for. */
const pickableForCustomerType = (f: LeadFieldDef) =>
  f.storage === 'facts' || f.storage === 'name' || f.storage === 'phone';

function CustomerTypeEditor({ type }: { type: CustomerType }) {
  const { t } = useT();
  const TYPE_MODES = typeModes(t);
  const REPLY_TASKS = replyTasks(t);
  const queryClient = useQueryClient();
  const { data: leadFields } = useLeadFields();
  const [draft, setDraft] = useState<Draft>(() => toDraft(type));
  useEffect(() => setDraft(toDraft(type)), [type]);

  const save = useMutation({
    mutationFn: async (d: Draft) => {
      if (d.description !== (type.description || '')) {
        await api.patch(`/v1/nurture/vocab/segments/${type.segmentId}`, { description: d.description });
      }
      await api.put(`/ai/segment-playbooks/${type.segmentId}`, {
        phoneRule: d.phoneMode === 'none' ? null : { type: d.phoneMode, countryCodes: d.phoneCodes },
        // Lists replace the saved ones; an empty text clears distinguishesFrom.
        keySignals: d.keySignals,
        exampleQuotes: d.exampleQuotes,
        distinguishesFrom: d.distinguishesFrom.trim() || null,
        labelAliases: d.labelAliases,
        mode: d.mode,
        replyTask: d.replyTask,
        toneGuidance: d.toneGuidance,
        requiredFields: d.fields.map(({ options, ...f }) => ({
          ...f,
          enumValues: f.type === 'enum' ? options.map((o) => o.trim()).filter(Boolean) : undefined,
        })),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customer-types'] });
      // An unsaved Lead Fields dictionary is proposed from the customer types' fields.
      if (leadFields && !leadFields.saved) queryClient.invalidateQueries({ queryKey: LEAD_FIELDS_QUERY_KEY });
      notifications.show({ title: t('app.saved'), message: t('webAi.ctypes.updated', { name: type.label }), color: 'success' });
    },
    onError: (err: any) =>
      notifications.show({ title: t('app.notSaved'), message: err?.message || t('app.tryAgain'), color: 'danger' }),
  });

  /** Drafts key signals / quotes / distinguishes-from from leads staff confirmed as this type; unsaved until Save. */
  const [suggested, setSuggested] = useState(false);
  const suggest = useMutation({
    mutationFn: () =>
      api.post<{ keySignals: string[]; exampleQuotes: string[]; distinguishesFrom: string; basedOnLeads: number }>(
        `/v1/nurture/vocab/segments/${type.segmentId}/suggest-criteria`,
        {},
      ),
    onSuccess: (r) => {
      setDraft((d) => ({
        ...d,
        keySignals: r.keySignals?.length ? r.keySignals : d.keySignals,
        exampleQuotes: r.exampleQuotes?.length ? r.exampleQuotes : d.exampleQuotes,
        distinguishesFrom: r.distinguishesFrom || d.distinguishesFrom,
      }));
      setSuggested(true);
    },
    onError: (err: any) =>
      notifications.show({
        title: t('webAi.ctypes.suggest'),
        message: /at least 3/i.test(String(err?.message || '')) ? t('webAi.ctypes.suggestNeedsData') : err?.message || t('app.tryAgain'),
        color: 'warning',
      }),
  });

  const setField = (i: number, patch: Partial<Draft['fields'][number]>) =>
    setDraft({ ...draft, fields: draft.fields.map((f, idx) => (idx === i ? { ...f, ...patch } : f)) });

  const keyPickerData = buildLeadKeyPickerData(leadFields, {
    includeSignals: false,
    fieldFilter: pickableForCustomerType,
    currentKeys: [...draft.fields.map((f) => f.key), ...(type.playbook?.requiredFields || []).map((f) => f.key)],
  });
  const dictField = (key: string) => {
    const r = resolveLeadKey(leadFields, key);
    return r.kind === 'field' ? r.field : null;
  };
  // Picking a field fills label / type / options from Lead Fields; all stay editable for this type.
  // Once Lead Fields are saved the server only accepts their keys (and old names).
  const keyError = (key: string, i: number) => {
    if (!key) return undefined;
    if (leadFields?.saved && resolveLeadKey(leadFields, key).kind !== 'field') return t('webAi.ctypes.notInFields');
    const k = key.toLowerCase();
    return draft.fields.findIndex((f) => f.key.toLowerCase() === k) !== i ? t('webAi.ctypes.alreadyInList') : undefined;
  };
  const incomplete = draft.fields.some((f) => !f.key.trim() || !f.label.trim());
  const blocked = incomplete || draft.fields.some((f, i) => !!keyError(f.key, i));
  const pickKey = (i: number, key: string) => {
    const d = dictField(key);
    if (!d) return setField(i, { key });
    setField(i, {
      key,
      label: d.label,
      type: d.type === 'date' ? 'string' : d.type,
      options: d.type === 'enum' ? d.options || [] : [],
      ...(d.description && !draft.fields[i].description ? { description: d.description } : {}),
    });
  };

  return (
    <Stack gap="md">
      <Textarea
        label={t('webAi.ctypes.recognise')}
        description={t('webAi.ctypes.recogniseHint')}
        autosize
        minRows={2}
        maxRows={8}
        value={draft.description}
        onChange={(e) => setDraft({ ...draft, description: e.currentTarget.value })}
      />

      <Stack gap="xs">
        <Group justify="space-between" align="flex-end">
          <TagsInput
            style={{ flex: 1 }}
            label={t('webAi.ctypes.keySignals')}
            description={t('webAi.ctypes.keySignalsHelp')}
            value={draft.keySignals}
            onChange={(v) => setDraft({ ...draft, keySignals: v })}
            maxTags={12}
          />
          <Tooltip label={t('webAi.ctypes.suggestHint')} withArrow>
            <Button
              variant="light"
              size="xs"
              leftSection={<IconSparkles size={14} />}
              loading={suggest.isPending}
              onClick={() => suggest.mutate()}
            >
              {t('webAi.ctypes.suggest')}
            </Button>
          </Tooltip>
        </Group>
        {suggested && (
          <Alert color="info" variant="light" icon={<IconSparkles size={16} />}>
            {t('webAi.ctypes.suggestHint')}
          </Alert>
        )}
        <TagsInput
          label={t('webAi.ctypes.exampleQuotes')}
          description={t('webAi.ctypes.exampleQuotesHelp')}
          value={draft.exampleQuotes}
          onChange={(v) => setDraft({ ...draft, exampleQuotes: v })}
          maxTags={8}
          splitChars={[]}
        />
        <TextInput
          label={t('webAi.ctypes.distinguishesFrom')}
          value={draft.distinguishesFrom}
          maxLength={400}
          onChange={(e) => setDraft({ ...draft, distinguishesFrom: e.currentTarget.value })}
        />
        <TagsInput
          label={t('webAi.ctypes.labelAliases')}
          description={t('webAi.ctypes.labelAliasesHelp')}
          value={draft.labelAliases}
          onChange={(v) => setDraft({ ...draft, labelAliases: v })}
          maxTags={12}
          splitChars={[]}
        />
      </Stack>

      <Stack gap={6}>
        <div>
          <Text size="sm" fw={500}>
            {t('webAi.ctypes.phoneRule')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webAi.ctypes.phoneRuleHint')}
          </Text>
        </div>
        <Group align="flex-start" grow wrap="nowrap">
          <Select
            data={phoneModes(t)}
            value={draft.phoneMode}
            allowDeselect={false}
            onChange={(v) => setDraft({ ...draft, phoneMode: (v || 'none') as Draft['phoneMode'] })}
            comboboxProps={{ withinPortal: true }}
          />
          <TagsInput
            placeholder={draft.phoneMode === 'none' ? '—' : t('webAi.ctypes.codePh')}
            disabled={draft.phoneMode === 'none'}
            value={draft.phoneCodes}
            onChange={(codes) =>
              setDraft({ ...draft, phoneCodes: codes.map((c) => c.replace(/[\s+]/g, '')).filter(Boolean) })
            }
            splitChars={[',', ' ']}
          />
        </Group>
        {draft.phoneMode !== 'none' && draft.phoneCodes.length > 0 && (
          <Text size="xs" c="warning">
            {draft.phoneMode === 'not_country_code'
              ? t('webAi.ctypes.phoneWarnNot', { codes: draft.phoneCodes.map((c) => '+' + c).join(' / '), name: type.label })
              : t('webAi.ctypes.phoneWarnIn', { codes: draft.phoneCodes.map((c) => '+' + c).join(' / '), name: type.label })}
          </Text>
        )}
      </Stack>

      <Stack gap={6}>
        <div>
          <Text size="sm" fw={500}>
            {t('webAi.ctypes.whatIs')}
          </Text>
          <Text size="xs" c="dimmed">
            {TYPE_MODES.find((m) => m.value === draft.mode)?.help}
          </Text>
        </div>
        <Select
          data={TYPE_MODES.map((m) => ({ value: m.value, label: m.label }))}
          value={draft.mode}
          allowDeselect={false}
          onChange={(v) => setDraft({ ...draft, mode: (v as CustomerTypeMode) || 'sell' })}
          comboboxProps={{ withinPortal: true }}
        />
        {draft.mode === 'collect' && (
          <Text size="xs" c="primary">
            {t('webAi.ctypes.collectHint')}
          </Text>
        )}
      </Stack>

      {draft.mode !== 'ignore' && (
        <Stack gap={6}>
          <div>
            <Text size="sm" fw={500}>
              {t('webAi.ctypes.replyTaskTitle')}
            </Text>
            <Text size="xs" c="dimmed">
              {REPLY_TASKS.find((r) => r.value === draft.replyTask)?.help}
            </Text>
          </div>
          <Select
            data={REPLY_TASKS.map((r) => ({ value: r.value, label: r.label }))}
            value={draft.replyTask}
            allowDeselect={false}
            onChange={(v) => setDraft({ ...draft, replyTask: (v as ReplyTask) || 'auto' })}
            comboboxProps={{ withinPortal: true }}
          />
        </Stack>
      )}

      <Textarea
        label={t('webAi.ctypes.whatDoes')}
        description={t('webAi.ctypes.whatDoesHint')}
        autosize
        minRows={5}
        maxRows={20}
        value={draft.toneGuidance}
        onChange={(e) => setDraft({ ...draft, toneGuidance: e.currentTarget.value })}
      />

      <Stack gap={6}>
        <div>
          <Text size="sm" fw={500}>
            {t('webAi.ctypes.infoToCollect')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webAi.ctypes.infoHint')}
          </Text>
        </div>
        {draft.fields.length > 0 && (
          <Table verticalSpacing={6} withRowBorders={false}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webAi.ctypes.colKey')}</Table.Th>
                <Table.Th>{t('webAi.ctypes.colLabel')}</Table.Th>
                <Table.Th w={130}>{t('webAi.ctypes.colType')}</Table.Th>
                <Table.Th>{t('webAi.ctypes.colOptions')}</Table.Th>
                <Table.Th w={40} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {draft.fields.map((f, i) => (
                <Table.Tr key={i}>
                  <Table.Td>
                    <Select
                      size="xs"
                      placeholder={t('webAi.ctypes.pickField')}
                      searchable
                      nothingFoundMessage={t('webAi.ctypes.notFound')}
                      data={keyPickerData}
                      value={f.key || null}
                      allowDeselect={false}
                      onChange={(v) => v && pickKey(i, v)}
                      comboboxProps={{ withinPortal: true }}
                      maxDropdownHeight={320}
                      error={keyError(f.key, i)}
                    />
                  </Table.Td>
                  <Table.Td>
                    <TextInput size="xs" value={f.label} onChange={(e) => setField(i, { label: e.currentTarget.value })} />
                  </Table.Td>
                  <Table.Td>
                    <Select
                      size="xs"
                      data={fieldTypes(t)}
                      value={f.type}
                      allowDeselect={false}
                      onChange={(v) => setField(i, { type: (v || 'string') as FieldType })}
                      comboboxProps={{ withinPortal: true }}
                    />
                  </Table.Td>
                  <Table.Td>
                    <TagsInput
                      size="xs"
                      placeholder={f.type === 'enum' ? t('webAi.ctypes.optionPh') : '—'}
                      disabled={f.type !== 'enum'}
                      data={dictField(f.key)?.options || []}
                      value={f.options}
                      onChange={(options) => setField(i, { options })}
                      splitChars={[',']}
                    />
                  </Table.Td>
                  <Table.Td>
                    <ActionIcon
                      variant="subtle"
                      color="danger"
                      aria-label={t('webAi.ctypes.removeField', { name: f.key })}
                      onClick={() => setDraft({ ...draft, fields: draft.fields.filter((_, idx) => idx !== i) })}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        <Group>
          <Button
            size="xs"
            variant="default"
            leftSection={<IconPlus size={14} />}
            onClick={() =>
              setDraft({ ...draft, fields: [...draft.fields, { key: '', label: '', type: 'string', options: [] }] })
            }
          >
            {t('webAi.ctypes.addField')}
          </Button>
        </Group>
      </Stack>

      <Group justify="flex-end">
        {incomplete && (
          <Text size="xs" c="warning">
            {t('webAi.ctypes.incomplete')}
          </Text>
        )}
        <Group gap="xs">
          <Button variant="default" onClick={() => setDraft(toDraft(type))}>
            {t('webAi.ctypes.reset')}
          </Button>
          <Button loading={save.isPending} disabled={blocked} onClick={() => save.mutate(draft)}>
            {t('app.save')}
          </Button>
        </Group>
      </Group>
    </Stack>
  );
}

/**
 * Customer Types — each segment the classifier can assign, plus its playbook. Replaces the
 * per-segment goal nodes of the old process engine: recognise the type → follow its script →
 * collect its fields.
 */
export function CustomerTypesPanel() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: types = [], isLoading } = useQuery<CustomerType[]>({
    queryKey: ['customer-types'],
    queryFn: () => api.get('/ai/segment-playbooks'),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['customer-types'] });
  const fail = (err: any) =>
    notifications.show({ title: t('app.notSaved'), message: err?.message || t('app.tryAgain'), color: 'danger' });

  // Header switches save immediately (no draft) so the badges reflect what is live.
  const toggleType = useMutation({
    mutationFn: (ct: CustomerType) =>
      api.patch(`/v1/nurture/vocab/segments/${ct.segmentId}`, { isActive: !ct.segmentActive }),
    onSuccess: refresh,
    onError: fail,
  });
  const togglePlaybook = useMutation({
    mutationFn: (ct: CustomerType) =>
      api.put(`/ai/segment-playbooks/${ct.segmentId}`, { isActive: !(ct.playbook ? ct.playbook.isActive : true) }),
    onSuccess: refresh,
    onError: fail,
  });
  const removeType = useMutation({
    mutationFn: (ct: CustomerType) => api.delete(`/v1/nurture/vocab/segments/${ct.segmentId}`),
    onSuccess: () => {
      refresh();
      notifications.show({ title: t('webAi.ctypes.deleted'), message: t('webAi.ctypes.deletedBody'), color: 'success' });
    },
    onError: fail,
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [newType, setNewType] = useState({ label: '', slug: '', description: '' });
  const slugify = (v: string) =>
    v.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  const createType = useMutation({
    mutationFn: () =>
      api.post('/v1/nurture/vocab/segments', {
        label: newType.label.trim(),
        slug: newType.slug.trim() || slugify(newType.label),
        description: newType.description.trim(),
        isActive: true,
      }),
    onSuccess: () => {
      refresh();
      setCreateOpen(false);
      setNewType({ label: '', slug: '', description: '' });
      notifications.show({ title: t('webAi.ctypes.created'), message: t('webAi.ctypes.createdBody'), color: 'success' });
    },
    onError: fail,
  });

  const active = types.filter((ct) => ct.segmentActive);
  const inactive = types.filter((ct) => !ct.segmentActive);

  return (
    <Stack gap="md">
      <Alert variant="light" color="info" icon={<IconInfoCircle size={16} />}>
        {t('webAi.ctypes.intro')}
      </Alert>

      <Group justify="flex-end">
        <Button leftSection={<IconPlus size={16} />} onClick={() => setCreateOpen(true)}>
          {t('webAi.ctypes.newType')}
        </Button>
      </Group>

      {isLoading && <Text c="dimmed">{t('app.loading')}</Text>}
      {!isLoading && types.length === 0 && <Text c="dimmed">{t('webAi.ctypes.empty')}</Text>}

      <Modal opened={createOpen} onClose={() => setCreateOpen(false)} title={t('webAi.ctypes.newType')}>
        <Stack gap="sm">
          <TextInput
            label={t('app.name')}
            placeholder={t('webAi.ctypes.namePh')}
            required
            value={newType.label}
            onChange={(e) => setNewType({ ...newType, label: e.currentTarget.value })}
          />
          <TextInput
            label={t('webAi.ctypes.slug')}
            description={t('webAi.ctypes.slugHint')}
            placeholder={slugify(newType.label) || 'large_project'}
            value={newType.slug}
            onChange={(e) => setNewType({ ...newType, slug: e.currentTarget.value })}
          />
          <Textarea
            label={t('webAi.ctypes.recognise')}
            description={t('webAi.ctypes.recogniseNewHint')}
            required
            autosize
            minRows={4}
            value={newType.description}
            onChange={(e) => setNewType({ ...newType, description: e.currentTarget.value })}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setCreateOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              loading={createType.isPending}
              disabled={!newType.label.trim() || !newType.description.trim()}
              onClick={() => createType.mutate()}
            >
              {t('webAi.ctypes.create')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Accordion variant="separated" radius="md" multiple>
        {[...active, ...inactive].map((ct) => (
          <Accordion.Item key={ct.segmentId} value={ct.segmentId}>
            <Group wrap="nowrap" gap={0} pr="sm">
            <Accordion.Control style={{ flex: 1 }}>
              <Group gap="xs" wrap="nowrap">
                <Text fw={600}>{ct.label}</Text>
                <Badge variant="light" size="sm">
                  {ct.slug}
                </Badge>
                {!ct.segmentActive && <Badge color="neutral">{t('webAi.ctypes.typeInactive')}</Badge>}
                {ct.phoneRule && (
                  <Badge variant="light" color="primary" leftSection={<IconPhone size={12} />}>
                    {describePhoneRule(ct.phoneRule)}
                  </Badge>
                )}
                {!ct.playbook ? (
                  <Badge color="warning" variant="light">
                    {t('webAi.ctypes.noPlaybook')}
                  </Badge>
                ) : (
                  <>
                    {!ct.playbook.isActive && <Badge color="neutral">{t('webAi.ctypes.playbookOff')}</Badge>}
                    <Text size="xs" c="dimmed">
                      {t('webAi.ctypes.fieldsVersion', { n: ct.playbook.requiredFields.length, v: ct.playbook.version })}
                    </Text>
                  </>
                )}
                <Text size="xs" c="dimmed">
                  · {t('webAi.ctypes.leads', { n: ct.leadCount })}
                </Text>
              </Group>
            </Accordion.Control>
            <Group gap="md" wrap="nowrap">
              <Switch
                size="xs"
                label={t('webAi.ctypes.typeActive')}
                checked={ct.segmentActive}
                disabled={toggleType.isPending}
                onChange={() => toggleType.mutate(ct)}
              />
              <Switch
                size="xs"
                label={t('webAi.ctypes.playbookActive')}
                checked={ct.playbook ? ct.playbook.isActive : false}
                disabled={togglePlaybook.isPending}
                onChange={() => togglePlaybook.mutate(ct)}
              />
              <Tooltip
                label={
                  ct.leadCount
                    ? t('webAi.ctypes.cantDelete', { n: ct.leadCount })
                    : t('webAi.ctypes.deleteType')
                }
              >
                <ActionIcon
                  variant="subtle"
                  color="danger"
                  aria-label={t('webAi.ctypes.deleteNamed', { name: ct.label })}
                  disabled={ct.leadCount > 0 || removeType.isPending}
                  onClick={async () => {
                    if (await askConfirm(t('webAi.ctypes.confirmDelete', { name: ct.label }), { danger: true })) removeType.mutate(ct);
                  }}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
            </Group>
            <Accordion.Panel>
              <CustomerTypeEditor type={ct} />
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
    </Stack>
  );
}
