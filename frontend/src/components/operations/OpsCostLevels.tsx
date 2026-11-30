'use client';

import React, { useMemo, useState } from 'react';
import { Badge, Button, Card, Group, Select, Stack, Text, TextInput } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { OpsFormsService, type OpsForm } from '@/services/operations.service';
import type { OpsFieldDefinition } from '@/components/operations/ops-field-types';
import { useT } from '@/i18n/app';

function leafFields(fields: OpsFieldDefinition[] | undefined, out: { value: string; label: string }[]) {
  for (const field of fields ?? []) {
    if (field.fields?.length) leafFields(field.fields, out);
    if (field.type === 'group') continue;
    out.push({ value: field.key, label: field.label || field.key });
  }
}

/**
 * Cost levels: form questions (block, order, customer…) whose answers tag every stock
 * use, so the Costing tab can show cost at that level. Same name on several forms = one level.
 */
export function OpsCostLevels({ forms }: { forms: OpsForm[] }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [formId, setFormId] = useState<string | null>(null);
  const [fieldKey, setFieldKey] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);

  const keys = useQuery({ queryKey: ['ops-cost-keys'], queryFn: () => OpsFormsService.listCostKeys() });
  const suggestions = useQuery({
    queryKey: ['ops-cost-key-suggestions'],
    queryFn: () => OpsFormsService.costKeySuggestions(),
  });
  const fieldOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    leafFields(forms.find((f) => f.id === formId)?.fields, out);
    return out;
  }, [forms, formId]);
  const labels = [...new Set((keys.data ?? []).map((k) => k.label))];

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['ops-cost-keys'] });
    queryClient.invalidateQueries({ queryKey: ['ops-cost-key-suggestions'] });
    queryClient.invalidateQueries({ queryKey: ['ops-cost-report'] });
  };

  const add = async (body: { formId: string; fieldKey: string; label: string }) => {
    setBusy(true);
    try {
      const res = await OpsFormsService.addCostKey(body);
      notifications.show({ color: 'success', message: t('webWork.opsUi.stLevelSaved', { n: res.rebuilt }) });
      setFieldKey(null);
      setLabel('');
      refresh();
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card withBorder p="sm">
      <Text fw={600}>{t('webWork.opsUi.stLevelsTitle')}</Text>
      <Text size="xs" c="dimmed" mb="sm">
        {t('webWork.opsUi.stLevelsHint')}
      </Text>
      <Stack gap="xs">
        {(keys.data ?? []).map((k) => (
          <Group key={k.id} justify="space-between" wrap="nowrap">
            <Text size="sm">
              <Badge variant="light" mr={6}>
                {k.label}
              </Badge>
              {k.formName} · {k.fieldKey}
            </Text>
            <Button
              size="xs"
              color="danger"
              variant="subtle"
              onClick={async () => {
                try {
                  await OpsFormsService.removeCostKey(k.id);
                  refresh();
                } catch (err) {
                  notifications.show({ color: 'danger', message: (err as Error).message });
                }
              }}
            >
              {t('app.remove')}
            </Button>
          </Group>
        ))}

        {(suggestions.data ?? []).length > 0 && (
          <div>
            <Text size="xs" c="dimmed" mb={4}>
              {t('webWork.opsUi.stLevelSuggest')}
            </Text>
            <Group gap={6}>
              {suggestions.data!.map((s) => (
                <Button
                  key={`${s.formId}:${s.fieldKey}`}
                  size="xs"
                  variant="light"
                  disabled={busy}
                  onClick={() => {
                    setFormId(s.formId);
                    setFieldKey(s.fieldKey);
                    setLabel(s.label);
                  }}
                >
                  {s.formName} · {s.fieldLabel}
                </Button>
              ))}
            </Group>
          </div>
        )}

        <Group align="flex-end" wrap="wrap">
          <Select
            label={t('webWork.forms.colForm')}
            data={forms.map((f) => ({ value: f.id, label: f.name }))}
            value={formId}
            onChange={(v) => {
              setFormId(v);
              setFieldKey(null);
            }}
            searchable
            w={220}
          />
          <Select
            label={t('webWork.opsUi.stQuestion')}
            data={fieldOptions}
            value={fieldKey}
            onChange={(v) => {
              setFieldKey(v);
              if (!label) setLabel(fieldOptions.find((o) => o.value === v)?.label.slice(0, 60) ?? '');
            }}
            searchable
            w={220}
          />
          <TextInput
            label={t('webWork.opsUi.stLevelName')}
            placeholder={labels[0] ?? 'Block'}
            value={label}
            onChange={(e) => setLabel(e.currentTarget.value)}
            w={180}
          />
          <Button
            loading={busy}
            disabled={!formId || !fieldKey || !label.trim()}
            onClick={() => add({ formId: formId!, fieldKey: fieldKey!, label: label.trim() })}
          >
            {t('app.add')}
          </Button>
        </Group>
        {labels.length > 0 && (
          <Text size="xs" c="dimmed">
            {t('webWork.opsUi.stLevelSameName')}
          </Text>
        )}
      </Stack>
    </Card>
  );
}
