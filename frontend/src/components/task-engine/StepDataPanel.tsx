'use client';

import React from 'react';
import { Badge, Button, Card, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconEdit, IconHistory, IconPlus } from '@tabler/icons-react';
import { OpsDynamicForm } from '@/components/operations/OpsDynamicForm';
import { TaskEngineService, type StepFillView } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';

type Editing =
  | { mode: 'fill'; stepKey: string; formId: string }
  | { mode: 'edit'; stepKey: string; submissionId: string };

/**
 * A step's data from the item's journey: every step with a form, its slips, "Fill info"
 * only where the step has no slip yet (a filled step is changed with "Edit", never with a
 * second blank form), where the form was never filled (skipped, moved past), "Edit" on a filled slip and
 * its change history (who · old → new). Who may is the chain's setting.
 */
export function StepDataPanel({ instanceId }: { instanceId: string }) {
  const { t, locale } = useTe();
  const queryClient = useQueryClient();
  const key = ['task-engine-step-forms', instanceId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => TaskEngineService.stepForms(instanceId),
    retry: false,
  });
  const [editing, setEditing] = React.useState<Editing | null>(null);
  const [historyOf, setHistoryOf] = React.useState<string | null>(null);
  const steps = (data?.steps ?? []).filter((s) => s.slips.length || s.missing || s.canFill);
  if (!steps.length) return null;
  const day = (iso: string) =>
    new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="sm">
        <Text fw={800}>{t('stepData.title')}</Text>
        {steps.map((s) => (
          <Stack key={s.stepKey} gap={4}>
            <Group justify="space-between" wrap="nowrap">
              <Group gap={6}>
                <Text fw={700}>{s.stepName}</Text>
                {s.missing && (
                  <Badge color="warning" variant="light">
                    {t('stepData.missing')}
                  </Badge>
                )}
                {s.isCurrent && (
                  <Badge color="info" variant="light">
                    {t('journey.hereNow')}
                  </Badge>
                )}
              </Group>
              {s.canFill &&
                !s.slips.length &&
                s.forms.map((f) => (
                  <Button
                    key={f.id}
                    size="xs"
                    variant={s.missing ? 'filled' : 'light'}
                    leftSection={<IconPlus size={14} />}
                    onClick={() => setEditing({ mode: 'fill', stepKey: s.stepKey, formId: f.id })}
                  >
                    {s.forms.length > 1 ? `${t('stepData.fill')} · ${f.name}` : t('stepData.fill')}
                  </Button>
                ))}
            </Group>
            {s.slips.map((slip) => (
              <Group key={slip.submissionId} justify="space-between" wrap="nowrap" pl="sm">
                <Text size="sm" c="dimmed">
                  {[slip.by, day(slip.at), slip.edits ? t('stepData.edited', { n: slip.edits }) : null]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                <Group gap={4}>
                  {slip.edits > 0 && (
                    <Button
                      size="xs"
                      variant="subtle"
                      leftSection={<IconHistory size={14} />}
                      onClick={() => setHistoryOf(slip.submissionId)}
                    >
                      {t('stepData.changes')}
                    </Button>
                  )}
                  {s.canEdit && (
                    <Button
                      size="xs"
                      variant="subtle"
                      leftSection={<IconEdit size={14} />}
                      onClick={() =>
                        setEditing({ mode: 'edit', stepKey: s.stepKey, submissionId: slip.submissionId })
                      }
                    >
                      {t('stepData.edit')}
                    </Button>
                  )}
                </Group>
              </Group>
            ))}
          </Stack>
        ))}
      </Stack>
      {editing && (
        <StepFormModal
          instanceId={instanceId}
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void queryClient.invalidateQueries({ queryKey: key });
            void queryClient.invalidateQueries({ queryKey: ['task-engine-journey', instanceId] });
          }}
        />
      )}
      <ChangesModal instanceId={instanceId} submissionId={historyOf} onClose={() => setHistoryOf(null)} />
    </Card>
  );
}

