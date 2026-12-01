'use client';

import { useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Group,
  List,
  MultiSelect,
  NumberInput,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { OpsFormsService, type OpsFormRule } from '@/services/operations.service';

export type FormAiValue = {
  aiPurpose: string;
  duplicateKeys: string[];
  duplicateDays: number;
  rules: OpsFormRule[];
};

const OPS: OpsFormRule['op'][] = ['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'required_if'];

/**
 * Form-level AI & checks: when the form is used (AI purpose), checks across answers, the duplicate
 * check and a rule-based setup check (no AI cost). The same settings are on MCP (update_form_ai_setup).
 */
export function FormAiSettings({
  value,
  onChange,
  questions,
  formId,
  disabled,
}: {
  value: FormAiValue;
  onChange: (next: FormAiValue) => void;
  questions: { value: string; label: string }[];
  formId?: string | null;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [check, setCheck] = useState<{ score: number; issues: Array<{ level: string; what: string }> } | null>(null);
  const [checking, setChecking] = useState(false);
  const set = (patch: Partial<FormAiValue>) => onChange({ ...value, ...patch });
  const setRule = (i: number, patch: Partial<OpsFormRule>) =>
    set({ rules: value.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  return (
    <Paper withBorder p="sm" radius="sm">
      <Stack gap="sm">
        <Text fw={600} size="sm">
          {t('webWork.opsForm.formAi.title')}
        </Text>
        <Textarea
          label={t('webWork.opsForm.formAi.purpose')}
          description={t('webWork.opsForm.formAi.purposeHelp')}
          value={value.aiPurpose}
          onChange={(e) => set({ aiPurpose: e.currentTarget.value })}
          maxLength={500}
          minRows={2}
          disabled={disabled}
        />

        <Group grow align="flex-end">
          <MultiSelect
            label={t('webWork.opsForm.formAi.duplicate')}
            description={t('webWork.opsForm.formAi.duplicateHelp')}
            data={questions}
            value={value.duplicateKeys}
            onChange={(v) => set({ duplicateKeys: v })}
            clearable
            searchable
            disabled={disabled}
          />
          <NumberInput
            label={t('webWork.opsForm.formAi.duplicateDays')}
            min={1}
            max={365}
            value={value.duplicateDays}
            onChange={(v) => set({ duplicateDays: Number(v) || 30 })}
            disabled={disabled || !value.duplicateKeys.length}
          />
        </Group>

        <Stack gap={6}>
          <Text size="sm" fw={500}>
            {t('webWork.opsForm.formAi.rules')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webWork.opsForm.formAi.rulesHelp')}
          </Text>
          {value.rules.map((r, i) => {
            const rightIsQuestion = typeof r.right === 'string' && r.right.startsWith('@');
            return (
              <Paper key={i} withBorder p="xs" radius="sm">
                <Group gap="xs" align="flex-end" wrap="wrap">
                  <Select
                    label={t('webWork.opsForm.formAi.ruleLeft')}
                    data={questions}
                    value={r.left || null}
                    onChange={(v) => setRule(i, { left: v ?? '' })}
                    disabled={disabled}
                    style={{ minWidth: 140 }}
                  />
                  <Select
                    label={t('webWork.opsForm.formAi.ruleOp')}
                    data={OPS.map((o) => ({ value: o, label: t(`webWork.opsForm.formAi.op.${o}`) }))}
                    value={r.op}
                    onChange={(v) => setRule(i, { op: (v as OpsFormRule['op']) ?? 'eq' })}
                    disabled={disabled}
                    style={{ minWidth: 140 }}
                  />
                  <Select
                    label={t('webWork.opsForm.formAi.ruleRight')}
                    data={[{ value: '__value', label: t('webWork.opsForm.formAi.fixedValue') }, ...questions]}
                    value={rightIsQuestion ? String(r.right).slice(1) : '__value'}
                    onChange={(v) => setRule(i, { right: !v || v === '__value' ? '' : `@${v}` })}
                    disabled={disabled}
                    style={{ minWidth: 140 }}
                  />
                  {!rightIsQuestion && (
                    <TextInput
                      label={t('webWork.opsForm.formAi.value')}
                      value={String(r.right ?? '')}
                      onChange={(e) => setRule(i, { right: e.currentTarget.value })}
                      disabled={disabled}
                      style={{ width: 110 }}
                    />
                  )}
                  <TextInput
                    label={t('webWork.opsForm.formAi.message')}
                    value={r.message}
                    onChange={(e) => setRule(i, { message: e.currentTarget.value })}
                    disabled={disabled}
                    style={{ flex: 1, minWidth: 180 }}
                  />
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    aria-label={t('webWork.opsForm.formAi.removeRule')}
                    onClick={() => set({ rules: value.rules.filter((_, j) => j !== i) })}
                    disabled={disabled}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Group>
              </Paper>
            );
          })}
          <Button
            size="xs"
            variant="light"
            leftSection={<IconPlus size={14} />}
            onClick={() => set({ rules: [...value.rules, { left: '', op: 'lte', right: '', message: '' }] })}
            disabled={disabled || value.rules.length >= 30}
            style={{ alignSelf: 'flex-start' }}
          >
            {t('webWork.opsForm.formAi.addRule')}
          </Button>
        </Stack>

        {formId ? (
          <Stack gap={6}>
            <Group gap="xs">
              <Button
                size="xs"
                variant="default"
                loading={checking}
                onClick={async () => {
                  setChecking(true);
                  try {
                    setCheck(await OpsFormsService.getSetupCheck(formId));
                  } finally {
                    setChecking(false);
                  }
                }}
              >
                {t('webWork.opsForm.formAi.check')}
              </Button>
              {check ? <Badge variant="light">{t('webWork.opsForm.formAi.score', { score: check.score })}</Badge> : null}
            </Group>
            {check?.issues.length ? (
              <List size="xs" spacing={2}>
                {check.issues.slice(0, 15).map((i, k) => (
                  <List.Item key={k}>{i.what}</List.Item>
                ))}
              </List>
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Paper>
  );
}
