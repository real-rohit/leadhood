'use client';

import React, { useEffect, useMemo, useRef, useState, Suspense } from 'react';
import {
  Button,
  Group,
  TextInput,
  Textarea,
  Stack,
  Card,
  Text,
  Switch,
  Radio,
  MultiSelect,
  Select,
  Checkbox,
  Loader,
  Center,
  SegmentedControl,
  Badge,
  Box,
} from '@mantine/core';
import {
  IconDeviceFloppy,
  IconSend,
  IconDeviceMobile,
  IconDeviceDesktop,
} from '@tabler/icons-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMediaQuery } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import {
  OperationsService,
  OpsFormsService,
  type OpsFormAudience,
  type OpsFormLeadLink,
} from '@/services/operations.service';
import { FormLeadLinkSettings } from '@/components/operations/FormLeadLinkSettings';
import { FormSaleMappingCard } from '@/components/sales/FormSaleMappingCard';
import { FormAiSettings, type FormAiValue } from '@/components/operations/FormAiSettings';
import { formulaFieldProblems } from '@/components/operations/FormulaExpressionEditor';
import {
  FieldListEditor,
  blankField,
  answerFieldOptions,
  numericAnswerFieldOptions,
} from '@/components/operations/OpsFieldBuilder';
import {
  collectAllFieldKeys,
  collectOrphanedUnits,
  ensureFieldCids,
  type OpsFieldDefinition,
} from '@/components/operations/ops-field-types';
import {
  OpsDynamicForm,
  emptyValuesForFields,
  type OpsFormValues,
} from '@/components/operations/OpsDynamicForm';
import { TeamService } from '@/services/team.service';
import { groupOptions, useWorkGroups } from '@/components/task-engine/groups';
import { useT } from '@/i18n/app';

function FormBuilderInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const editId = searchParams.get('id');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const { t: te } = useT();
  // Load-error toast reads the latest language without re-running the form load.
  const teRef = useRef(te);
  useEffect(() => {
    teRef.current = te;
  }, [te]);
  const { data: workGroups } = useWorkGroups();
  const [fields, setFields] = useState<OpsFieldDefinition[]>([]);
  const [audienceMode, setAudienceMode] = useState<'all' | 'roles' | 'users'>('all');
  const [audienceRoles, setAudienceRoles] = useState<string[]>(['agent']);
  const [audienceUserIds, setAudienceUserIds] = useState<string[]>([]);
  const [autoTimestamp, setAutoTimestamp] = useState(true);
  const [allowOffline, setAllowOffline] = useState(true);
  const [formAi, setFormAi] = useState<FormAiValue>({ aiPurpose: '', duplicateKeys: [], duplicateDays: 30, rules: [] });
  const [priorEntryKey, setPriorEntryKey] = useState<string | null>(null);
  const [priorEntryShowKeys, setPriorEntryShowKeys] = useState<string[]>([]);
  const [leadLink, setLeadLink] = useState<OpsFormLeadLink>({});
  const [status, setStatus] = useState<string>('draft');
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(!editId);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('mobile');
  const [previewValues, setPreviewValues] = useState<OpsFormValues>({});
  const stackedBuilder = useMediaQuery('(max-width: 62em)');

  const { data: team } = useQuery({
    queryKey: ['team-users'],
    queryFn: () => TeamService.listUsers(),
  });

  const { data: flowFlags } = useQuery({
    queryKey: ['ops-flow-flags'],
    queryFn: () => OperationsService.flowFlags(),
    retry: false,
  });

  const { data: flags } = useQuery({
    queryKey: ['ops-forms-flags'],
    queryFn: () => OpsFormsService.getFlags(),
  });

  const { data: allForms } = useQuery({
    queryKey: ['ops-forms'],
    queryFn: () => OpsFormsService.listForms(),
  });

  const lookupFormOptions = (allForms ?? [])
    .filter((f) => f.id !== editId)
    .map((f) => ({ value: f.id, label: f.name }));

  useEffect(() => {
    if (!editId) return;
    OpsFormsService.getForm(editId)
      .then((form) => {
        setName(form.name);
        setDescription(form.description ?? '');
        setGroupIds(form.groupIds ?? []);
        const nextFields = ensureFieldCids(form.fields ?? []);
        setFields(nextFields);
        const orphanedUnits = collectOrphanedUnits(nextFields);
        if (orphanedUnits.length) {
          console.info('[ops-forms] orphaned unit on non-numeric fields (not deleted)', {
            formId: form.id,
            formName: form.name,
            fields: orphanedUnits,
          });
        }
        setAudienceMode(form.audience?.mode ?? 'all');
        setAudienceRoles(form.audience?.roles ?? ['agent']);
        setAudienceUserIds(form.audience?.userIds ?? []);
        setAutoTimestamp(form.settings?.autoTimestamp ?? true);
        setAllowOffline(form.settings?.allowOffline ?? true);
        setFormAi({
          aiPurpose: form.settings?.aiPurpose ?? '',
          duplicateKeys: form.settings?.duplicateCheck?.keys ?? [],
          duplicateDays: form.settings?.duplicateCheck?.windowDays ?? 30,
          rules: form.settings?.rules ?? [],
        });
        setPriorEntryKey(form.settings?.priorEntryKey || null);
        setPriorEntryShowKeys(form.settings?.priorEntryShowKeys ?? []);
        setLeadLink(form.settings?.leadLink ?? {});
        setStatus(form.status);
        setLoaded(true);
      })
      .catch(() => {
        notifications.show({ title: teRef.current('app.failed'), message: teRef.current('webWork.ops.formLoadFailed'), color: 'danger' });
        router.push('/dashboard/operations/forms');
      });
  }, [editId, router]);

  const usedKeys = useMemo(() => collectAllFieldKeys(fields), [fields]);

  useEffect(() => {
    const seeded = emptyValuesForFields(fields, {
      tristateBoolean: flowFlags?.tristateBoolean === true,
    });
    setPreviewValues((prev) => {
      const merged: OpsFormValues = { ...seeded };
      for (const key of Object.keys(seeded)) {
        if (key in prev) merged[key] = prev[key];
      }
      return merged;
    });
  }, [fields, flowFlags?.tristateBoolean]);

  const userOptions = (() => {
    const byId = new Map<string, string>();
    for (const u of team ?? []) {
      const name = (u.name || u.email || '').trim();
      if (!u.id || !name) continue;
      byId.set(u.id, u.role ? `${name} (${u.role})` : name);
    }
    for (const id of audienceUserIds) {
      if (!byId.has(id)) byId.set(id, te('webWork.ops.notInTeam'));
    }
    return [...byId.entries()].map(([value, label]) => ({ value, label }));
  })();
  const staleAudienceIds = audienceUserIds.filter(
    (id) => !(team ?? []).some((u) => u.id === id),
  );

  const buildAudience = (): OpsFormAudience => {
    if (audienceMode === 'roles') {
      return { mode: 'roles', roles: audienceRoles as ('agent' | 'manager')[] };
    }
    if (audienceMode === 'users') {
      return { mode: 'users', userIds: audienceUserIds };
    }
    return { mode: 'all' };
  };

  const save = async (publishAfter = false) => {
    if (!name.trim()) {
      notifications.show({ title: te('app.required'), message: te('webWork.ops.formNameRequired'), color: 'warning' });
      return;
    }
    const badFormula = formulaFieldProblems(fields)[0];
    if (badFormula) {
      notifications.show({
        title: te('app.notSaved'),
        message: te('webWork.opsUi.formulaSaveBlocked', {
          label: badFormula.label,
          reason: badFormula.reason,
        }),
        color: 'warning',
      });
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: name.trim(),
        description: description.trim() || undefined,
        fields,
        audience: buildAudience(),
        groupIds,
        settings: {
          autoTimestamp,
          allowOffline,
          aiPurpose: formAi.aiPurpose.trim(),
          rules: formAi.rules.filter((r) => r.left && r.message.trim()),
          duplicateCheck: formAi.duplicateKeys.length
            ? { keys: formAi.duplicateKeys, windowDays: formAi.duplicateDays }
            : null,
          priorEntryKey: priorEntryKey || null,
          priorEntryShowKeys,
          leadLink,
        },
      };
      let formId = editId;
      let oldVersionEntries = 0;
      if (formId) {
        const saved = await OpsFormsService.updateForm(formId, body);
        oldVersionEntries = saved.oldVersionEntries ?? 0;
      } else {
        const created = await OpsFormsService.createForm(body);
        formId = created.id;
      }
      if (publishAfter && formId) {
        await OpsFormsService.publishForm(formId);
      }
      await queryClient.invalidateQueries({ queryKey: ['ops-forms'] });
      notifications.show({
        title: te('app.saved'),
        message: publishAfter ? te('webWork.ops.formPublished') : te('webWork.ops.formSaved'),
        color: 'success',
      });
      // Old entries still on the earlier questions: open the form page on Data health.
      if (formId && oldVersionEntries > 0) {
        notifications.show({
          message: te('webFormHealth.afterSave', { n: oldVersionEntries }),
          color: 'warning',
        });
        router.push(`/dashboard/operations/forms/${formId}?health=1`);
        return;
      }
      router.push('/dashboard/operations/forms');
    } catch (err: any) {
      notifications.show({
        title: te('app.failed'),
        message: err?.message || te('app.notSaved'),
        color: 'danger',
      });
      setSaving(false);
    }
  };

  if (!loaded) {
    return (
      <Center h={300}>
        <Loader />
      </Center>
    );
  }

  const archived = status === 'archived';

  return (
    <Stack
      gap="xs"
      style={{
        height: 'var(--vq-fill-h, calc(100dvh - 72px))',
        minHeight: 420,
      }}
    >
      <Group justify="space-between" wrap="nowrap" gap="sm" py={0} align="center">
        <Text fw={600} size="sm" lh={1.2} truncate>
          {editId ? te('webWork.ops.editForm') : te('webWork.ops.createForm')}
        </Text>
        {!archived && (
          <Group gap={6} wrap="nowrap">
            <Button
              size="compact-sm"
              variant="default"
              leftSection={<IconDeviceFloppy size={14} />}
              loading={saving}
              onClick={() => save(false)}
            >
              {status === 'published' ? te('app.save') : te('webWork.ops.draft')}
            </Button>
            {status !== 'published' && (
              <Button
                size="compact-sm"
                leftSection={<IconSend size={14} />}
                loading={saving}
                onClick={() => save(true)}
              >
                {te('webWork.ops.publish')}
              </Button>
            )}
            <Button
              size="compact-sm"
              variant="subtle"
              color="neutral"
              onClick={() => router.push('/dashboard/operations/forms')}
            >
              {te('app.cancel')}
            </Button>
          </Group>
        )}
        {archived && (
          <Button
            size="compact-sm"
            variant="subtle"
            onClick={() => router.push('/dashboard/operations/forms')}
          >
            {te('app.back')}
          </Button>
        )}
      </Group>

      {archived && (
        <Text c="danger" size="sm">
          {te('webWork.ops.archivedNoEdit')}
        </Text>
      )}

      <Box
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: stackedBuilder
            ? 'minmax(0, 1fr)'
            : previewDevice === 'mobile'
              ? 'minmax(0, 1fr) 392px'
              : 'minmax(0, 1fr) minmax(360px, 28%)',
          gridTemplateRows: stackedBuilder ? 'minmax(180px, 36vh) minmax(0, 1fr)' : 'minmax(0, 1fr)',
          gap: 16,
        }}
      >
        <Box style={{ minHeight: 0, overflow: 'auto', order: stackedBuilder ? 2 : 1 }}>
          <Stack gap="md">
            <Card withBorder p="lg">
              <Stack gap="md">
                <TextInput
                  label={te('webWork.ops.formName')}
                  placeholder={te('webWork.ops.formNameHint')}
                  value={name}
                  onChange={(e) => setName(e.currentTarget.value)}
                  required
                  disabled={archived}
                />
                <Textarea
                  label={te('webWork.ops.description')}
                  placeholder={te('webWork.ops.descriptionHint')}
                  value={description}
                  onChange={(e) => setDescription(e.currentTarget.value)}
                  disabled={archived}
                />
                {(workGroups?.length ?? 0) > 0 && (
                  <MultiSelect
                    label={te('form.groups')}
                    description={te('form.groupsHint')}
                    data={groupOptions(workGroups)}
                    value={groupIds}
                    onChange={setGroupIds}
                    searchable
                    clearable
                    disabled={archived}
                  />
                )}
                <Switch
                  label={te('webWork.ops.autoTimestamp')}
                  checked={autoTimestamp}
                  onChange={(e) => setAutoTimestamp(e.currentTarget.checked)}
                  disabled={archived}
                />
                <Switch
                  label={te('webWork.ops.allowOffline')}
                  description={te('webWork.ops.allowOfflineHint')}
                  checked={allowOffline}
                  onChange={(e) => setAllowOffline(e.currentTarget.checked)}
                  disabled={archived}
                />
                <FormAiSettings
                  value={formAi}
                  onChange={setFormAi}
                  questions={answerFieldOptions(fields)}
                  formId={editId}
                  disabled={archived}
                />
                <Select
                  label={te('webWork.ops.priorKey')}
                  description={te('webWork.ops.priorKeyHint')}
                  placeholder={te('webWork.ops.priorKeyPlaceholder')}
                  data={answerFieldOptions(fields)}
                  value={priorEntryKey}
                  onChange={setPriorEntryKey}
                  clearable
                  searchable
                  disabled={archived}
                />
                {priorEntryKey && (
                  <MultiSelect
                    label={te('webWork.ops.priorShow')}
                    description={te('webWork.ops.priorShowHint')}
                    data={answerFieldOptions(fields)}
                    value={priorEntryShowKeys}
                    onChange={(keys) => setPriorEntryShowKeys(keys.slice(0, 6))}
                    searchable
                    clearable
                    disabled={archived}
                  />
                )}
              </Stack>
            </Card>

            <FormLeadLinkSettings
              fields={fields}
              value={leadLink}
              onChange={setLeadLink}
              readOnly={archived}
            />

            <FormSaleMappingCard formId={editId} readOnly={archived} />

            <Card withBorder p="lg">
              <Stack gap="md">
                <div>
                  <Text fw={600}>{te('webWork.ops.audienceTitle')}</Text>
                  <Text size="xs" c="dimmed">
                    {te('webWork.ops.audienceHint')}
                  </Text>
                </div>
                <Radio.Group
                  value={audienceMode}
                  onChange={(v) => setAudienceMode(v as 'all' | 'roles' | 'users')}
                >
                  <Stack gap="xs" mt="xs">
                    <Radio value="all" label={te('webWork.ops.audienceAll')} disabled={archived} />
                    <Radio
                      value="roles"
                      label={te('webWork.ops.audienceRoles')}
                      disabled={archived}
                    />
                    <Radio value="users" label={te('webWork.ops.audienceUsers')} disabled={archived} />
                  </Stack>
                </Radio.Group>

                {audienceMode === 'roles' && (
                  <Group pl="lg">
                    <Checkbox
                      label={te('webWork.ops.roleWorkers')}
                      checked={audienceRoles.includes('agent')}
                      onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        setAudienceRoles((prev) =>
                          checked ? [...prev, 'agent'] : prev.filter((r) => r !== 'agent'),
                        );
                      }}
                      disabled={archived}
                    />
                    <Checkbox
                      label={te('webWork.ops.roleSupervisors')}
                      checked={audienceRoles.includes('manager')}
                      onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        setAudienceRoles((prev) =>
                          checked ? [...prev, 'manager'] : prev.filter((r) => r !== 'manager'),
                        );
                      }}
                      disabled={archived}
                    />
                  </Group>
                )}

                {audienceMode === 'users' && (
                  <MultiSelect
                    pl="lg"
                    label={te('webWork.ops.members')}
                    placeholder={te('webWork.ops.selectMembers')}
                    data={userOptions}
                    value={audienceUserIds}
                    onChange={setAudienceUserIds}
                    searchable
                    disabled={archived}
                  />
                )}
                {audienceMode === 'users' && staleAudienceIds.length > 0 && (team ?? []).length > 0 && (
                  <Text size="xs" c="warning" pl="lg">
                    {te('webWork.ops.staleMembers')}
                  </Text>
                )}
              </Stack>
            </Card>

            <Card withBorder p="lg">
          <Text fw={600} mb="xs">
            {te('webWork.ops.fields')}
          </Text>
          <Text size="xs" c="dimmed" mb="sm">
            {te('webWork.ops.fieldsHint')}
          </Text>
          <FieldListEditor
            fields={fields}
            dependencyOptions={answerFieldOptions(fields)}
            numericFieldOptions={numericAnswerFieldOptions(fields)}
            enableRepeatUI
            enableReorder
            allowVisibleTo
            onChange={setFields}
            readOnly={archived}
            bg="var(--mantine-color-body)"
            usedKeys={usedKeys}
            mediaContextId={editId || 'draft'}
            allowLookup={!!flags?.lookup}
            lookupFormOptions={lookupFormOptions}
            allowSubform
            allowLookupAnswerPull={!!flags?.lookup && !!flags?.lookupAnswerPull}
            formulaOn={flowFlags?.formulaFields === true}
            selectOtherOn={flags?.creatableSelect === true}
            groupInheritOn={flags?.groupInherit === true}
            datetimeOn={flowFlags?.datetimeFields === true}
            formFields={fields}
            allowLeadLink
          />
          {!archived && (
            <Group mt="sm" gap="xs">
              <Button
                size="xs"
                variant="light"
                onClick={() => setFields((prev) => [...prev, blankField(collectAllFieldKeys(prev))])}
              >
                + {te('webWork.ops.addQuestion')}
              </Button>
              <Button
                size="xs"
                variant="subtle"
                onClick={() =>
                  setFields((prev) => [
                    ...prev,
                    blankField(collectAllFieldKeys(prev), { type: 'heading', label: 'Heading' }),
                  ])
                }
              >
                + {te('webWork.ops.heading')}
              </Button>
              <Button
                size="xs"
                variant="subtle"
                onClick={() =>
                  setFields((prev) => [
                    ...prev,
                    blankField(collectAllFieldKeys(prev), { type: 'divider', label: '' }),
                  ])
                }
              >
                + {te('webWork.ops.divider')}
              </Button>
            </Group>
          )}
            </Card>
          </Stack>
        </Box>

        <Box
          style={{
            minHeight: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            order: stackedBuilder ? 1 : 2,
          }}
        >
          <Card
            withBorder
            p="sm"
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <Group justify="space-between" mb="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
              <div>
                <Text fw={600} size="sm">
                  {te('webWork.ops.livePreview')}
                </Text>
                <Text size="xs" c="dimmed">
                  {te('webWork.ops.livePreviewHint')}
                </Text>
              </div>
              <SegmentedControl
                size="xs"
                value={previewDevice}
                onChange={(v) => setPreviewDevice(v as 'desktop' | 'mobile')}
                data={[
                  { value: 'desktop', label: <IconDeviceDesktop size={14} /> },
                  { value: 'mobile', label: <IconDeviceMobile size={14} /> },
                ]}
              />
            </Group>
            <Box
              style={
                previewDevice === 'mobile'
                  ? {
                      width: 340,
                      maxWidth: '100%',
                      marginInline: 'auto',
                      flex: 1,
                      minHeight: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      border: '6px solid var(--mantine-color-ink-6)',
                      borderRadius: 24,
                      overflow: 'hidden',
                      background: 'var(--mantine-color-body)',
                    }
                  : {
                      flex: 1,
                      minHeight: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      overflow: 'hidden',
                    }
              }
            >
              {previewDevice === 'mobile' && (
                <Box
                  h={18}
                  style={{
                    flexShrink: 0,
                    background: 'var(--mantine-color-ink-6)',
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <Box
                    w={56}
                    h={5}
                    style={{ borderRadius: 4, background: 'var(--mantine-color-ink-3)' }}
                  />
                </Box>
              )}
              <Box
                p={previewDevice === 'mobile' ? 'sm' : 0}
                style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}
              >
                <Group justify="space-between" mb="sm" wrap="nowrap">
                  <div>
                    <Text fw={700} size="sm">
                      {name.trim() || te('webWork.ops.untitledForm')}
                    </Text>
                    {description.trim() ? (
                      <Text c="dimmed" size="xs" lineClamp={2}>
                        {description}
                      </Text>
                    ) : null}
                  </div>
                  <Badge variant="light" size="sm">
                    {te('webWork.ops.preview')}
                  </Badge>
                </Group>
                {fields.length === 0 ? (
                  <Text c="dimmed" size="sm">
                    {te('webWork.ops.previewEmpty')}
                  </Text>
                ) : (
                  <OpsDynamicForm
                    fields={fields}
                    values={previewValues}
                    onChange={(key, value) =>
                      setPreviewValues((prev) => ({ ...prev, [key]: value }))
                    }
                    mediaContextId={editId || 'draft'}
                    formId={editId || undefined}
                    standaloneForm
                  />
                )}
                <Group justify="space-between" mt="md" wrap="nowrap">
                  <Button variant="subtle" color="neutral" size="xs" disabled>
                    {te('app.cancel')}
                  </Button>
                  <Button leftSection={<IconSend size={14} />} size="xs" disabled>
                    {te('app.submit')}
                  </Button>
                </Group>
              </Box>
            </Box>
          </Card>
        </Box>
      </Box>
    </Stack>
  );
}

export default function FormBuilderPage() {
  return (
    <Suspense
      fallback={
        <Center h={300}>
          <Loader />
        </Center>
      }
    >
      <FormBuilderInner />
    </Suspense>
  );
}