function StepFormModal({
  instanceId,
  editing,
  onClose,
  onSaved,
}: {
  instanceId: string;
  editing: Editing;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTe();
  const [view, setView] = React.useState<StepFillView | null>(null);
  const [values, setValues] = React.useState<Record<string, unknown>>({});
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    const load =
      editing.mode === 'fill'
        ? TaskEngineService.stepFillForm(instanceId, editing.stepKey, editing.formId)
        : TaskEngineService.slipForEdit(instanceId, editing.stepKey, editing.submissionId);
    load
      .then((v) => {
        if (!live) return;
        setView(v);
        setValues({ ...(v.payload ?? {}), ...v.prefill });
      })
      .catch((err: any) => live && setError(err?.message || t('stepData.loadFailed')));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId, JSON.stringify(editing)]);

  const locked = Object.fromEntries((view?.locked ?? []).map((k) => [k, view?.blockNumber ?? '']));
  const fields = (view?.form.fields ?? []).filter((f) => !(view?.hidden ?? []).includes(f.key));

  const save = async () => {
    if (!view) return;
    setSaving(true);
    try {
      if (editing.mode === 'fill')
        await TaskEngineService.submitStepFill(instanceId, editing.stepKey, editing.formId, values);
      else await TaskEngineService.editSlip(instanceId, editing.stepKey, editing.submissionId, values);
      notifications.show({ color: 'success', message: t('stepData.saved') });
      onSaved();
    } catch (err: any) {
      notifications.show({ color: 'danger', message: err?.message || t('stepData.saveFailed') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      opened
      onClose={onClose}
      size="lg"
      title={view ? `${view.stepName} · ${view.blockNumber}` : t('stepData.title')}
    >
      {error ? (
        <Text c="danger">{error}</Text>
      ) : !view ? (
        <Loader />
      ) : (
        <Stack>
          {editing.mode === 'edit' && (
            <Text size="sm" c="dimmed">
              {t('stepData.editHelp')}
            </Text>
          )}
          <OpsDynamicForm
            fields={fields}
            values={values}
            onChange={(k, v) => setValues((prev) => ({ ...prev, [k]: v }))}
            formId={view.form.id}
            mediaContextId={view.form.id}
            exceptSubmissionId={editing.mode === 'edit' ? editing.submissionId : undefined}
            lockedKeys={locked}
          />
          <Group justify="flex-end">
            <Button variant="subtle" onClick={onClose}>
              {t('stepData.cancel')}
            </Button>
            <Button loading={saving} onClick={() => void save()}>
              {t('stepData.save')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

function ChangesModal({
  instanceId,
  submissionId,
  onClose,
}: {
  instanceId: string;
  submissionId: string | null;
  onClose: () => void;
}) {
  const { t, locale } = useTe();
  const { data, isLoading } = useQuery({
    queryKey: ['task-engine-slip-changes', instanceId, submissionId],
    queryFn: () => TaskEngineService.slipChanges(instanceId, submissionId!),
    enabled: !!submissionId,
    retry: false,
  });
  return (
    <Modal opened={!!submissionId} onClose={onClose} title={t('stepData.changes')} size="md">
      {isLoading ? (
        <Loader />
      ) : !data?.edits.length ? (
        <Text size="sm" c="dimmed">
          {t('stepData.noChanges')}
        </Text>
      ) : (
        <Stack gap="sm">
          {[...data.edits].reverse().map((e) => (
            <Card key={e.at} withBorder radius="md" p="sm">
              <Text size="sm" fw={700}>
                {[e.by ?? '—', new Date(e.at).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })].join(' · ')}
              </Text>
              {e.changes.map((c) => (
                <Text key={c.key} size="sm">
                  {t('stepData.changeLine', { question: c.label, from: c.from || '—', to: c.to || '—' })}
                </Text>
              ))}
            </Card>
          ))}
        </Stack>
      )}
    </Modal>
  );
}
