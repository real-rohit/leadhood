'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Button, Group, Loader, Select, Stack, Text, TextInput } from '@mantine/core';
import { IconAlertTriangle, IconCheck, IconForms, IconSend } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { OpsFormsService } from '@/services/operations.service';
import { OpsDynamicForm } from '@/components/operations/OpsDynamicForm';
import type { AssistantMessage, FormField } from '@/services/assistant.service';
import { AssistantService } from '@/services/assistant.service';
import { celebrate } from './celebrate';
import { tapSound } from './sounds';

/**
 * Cards submitted in this visit (form + the agent's values). Covers the gap
 * until the server's copy of the message carries `submittedId`, e.g. when the
 * thread is re-seeded from a refetch or the card remounts.
 */
const submittedThisVisit = new Map<string, string>();

function cardKey(formId: string, values: Record<string, unknown>): string {
  try {
    return `${formId}:${JSON.stringify(values)}`;
  } catch {
    return formId;
  }
}

/**
 * The agent read a slip / photo and filled a form: the member checks the
 * values (the real form, prefilled), fixes what is missing and submits.
 * After the submit the agent hears form_submitted and carries on.
 */
export function FormReviewCard({
  formId,
  formName,
  fields,
  values: initialValues,
  missing,
  submittedId: serverSubmittedId,
  onMessages,
}: {
  formId: string;
  formName: string;
  fields: FormField[];
  values: Record<string, unknown>;
  missing: string[];
  /** Set by the server once submitted: the card is read-only. */
  submittedId?: string | null;
  onMessages: (messages: AssistantMessage[]) => void;
}) {
  const { t } = useT();
  const [values, setValues] = useState<Record<string, unknown>>(() => ({ ...initialValues }));
  const [submitting, setSubmitting] = useState(false);
  const key = cardKey(formId, initialValues);
  const [localSubmittedId, setLocalSubmittedId] = useState<string | null>(
    () => submittedThisVisit.get(key) ?? null,
  );
  const submittedId = serverSubmittedId || localSubmittedId;

  const { data: form, isLoading, isError } = useQuery({
    queryKey: ['ops-form', formId],
    queryFn: () => OpsFormsService.getForm(formId),
    staleTime: 60_000,
    retry: false,
  });

  const missingLabels = missing.map((key) => fields.find((f) => f.key === key)?.label || key);
  const stillMissing = missing.filter((key) => {
    const v = values[key];
    return v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
  });

  const submit = async () => {
    if (submitting || submittedId || submittedThisVisit.has(key)) return;
    tapSound('commit');
    setSubmitting(true);
    try {
      const saved = await OpsFormsService.submitForm(formId, values);
      const id = saved?.id ?? 'ok';
      submittedThisVisit.set(key, id);
      setLocalSubmittedId(id);
      celebrate({ id: `form:${key}` });
      notifications.show({ color: 'success', message: t('webAgent.form.submitted', { form: formName }) });
      try {
        const res = await AssistantService.event({
          type: 'form_submitted',
          detail: { formId, formName, submissionId: saved?.id ?? null },
        });
        onMessages(res.messages ?? []);
      } catch {
        /* the form is saved; the agent's follow-up is optional */
      }
    } catch (err) {
      notifications.show({
        color: 'danger',
        title: t('webAgent.form.submitFailed'),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="vq-card vq-card--focus">
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap">
          <Group gap={8} wrap="nowrap">
            <IconForms size={18} />
            <Text fw={700} truncate>
              {formName}
            </Text>
          </Group>
          {submittedId ? (
            <Badge color="success" variant="light" leftSection={<IconCheck size={12} />}>
              {t('webAgent.form.submittedBadge')}
            </Badge>
          ) : (
            <Badge color="info" variant="light">
              {t('webAgent.form.checkBadge')}
            </Badge>
          )}
        </Group>

        {!submittedId && stillMissing.length ? (
          <Alert color="warning" variant="light" icon={<IconAlertTriangle size={16} />} p="xs">
            <Text size="sm">
              {t('webAgent.form.missing', {
                fields: missingLabels.filter((_, i) => stillMissing.includes(missing[i])).join(', '),
              })}
            </Text>
          </Alert>
        ) : null}

        {isLoading ? (
          <Group justify="center" py="md">
            <Loader size="sm" />
          </Group>
        ) : form && !isError ? (
          <OpsDynamicForm
            fields={form.fields ?? []}
            values={values}
            onChange={(key, value) => setValues((prev) => ({ ...prev, [key]: value }))}
            disabled={Boolean(submittedId)}
            mediaContextId={formId}
            formId={formId}
            standaloneForm
          />
        ) : (
          // The form could not be loaded: plain inputs for the fields the agent sent.
          <Stack gap="xs">
            {fields.map((f) =>
              f.options?.length ? (
                <Select
                  key={f.key}
                  label={f.label}
                  required={f.required}
                  data={f.options}
                  value={values[f.key] == null ? null : String(values[f.key])}
                  onChange={(v) => setValues((prev) => ({ ...prev, [f.key]: v }))}
                  disabled={Boolean(submittedId)}
                  error={missing.includes(f.key) && stillMissing.includes(f.key) ? ' ' : undefined}
                />
              ) : (
                <TextInput
                  key={f.key}
                  label={f.label}
                  required={f.required}
                  type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                  value={values[f.key] == null ? '' : String(values[f.key])}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setValues((prev) => ({ ...prev, [f.key]: v }));
                  }}
                  disabled={Boolean(submittedId)}
                  error={missing.includes(f.key) && stillMissing.includes(f.key) ? ' ' : undefined}
                />
              ),
            )}
          </Stack>
        )}

        {!submittedId ? (
          <Group justify="flex-end">
            <Button leftSection={<IconSend size={16} />} loading={submitting} onClick={() => void submit()}>
              {t('webAgent.form.submit')}
            </Button>
          </Group>
        ) : null}
      </Stack>
    </div>
  );
}
