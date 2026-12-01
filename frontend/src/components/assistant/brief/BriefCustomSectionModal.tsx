'use client';

import { Alert, Button, Group, Modal, NumberInput, Select, Stack, Switch, Text, TextInput, Textarea } from '@mantine/core';
import { useState } from 'react';
import { useT, type AppKey } from '@/i18n/app';
import {
  BRIEF_CUSTOM_KINDS,
  BRIEF_TASK_DUE,
  BRIEF_TASK_KINDS,
  type BriefCustomKind,
  type BriefCustomSection,
} from '@/services/assistant.service';
import { customId, customSectionReady } from './briefDraft';

type Draft = Partial<BriefCustomSection> & { kind: BriefCustomKind };

/** Add or change one owner section: a saved lead filter, a task list, a question the AI answers, or fixed text. */
export function BriefCustomSectionModal({
  initial,
  takenIds,
  presets,
  allowEveryone,
  onClose,
  onSubmit,
}: {
  /** null = a new section. */
  initial: BriefCustomSection | null;
  takenIds: string[];
  presets: Array<{ id: string; name: string }>;
  /** The member is an owner / admin: "everyone's leads" may be picked. */
  allowEveryone: boolean;
  onClose: () => void;
  onSubmit: (section: BriefCustomSection) => void;
}) {
  const { t } = useT();
  const [draft, setDraft] = useState<Draft>(() => initial ?? { kind: 'leads', title: '' });
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const ready = customSectionReady(draft);

  const submit = () => {
    if (!ready) return;
    const title = (draft.title || '').trim();
    const base = { id: initial?.id ?? customId(title, takenIds), title, kind: draft.kind };
    // Only the fields of the chosen kind are kept.
    const section: BriefCustomSection =
      draft.kind === 'leads'
        ? { ...base, presetId: draft.presetId, ...(draft.limit ? { limit: draft.limit } : {}), ...(allowEveryone && draft.assigned === false ? { assigned: false } : {}) }
        : draft.kind === 'tasks'
          ? {
              ...base,
              ...(draft.taskKind ? { taskKind: draft.taskKind } : {}),
              ...(draft.category?.trim() ? { category: draft.category.trim() } : {}),
              ...(draft.due ? { due: draft.due } : {}),
              ...(draft.limit ? { limit: draft.limit } : {}),
            }
          : draft.kind === 'ask'
            ? { ...base, prompt: (draft.prompt || '').trim() }
            : { ...base, text: (draft.text || '').trim() };
    onSubmit(section);
  };

  const limitInput = (
    <NumberInput
      label={t('webBrief.limit')}
      min={1}
      max={30}
      allowDecimal={false}
      placeholder="5"
      value={draft.limit ?? ''}
      onChange={(v) => set({ limit: typeof v === 'number' && Number.isFinite(v) ? v : undefined })}
    />
  );

  return (
    <Modal opened onClose={onClose} title={initial ? t('webBrief.custom.modalEdit') : t('webBrief.custom.modalAdd')} centered>
      <Stack gap="sm">
        <TextInput
          label={t('webBrief.custom.title')}
          placeholder={t('webBrief.custom.titlePlaceholder')}
          maxLength={60}
          value={draft.title ?? ''}
          onChange={(e) => set({ title: e.currentTarget.value })}
          data-autofocus
        />
        <Select
          label={t('webBrief.custom.kind')}
          allowDeselect={false}
          value={draft.kind}
          onChange={(v) => v && set({ kind: v as BriefCustomKind })}
          data={BRIEF_CUSTOM_KINDS.map((k) => ({ value: k, label: t(`webBrief.kind.${k}` as AppKey) }))}
        />

        {draft.kind === 'leads' ? (
          <>
            {presets.length ? (
              <Select
                label={t('webBrief.leads.preset')}
                description={t('webBrief.leads.presetHelp')}
                searchable
                value={draft.presetId ?? null}
                onChange={(v) => set({ presetId: v ?? undefined })}
                data={presets.map((p) => ({ value: p.id, label: p.name }))}
              />
            ) : (
              <Alert variant="light" color="warning">
                {t('webBrief.leads.noPresets')}
              </Alert>
            )}
            {limitInput}
            {allowEveryone ? (
              <Switch
                label={t('webBrief.leads.everyone')}
                description={t('webBrief.leads.everyoneHelp')}
                checked={draft.assigned === false}
                onChange={(e) => set({ assigned: e.currentTarget.checked ? false : undefined })}
              />
            ) : null}
          </>
        ) : null}

        {draft.kind === 'tasks' ? (
          <>
            <Select
              label={t('webBrief.tasks.kind')}
              clearable
              placeholder={t('webBrief.tasks.anyKind')}
              value={draft.taskKind ?? null}
              onChange={(v) => set({ taskKind: (v ?? undefined) as BriefCustomSection['taskKind'] })}
              data={BRIEF_TASK_KINDS.map((k) => ({ value: k, label: t(`webBrief.taskKind.${k}` as AppKey) }))}
            />
            <Select
              label={t('webBrief.tasks.due')}
              allowDeselect={false}
              value={draft.due ?? 'open'}
              onChange={(v) => set({ due: (v ?? 'open') as BriefCustomSection['due'] })}
              data={BRIEF_TASK_DUE.map((k) => ({ value: k, label: t(`webBrief.due.${k}` as AppKey) }))}
            />
            <TextInput label={t('webBrief.tasks.category')} maxLength={80} value={draft.category ?? ''} onChange={(e) => set({ category: e.currentTarget.value })} />
            {limitInput}
          </>
        ) : null}

        {draft.kind === 'ask' ? (
          <>
            <Textarea
              label={t('webBrief.ask.prompt')}
              placeholder={t('webBrief.ask.placeholder')}
              autosize
              minRows={2}
              maxLength={500}
              value={draft.prompt ?? ''}
              onChange={(e) => set({ prompt: e.currentTarget.value })}
            />
            <Text size="xs" c="dimmed">
              {t('webBrief.ask.help')}
            </Text>
          </>
        ) : null}

        {draft.kind === 'text' ? (
          <Textarea
            label={t('webBrief.text.body')}
            placeholder={t('webBrief.text.placeholder')}
            autosize
            minRows={3}
            maxLength={1000}
            value={draft.text ?? ''}
            onChange={(e) => set({ text: e.currentTarget.value })}
          />
        ) : null}

        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            {t('webBrief.cancel')}
          </Button>
          <Button disabled={!ready} onClick={submit}>
            {initial ? t('webBrief.custom.update') : t('webBrief.custom.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
