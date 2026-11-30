'use client';

import React from 'react';
import {
  ActionIcon,
  Button,
  Card,
  Checkbox,
  Group,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
} from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/utils/api';
import { useLeadFields } from '@/services/lead-fields.service';
import { TeamService } from '@/services/team.service';
import { TagPicker } from '@/components/tags/TagPicker';
import type { OpsFormLeadLink } from '@/services/operations.service';
import type { OpsFieldDefinition } from './ops-field-types';
import { useT } from '@/i18n/app';

const NOT_ANSWERS = new Set(['group', 'subform', 'file', 'heading', 'description', 'divider']);

/** Form settings → what a slip does to its lead once the "Link to lead" phone question matches. */
export function FormLeadLinkSettings({
  fields,
  value,
  onChange,
  readOnly,
}: {
  fields: OpsFieldDefinition[];
  value: OpsFormLeadLink;
  onChange: (next: OpsFormLeadLink) => void;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const linked = fields.find((f) => f.type === 'phone' && f.linkToLead);
  const { data: stages = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ['leadStages'],
    queryFn: () => api.get('/lead-stages').then((r: any) => r),
    enabled: !!linked,
  });
  const { data: team = [] } = useQuery({
    queryKey: ['team-users'],
    queryFn: () => TeamService.listUsers(),
    enabled: !!linked,
  });
  const { data: leadFieldsView } = useLeadFields();

  if (!linked) {
    return (
      <Card withBorder radius="md" p="md">
        <Text fw={600} size="sm">
          {t('webWork.opsUi.llTitle')}
        </Text>
        <Text size="xs" c="dimmed" mt={4}>
          {t('webWork.opsUi.llOffHint')}
        </Text>
      </Card>
    );
  }

  const actions = value.actions ?? {};
  const setActions = (patch: Partial<NonNullable<OpsFormLeadLink['actions']>>) =>
    onChange({ ...value, actions: { ...actions, ...patch } });

  const questionOptions = fields
    .filter((f) => f.key && !NOT_ANSWERS.has(f.type))
    .map((f) => ({ value: f.key, label: f.label || f.key }));
  const leadFieldOptions = (leadFieldsView?.fields ?? [])
    .filter((f) => f.storage !== 'phone')
    .map((f) => ({ value: f.key, label: f.label }));
  const memberOptions = team
    .filter((u) => u.status !== 'suspended')
    .map((u) => ({ value: u.id, label: u.name || u.email || u.id }));
  const mapRows = Object.entries(actions.fieldMap ?? {});
  const setMapRows = (rows: [string, string][]) =>
    setActions({ fieldMap: Object.fromEntries(rows.filter(([k]) => k)) });
  const assignMode = actions.assign?.mode ?? 'none';

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <div>
          <Text fw={600} size="sm">
            {t('webWork.opsUi.llTitle')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webWork.opsUi.llOnHint', { question: linked.label || linked.key })}
          </Text>
        </div>

        <Switch
          label={t('webWork.opsUi.llCreateLead')}
          description={t('webWork.opsUi.llCreateLeadHint')}
          checked={value.createLead === true}
          disabled={readOnly}
          onChange={(e) => onChange({ ...value, createLead: e.currentTarget.checked })}
        />
        {value.createLead && (
          <Select
            label={t('webWork.opsUi.llNameFrom')}
            placeholder={t('webWork.opsUi.llNameFromHint')}
            data={questionOptions.filter((o) => o.value !== linked.key)}
            value={value.nameKey ?? null}
            onChange={(v) => onChange({ ...value, nameKey: v ?? undefined })}
            clearable
            disabled={readOnly}
          />
        )}

        <Text fw={600} size="sm" mt="xs">
          {t('webWork.opsUi.llActions')}
        </Text>
        <Text size="xs" c="dimmed" mt={-8}>
          {t('webWork.opsUi.llActionsHint')}
        </Text>

        <Select
          label={t('webWork.opsUi.llChangeStage')}
          description={t('webWork.opsUi.llChangeStageHint')}
          placeholder={t('webWork.opsUi.llNoStageChange')}
          data={stages.map((s) => ({ value: s.id, label: s.name }))}
          value={actions.stageId ?? null}
          onChange={(v) => setActions({ stageId: v ?? undefined })}
          clearable
          searchable
          disabled={readOnly}
        />
        <TagPicker
          label={t('webWork.opsUi.llAddTags')}
          value={actions.tags ?? []}
          onChange={(tags) => setActions({ tags: tags.length ? tags : undefined })}
        />

        <div>
          <Text size="sm" fw={500}>
            {t('webWork.opsUi.llCopyAnswers')}
          </Text>
          <Stack gap={6} mt={6}>
            {mapRows.map(([leadKey, formKey], i) => (
              <Group key={`${leadKey}-${i}`} gap="xs" wrap="nowrap" align="flex-end">
                <Select
                  placeholder={t('webWork.opsUi.llLeadField')}
                  data={leadFieldOptions}
                  value={leadKey || null}
                  onChange={(v) => {
                    const next = [...mapRows];
                    next[i] = [v ?? '', formKey];
                    setMapRows(next);
                  }}
                  searchable
                  disabled={readOnly}
                  style={{ flex: 1 }}
                />
                <Text size="xs" c="dimmed" pb={8}>
                  ←
                </Text>
                <Select
                  placeholder={t('webWork.opsUi.llFormQuestion')}
                  data={questionOptions}
                  value={formKey || null}
                  onChange={(v) => {
                    const next = [...mapRows];
                    next[i] = [leadKey, v ?? ''];
                    setMapRows(next);
                  }}
                  searchable
                  disabled={readOnly}
                  style={{ flex: 1 }}
                />
                <ActionIcon
                  variant="subtle"
                  color="danger"
                  mb={4}
                  aria-label={t('webWork.opsUi.llRemoveMapping')}
                  disabled={readOnly}
                  onClick={() => setMapRows(mapRows.filter((_, j) => j !== i))}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
            ))}
            {!readOnly && (
              <Button
                variant="subtle"
                size="xs"
                leftSection={<IconPlus size={14} />}
                style={{ alignSelf: 'flex-start' }}
                onClick={() => {
                  const free = leadFieldOptions.find((o) => !(actions.fieldMap ?? {})[o.value]);
                  if (free) setMapRows([...mapRows, [free.value, '']]);
                }}
              >
                {t('webWork.opsUi.llAddField')}
              </Button>
            )}
          </Stack>
        </div>

        <Select
          label={t('webWork.opsUi.llAssign')}
          data={[
            { value: 'none', label: t('webWork.opsUi.llAssignNone') },
            { value: 'submitter', label: t('webWork.opsUi.llAssignSubmitter') },
            { value: 'user', label: t('webWork.opsUi.llAssignUser') },
          ]}
          value={assignMode}
          onChange={(v) =>
            setActions({
              assign:
                v === 'submitter' || v === 'user'
                  ? {
                      mode: v,
                      userId: v === 'user' ? actions.assign?.userId : undefined,
                      onlyIfUnassigned: actions.assign?.onlyIfUnassigned ?? true,
                    }
                  : undefined,
            })
          }
          allowDeselect={false}
          disabled={readOnly}
        />
        {assignMode === 'user' && (
          <Select
            placeholder={t('webWork.opsUi.llPickMember')}
            data={memberOptions}
            value={actions.assign?.userId ?? null}
            onChange={(v) =>
              setActions({ assign: { ...actions.assign!, userId: v ?? undefined } })
            }
            searchable
            disabled={readOnly}
          />
        )}
        {assignMode !== 'none' && (
          <Checkbox
            label={t('webWork.opsUi.llOnlyUnassigned')}
            checked={actions.assign?.onlyIfUnassigned !== false}
            disabled={readOnly}
            onChange={(e) =>
              setActions({
                assign: { ...actions.assign!, onlyIfUnassigned: e.currentTarget.checked },
              })
            }
          />
        )}

        <Textarea
          label={t('webWork.opsUi.llNote')}
          description={t('webWork.opsUi.llNoteHint', { form: '{form}' })}
          placeholder={t('webWork.opsUi.llNotePlaceholder', { form: '{form}' })}
          autosize
          minRows={1}
          value={actions.note ?? ''}
          onChange={(e) => setActions({ note: e.currentTarget.value || undefined })}
          disabled={readOnly}
        />
      </Stack>
    </Card>
  );
}
