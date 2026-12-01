'use client';

import React, { useEffect, useState } from 'react';
import { ActionIcon, Badge, Button, Group, Select, Stack, Switch, Text, Textarea, TextInput } from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import {
  LEAD_FIELDS_QUERY_KEY,
  buildLeadKeyPickerData,
  resolveLeadKey,
  useLeadFields,
} from '@/services/lead-fields.service';

type ExitCriterion = { key: string; label: string };

export type PipelineStage = {
  id: string;
  name: string;
  slug?: string | null;
  kind?: string;
  exitCriteria?: ExitCriterion[];
  handoffToHuman?: boolean;
  countsAsQualified?: boolean;
  autoAdvanceToStageId?: string | null;
  aiInstructions?: string | null;
};

type RuleSummary = { trigger: string; toStageSlug: string; fromStageSlug?: string | null; enabled: boolean };

const inputStyles = { input: { background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' } };

/**
 * Inline details of one pipeline stage (§10bb) — exit criteria (edited right here, as before),
 * where the lead goes automatically once they are met, handoff on arrival, and which auto-move
 * rules lead into / out of the stage. Name / slug / colour / kind stay in the stage edit form.
 */
export function PipelineStageDetails({
  stage,
  stages,
  rules,
}: {
  stage: PipelineStage;
  stages: PipelineStage[];
  rules: RuleSummary[];
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: leadFields } = useLeadFields();
  const [criteria, setCriteria] = useState<ExitCriterion[]>(stage.exitCriteria || []);
  useEffect(() => setCriteria(stage.exitCriteria || []), [stage.exitCriteria]);
  const [instructions, setInstructions] = useState(stage.aiInstructions || '');
  useEffect(() => setInstructions(stage.aiInstructions || ''), [stage.aiInstructions]);
  const instructionsDirty = instructions.trim() !== (stage.aiInstructions || '').trim();

  const save = useMutation({
    mutationFn: (data: Record<string, unknown>) => api.put(`/lead-stages/${stage.id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leadStages'] });
      // An unsaved Lead Fields dictionary is proposed from the stages' exit criteria.
      if (leadFields && !leadFields.saved) queryClient.invalidateQueries({ queryKey: LEAD_FIELDS_QUERY_KEY });
      notifications.show({
        title: t('app.saved'),
        message: t('webAi.stage.updated', { name: stage.name }),
        color: 'success',
      });
    },
    onError: (err: any) =>
      notifications.show({ title: t('app.notSaved'), message: err?.message || t('app.unknown'), color: 'danger' }),
  });

  const cleaned = criteria.filter((c) => c.key.trim() && c.label.trim());
  const dirty = JSON.stringify(cleaned) !== JSON.stringify(stage.exitCriteria || []);
  const incomplete = criteria.some((c) => !!c.key.trim() !== !!c.label.trim());
  const duplicateKeys = new Set(
    cleaned.map((c) => c.key.trim().toLowerCase()).filter((k, i, all) => all.indexOf(k) !== i),
  );
  // Once Lead Fields are saved the server only accepts their keys, old names and signals.
  const unknownKey = (key: string) =>
    !!key && !!leadFields?.saved && resolveLeadKey(leadFields, key).kind === 'unknown';
  const blocked = incomplete || duplicateKeys.size > 0 || criteria.some((c) => unknownKey(c.key));
  const setAt = (i: number, patch: Partial<ExitCriterion>) =>
    setCriteria(criteria.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  const keyPickerData = buildLeadKeyPickerData(leadFields, {
    includeSignals: true,
    currentKeys: [...criteria.map((c) => c.key), ...(stage.exitCriteria || []).map((c) => c.key)],
  });
  const dictLabel = (key: string) => {
    const r = resolveLeadKey(leadFields, key);
    return r.kind === 'field' ? r.field.label : r.kind === 'signal' ? r.signal.label : '';
  };
  const pickKey = (i: number, key: string) => {
    const prev = criteria[i];
    // Fill the label from the dictionary unless the user typed their own.
    const autoLabel = !prev.label.trim() || prev.label === dictLabel(prev.key);
    setAt(i, { key, ...(autoLabel ? { label: dictLabel(key) || prev.label } : {}) });
  };

  const otherStages = stages.filter((s) => s.id !== stage.id);
  const rulesIn = rules.filter((r) => r.enabled && r.toStageSlug === stage.slug);
  const rulesOut = rules.filter((r) => r.enabled && r.fromStageSlug && r.fromStageSlug === stage.slug);
  const hasCriteria = (stage.exitCriteria || []).length > 0;

  return (
    <Stack gap="md" p="md" style={{ background: 'var(--color-bg-subtle, var(--color-bg-input))' }}>
      <div>
        <Group justify="space-between" mb={4}>
          <Text size="sm" fw={600}>
            {t('webAi.stage.exitCriteria')}
          </Text>
          <Button
            size="xs"
            variant="subtle"
            leftSection={<IconPlus size={14} />}
            onClick={() => setCriteria([...criteria, { key: '', label: '' }])}
          >
            {t('webAi.stage.addCriterion')}
          </Button>
        </Group>
        <Text size="xs" c="dimmed" mb="xs">
          {t('webAi.stage.exitCriteriaHelp')}
        </Text>
        <Stack gap="xs">
          {criteria.map((c, i) => (
            <Group key={i} gap="xs" wrap="nowrap" align="flex-start">
              <Select
                placeholder={t('webAi.stage.pickField')}
                searchable
                nothingFoundMessage={t('webAi.stage.notInFieldsAdd')}
                data={keyPickerData}
                value={c.key || null}
                allowDeselect={false}
                onChange={(v) => v && pickKey(i, v)}
                comboboxProps={{ withinPortal: true }}
                maxDropdownHeight={320}
                error={
                  unknownKey(c.key)
                    ? t('webAi.stage.notInFields')
                    : duplicateKeys.has(c.key.trim().toLowerCase())
                      ? t('webAi.stage.alreadyCriterion')
                      : undefined
                }
                styles={{ root: { flex: 1 }, ...inputStyles }}
              />
              <TextInput
                placeholder={t('webAi.stage.labelPlaceholder')}
                value={c.label}
                onChange={(e) => setAt(i, { label: e.currentTarget.value })}
                styles={{ root: { flex: 1 }, ...inputStyles }}
              />
              <ActionIcon
                color="danger"
                variant="subtle"
                aria-label={t('webAi.stage.removeCriterion')}
                onClick={() => setCriteria(criteria.filter((_, idx) => idx !== i))}
              >
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          ))}
          {!criteria.length && (
            <Text size="xs" c="dimmed">
              {t('webAi.stage.noCriteria')}
            </Text>
          )}
        </Stack>
        {(dirty || incomplete) && (
          <Group justify="flex-end" mt="xs" gap="xs">
            <Button size="xs" variant="default" onClick={() => setCriteria(stage.exitCriteria || [])}>
              {t('webAi.stopLabels.reset')}
            </Button>
            <Button
              size="xs"
              loading={save.isPending}
              disabled={blocked}
              onClick={() => save.mutate({ exitCriteria: cleaned })}
            >
              {t('webAi.stage.saveCriteria')}
            </Button>
          </Group>
        )}
      </div>

      <div>
        <Textarea
          label={t('webAi.stage.instructionsLabel')}
          description={t('webAi.stage.instructionsDesc')}
          placeholder={t('webAi.stage.instructionsPlaceholder')}
          autosize
          minRows={2}
          maxRows={8}
          maxLength={4000}
          value={instructions}
          onChange={(e) => setInstructions(e.currentTarget.value)}
          styles={inputStyles}
        />
        {instructionsDirty && (
          <Group justify="flex-end" mt="xs" gap="xs">
            <Button size="xs" variant="default" onClick={() => setInstructions(stage.aiInstructions || '')}>
              {t('webAi.stopLabels.reset')}
            </Button>
            <Button
              size="xs"
              loading={save.isPending}
              onClick={() => save.mutate({ aiInstructions: instructions.trim() || null })}
            >
              {t('webAi.stage.saveInstructions')}
            </Button>
          </Group>
        )}
      </div>

      <Select
        label={t('webAi.stage.autoAdvanceLabel')}
        description={
          hasCriteria
            ? t('webAi.stage.autoAdvanceDesc')
            : t('webAi.stage.addCriteriaFirst')
        }
        placeholder={t('webAi.stage.autoAdvanceOff')}
        clearable
        disabled={!hasCriteria || save.isPending}
        data={otherStages.map((s) => ({ value: s.id, label: s.name }))}
        value={stage.autoAdvanceToStageId || null}
        onChange={(v) => save.mutate({ autoAdvanceToStageId: v || null })}
        comboboxProps={{ withinPortal: true }}
        styles={inputStyles}
      />

      <Switch
        label={t('webAi.stage.handoffLabel')}
        description={t('webAi.stage.handoffDesc')}
        checked={!!stage.handoffToHuman}
        disabled={save.isPending}
        onChange={(e) => save.mutate({ handoffToHuman: e.currentTarget.checked })}
      />

      {stage.kind !== 'won' && stage.kind !== 'lost' && (
        <>
          <Switch
            label={t('webAi.stage.qualifiedLabel')}
            description={t('webAi.stage.qualifiedDesc')}
            checked={!!stage.countsAsQualified}
            disabled={save.isPending}
            onChange={(e) => save.mutate({ countsAsQualified: e.currentTarget.checked })}
          />
        </>
      )}

      <Group gap="xs">
        <Text size="xs" c="dimmed">
          {t('webAi.stage.rulesInto')}
        </Text>
        {rulesIn.length ? (
          rulesIn.map((r, i) => (
            <Badge key={i} size="xs" variant="light" color="neutral" style={{ textTransform: 'none' }}>
              {r.trigger}
              {r.fromStageSlug ? ` ${t('webAi.stage.fromSlug', { slug: r.fromStageSlug })}` : ''}
            </Badge>
          ))
        ) : (
          <Text size="xs" c="dimmed">
            {t('webAi.stage.none')}
          </Text>
        )}
        {rulesOut.length > 0 && (
          <Text size="xs" c="dimmed">
            · {t('webAi.stage.rulesOut', { n: rulesOut.length })}
          </Text>
        )}
      </Group>
    </Stack>
  );
}
