'use client';

import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  MultiSelect,
  SegmentedControl,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import {
  TaskEngineAdmin,
  type DoerRule,
  type DoerRuleCondition,
  type ProcessStep,
} from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';
import type { TeamMember } from './useTaskEngineRefs';

/**
 * "Who handles which blocks" on a step: per person, blocks whose start-form
 * answers match. Fields and options come from the chain's start form.
 */
export function DoerRulesSettings({
  templateId,
  step,
  draft,
  members,
  disabled,
  onChange,
}: {
  templateId: string;
  step: ProcessStep;
  draft: ProcessStep;
  members?: TeamMember[];
  disabled: boolean;
  onChange: (patch: Partial<ProcessStep>) => void;
}) {
  const { t } = useTe();
  const rules = draft.doerRules ?? [];
  const people = draft.assigneeUserIds ?? [];
  const name = (id: string) => members?.find((m) => m.id === id)?.name ?? '?';

  const { data: fieldData } = useQuery({
    queryKey: ['te-doer-fields', templateId],
    queryFn: () => TaskEngineAdmin.doerRuleFields(templateId),
    staleTime: 60_000,
  });
  const fields = fieldData?.fields ?? [];

  // Preview follows the draft, a moment after the owner stops editing.
  const draftKey = JSON.stringify({ rules, people });
  const [previewKey, setPreviewKey] = useState(draftKey);
  useEffect(() => {
    const h = setTimeout(() => setPreviewKey(draftKey), 500);
    return () => clearTimeout(h);
  }, [draftKey]);
  const { data: preview } = useQuery({
    queryKey: ['te-doer-preview', step.id, previewKey],
    queryFn: () => {
      const body = JSON.parse(previewKey) as { rules: DoerRule[]; people: string[] };
      return TaskEngineAdmin.doerRulesPreview(templateId, step.id, {
        doerRules: body.rules.filter((r) => r.userId && r.when.some((c) => c.field && c.values.length)),
        assigneeUserIds: body.people,
      });
    },
    enabled: rules.length > 0,
  });

  const setRules = (next: DoerRule[]) => onChange({ doerRules: next });
  const setRule = (i: number, patch: Partial<DoerRule>) =>
    setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setCond = (i: number, k: number, patch: Partial<DoerRuleCondition>) =>
    setRule(i, { when: rules[i].when.map((c, j) => (j === k ? { ...c, ...patch } : c)) });
  const usedPeople = new Set(rules.map((r) => r.userId));
  const firstFree = people.find((id) => !usedPeople.has(id)) ?? people[0] ?? '';

  if (!people.length && !rules.length) return null;

  const unmatchedValue = draft.unmatchedTo ?? 'everyone';
  return (
    <Card withBorder radius="md" p="sm">
      <Stack gap="xs">
        <div>
          <Text fw={600} size="sm">{t('doer.title')}</Text>
          <Text size="xs" c="dimmed">{t('doer.help')}</Text>
        </div>
        {!fields.length && (
          <Alert color="yellow" variant="light">{t('doer.noFields')}</Alert>
        )}
        {rules.map((rule, i) => (
          <Card key={i} withBorder radius="sm" p="xs">
            <Stack gap={6}>
              <Group justify="space-between" wrap="nowrap">
                <Select
                  size="xs"
                  label={t('doer.person')}
                  data={people.map((id) => ({ value: id, label: name(id) }))}
                  value={rule.userId || null}
                  onChange={(v) => setRule(i, { userId: v ?? '' })}
                  disabled={disabled}
                  style={{ flex: 1 }}
                />
                {preview && rule.userId && (
                  <Badge variant="light" mt={18}>
                    {t('doer.blocksNow', {
                      n: preview.people.find((p) => p.userId === rule.userId)?.blocks ?? 0,
                    })}
                  </Badge>
                )}
                <ActionIcon
                  variant="subtle"
                  color="red"
                  mt={18}
                  aria-label={t('doer.removeRule')}
                  onClick={() => setRules(rules.filter((_, j) => j !== i))}
                  disabled={disabled}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
              {rule.when.map((c, k) => {
                const field = fields.find((f) => f.key === c.field);
                const options = [...new Set([...(field?.options ?? []), ...c.values])];
                return (
                  <Group key={k} gap="xs" align="flex-end" wrap="nowrap">
                    <Text size="xs" c="dimmed" w={34}>{k === 0 ? t('doer.when') : t('doer.and')}</Text>
                    <Select
                      size="xs"
                      placeholder={t('doer.field')}
                      data={fields.map((f) => ({ value: f.key, label: f.label }))}
                      value={c.field || null}
                      onChange={(v) => setCond(i, k, { field: v ?? '', values: [] })}
                      disabled={disabled}
                      searchable
                      style={{ flex: 1 }}
                    />
                    <Select
                      size="xs"
                      w={110}
                      data={[
                        { value: 'in', label: t('doer.opIn') },
                        { value: 'neq', label: t('doer.opNot') },
                      ]}
                      value={c.op === 'neq' ? 'neq' : 'in'}
                      onChange={(v) => setCond(i, k, { op: v === 'neq' ? 'neq' : 'in' })}
                      disabled={disabled}
                      allowDeselect={false}
                    />
                    <MultiSelect
                      size="xs"
                      placeholder={t('doer.values')}
                      data={options}
                      value={c.values}
                      onChange={(v) => setCond(i, k, { values: v })}
                      disabled={disabled || !c.field}
                      searchable
                      style={{ flex: 2 }}
                    />
                    {rule.when.length > 1 && (
                      <ActionIcon
                        variant="subtle"
                        color="gray"
                        aria-label={t('doer.removeCondition')}
                        onClick={() => setRule(i, { when: rule.when.filter((_, j) => j !== k) })}
                        disabled={disabled}
                      >
                        <IconTrash size={14} />
                      </ActionIcon>
                    )}
                  </Group>
                );
              })}
              <Group>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  leftSection={<IconPlus size={12} />}
                  onClick={() => setRule(i, { when: [...rule.when, { field: '', op: 'in', values: [] }] })}
                  disabled={disabled}
                >
                  {t('doer.addCondition')}
                </Button>
              </Group>
            </Stack>
          </Card>
        ))}
        <Group>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconPlus size={14} />}
            onClick={() =>
              setRules([...rules, { userId: firstFree, when: [{ field: fields[0]?.key ?? '', op: 'in', values: [] }] }])
            }
            disabled={disabled || !people.length}
          >
            {t('doer.addRule')}
          </Button>
        </Group>
        {rules.length > 0 && (
          <>
            <Stack gap={4}>
              <Text size="xs" fw={500}>{t('doer.mode')}</Text>
              <SegmentedControl
                size="xs"
                data={[
                  { value: 'show', label: t('doer.modeShow') },
                  { value: 'assign', label: t('doer.modeAssign') },
                ]}
                value={draft.doerRulesMode ?? 'show'}
                onChange={(v) => onChange({ doerRulesMode: v as 'show' | 'assign' })}
                disabled={disabled}
              />
              <Text size="xs" c="dimmed">
                {(draft.doerRulesMode ?? 'show') === 'assign' ? t('doer.modeAssignHelp') : t('doer.modeShowHelp')}
              </Text>
            </Stack>
            <Select
              size="xs"
              label={t('doer.unmatched')}
              data={[
                { value: 'everyone', label: t('doer.unmatchedEveryone') },
                { value: 'managers', label: t('doer.unmatchedManagers') },
                ...(members ?? []).map((m) => ({ value: m.id, label: m.name })),
              ]}
              value={unmatchedValue}
              onChange={(v) => onChange({ unmatchedTo: v ?? 'everyone' })}
              disabled={disabled}
              searchable
              allowDeselect={false}
            />
            {preview && (
              <Text size="xs" c="dimmed">
                {t('doer.previewLine', {
                  open: preview.openBlocks,
                  split: preview.people
                    .filter((p) => rules.some((r) => r.userId === p.userId))
                    .map((p) => `${p.name}: ${p.blocks}`)
                    .join(', '),
                  none: preview.unmatched,
                })}
              </Text>
            )}
          </>
        )}
      </Stack>
    </Card>
  );
}
