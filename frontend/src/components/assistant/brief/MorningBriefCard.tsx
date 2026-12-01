'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { Alert, Badge, Box, Button, Chip, Group, SegmentedControl, Skeleton, Stack, Switch, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCopy, IconEye, IconPlus, IconRestore } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useT, type AppKey } from '@/i18n/app';
import {
  AssistantService,
  ASSISTANT_KEYS,
  BRIEF_DAYS,
  BRIEF_LENGTHS,
  BRIEF_MAX_CUSTOM,
  type BriefCustomSection,
  type BriefDay,
  type BriefLength,
  type BriefSetup,
  type BriefView,
} from '@/services/assistant.service';
import { BriefCopyModal } from './BriefCopyModal';
import { BriefCustomSectionModal } from './BriefCustomSectionModal';
import { BriefPreviewModal } from './BriefPreviewModal';
import { BriefSectionList } from './BriefSectionList';
import { setupToPatch, withCustomSection, withoutCustomSection } from './briefDraft';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Team → member → AI Agent → Morning Brief: the member's own brief setup. Sections (drag or
 * arrows to reorder, a switch each), the owner's own sections, ready time, days, length, a pinned
 * note, Preview (built now, nothing saved or sent) and Copy to other members / a template.
 * Saves on its own (PATCH /assistant/brief/:userId), not with the form around it.
 */
export function MorningBriefCard({
  memberUserId,
  disabled,
  onSaved,
}: {
  memberUserId: string;
  /** The AI Agent is off for this member, or the viewer may not edit the app setup. */
  disabled?: boolean;
  /** The stored setup after a save (null = removed), so the form around the card keeps it. */
  onSaved?: (raw: Record<string, unknown> | null) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const key = ASSISTANT_KEYS.brief(memberUserId);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: key, queryFn: () => AssistantService.getBrief(memberUserId) });
  const [draft, setDraft] = useState<BriefSetup | null>(null);
  // A fresh load (or a save) is the new starting point of the editor.
  useEffect(() => {
    if (data) setDraft(data.brief);
  }, [data]);
  const [editing, setEditing] = useState<BriefCustomSection | 'new' | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [copying, setCopying] = useState(false);

  const dirty = useMemo(() => !!data && !!draft && JSON.stringify(setupToPatch(draft)) !== JSON.stringify(setupToPatch(data.brief)), [data, draft]);
  const done = (view: BriefView, message: string) => {
    queryClient.setQueryData(key, view);
    onSaved?.(view.raw ?? null);
    notifications.show({ message, color: 'success' });
  };
  const fail = (err: unknown) => notifications.show({ title: t('app.notSaved'), message: errText(err), color: 'danger' });
  const save = useMutation({
    mutationFn: () => AssistantService.updateBrief(memberUserId, setupToPatch(draft as BriefSetup)),
    onSuccess: (view) => done(view, t('webBrief.saved')),
    onError: fail,
  });
  const reset = useMutation({
    mutationFn: () => AssistantService.updateBrief(memberUserId, { reset: true }),
    onSuccess: (view) => done(view, t('webBrief.resetDone')),
    onError: fail,
  });

  if (isLoading) return <Skeleton h={160} radius="md" />;
  if (error || !data || !draft) {
    return (
      <Alert variant="light" color="danger" title={t('webBrief.loadFailed')}>
        <Button size="compact-xs" variant="light" onClick={() => void refetch()}>
          {t('webBrief.retry')}
        </Button>
      </Alert>
    );
  }

  const readOnly = disabled || data.access !== 'full';
  const set = (change: Partial<BriefSetup>) => setDraft((d) => (d ? { ...d, ...change } : d));
  const busy = save.isPending || reset.isPending;
  const director = data.role === 'owner' || data.role === 'admin';

  return (
    <Box>
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
        <Box style={{ flex: '1 1 260px', minWidth: 0 }}>
          <Group gap="xs">
            <Text size="sm" fw={600}>
              {t('webBrief.title')}
            </Text>
            <Badge size="xs" variant="light" color={data.saved ? undefined : 'neutral'}>
              {data.saved ? t('webBrief.badge.custom') : t('webBrief.badge.default')}
            </Badge>
            {dirty ? (
              <Badge size="xs" variant="light" color="warning">
                {t('webBrief.badge.unsaved')}
              </Badge>
            ) : null}
          </Group>
          <Text size="xs" c="dimmed">
            {data.access === 'full' ? t('webBrief.help') : t('webBrief.readOnly')}
          </Text>
        </Box>
        <Group gap="xs" wrap="wrap">
          <Button size="xs" variant="light" leftSection={<IconEye size={14} />} onClick={() => setPreviewing(true)}>
            {t('webBrief.preview')}
          </Button>
          {data.access === 'full' ? (
            <Button
              size="xs"
              variant="default"
              leftSection={<IconCopy size={14} />}
              disabled={!data.saved || dirty}
              title={!data.saved || dirty ? t('webBrief.copy.needSaved') : undefined}
              onClick={() => setCopying(true)}
            >
              {t('webBrief.copy')}
            </Button>
          ) : null}
        </Group>
      </Group>

      <Stack gap="sm" mt="sm">
        <Textarea
          label={t('webBrief.note.label')}
          description={t('webBrief.note.help')}
          placeholder={t('webBrief.note.placeholder')}
          autosize
          minRows={1}
          maxLength={280}
          disabled={readOnly}
          value={draft.note}
          onChange={(e) => set({ note: e.currentTarget.value })}
        />

        <Group align="flex-start" gap="md" wrap="wrap">
          <TextInput
            type="time"
            w={140}
            label={t('webBrief.time.label')}
            disabled={readOnly}
            value={draft.time}
            onChange={(e) => set({ time: e.currentTarget.value || data.defaults.time })}
          />
          <Box>
            <Text size="sm" fw={500} mb={4}>
              {t('webBrief.length.label')}
            </Text>
            <SegmentedControl
              size="xs"
              disabled={readOnly}
              value={draft.length}
              onChange={(v) => set({ length: v as BriefLength })}
              data={BRIEF_LENGTHS.map((v) => ({ value: v, label: t(`webBrief.length.${v}` as AppKey) }))}
            />
          </Box>
        </Group>
        <Text size="xs" c="dimmed" mt={-6}>
          {t('webBrief.time.help', { timezone: data.timezone })} {t(`webBrief.length.help.${draft.length}` as AppKey)}
        </Text>

        <Box>
          <Text size="sm" fw={500} mb={4}>
            {t('webBrief.days.label')}
          </Text>
          <Chip.Group multiple value={draft.days} onChange={(v) => set({ days: BRIEF_DAYS.filter((d) => v.includes(d)) as BriefDay[] })}>
            <Group gap={6} wrap="wrap">
              {BRIEF_DAYS.map((d) => (
                <Chip key={d} value={d} size="xs" disabled={readOnly}>
                  {t(`webBrief.day.${d}` as AppKey)}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
          <Text size="xs" c="dimmed" mt={4}>
            {t('webBrief.days.help')}
          </Text>
        </Box>

        <Box>
          <Text size="sm" fw={500}>
            {t('webBrief.sections.label')}
          </Text>
          <Text size="xs" c="dimmed" mb={6}>
            {t('webBrief.sections.help')}
          </Text>
          <BriefSectionList
            sections={draft.sections}
            disabled={readOnly}
            sizes
            onChange={(sections) => set({ sections })}
            onEditCustom={(id) => setEditing(draft.custom.find((c) => c.id === id) ?? null)}
            onRemoveCustom={(id) => setDraft((d) => (d ? withoutCustomSection(d, id) : d))}
          />
          {!readOnly ? (
            <Group gap="xs" mt="xs">
              <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} disabled={draft.custom.length >= BRIEF_MAX_CUSTOM} onClick={() => setEditing('new')}>
                {t('webBrief.custom.add')}
              </Button>
              <Text size="xs" c="dimmed">
                {t('webBrief.custom.limit', { max: BRIEF_MAX_CUSTOM })}
              </Text>
            </Group>
          ) : null}
        </Box>

        <Switch
          label={t('webBrief.memberCanEdit.label')}
          description={t('webBrief.memberCanEdit.help')}
          disabled={readOnly}
          checked={draft.memberCanEdit}
          onChange={(e) => set({ memberCanEdit: e.currentTarget.checked })}
        />

        {!readOnly ? (
          <Group gap="xs" wrap="wrap">
            <Button size="xs" loading={save.isPending} disabled={!dirty || reset.isPending} onClick={() => save.mutate()}>
              {t('webBrief.save')}
            </Button>
            {dirty ? (
              <Button size="xs" variant="default" disabled={busy} onClick={() => setDraft(data.brief)}>
                {t('webBrief.discard')}
              </Button>
            ) : null}
            {data.saved ? (
              <Button
                size="xs"
                variant="subtle"
                color="danger"
                leftSection={<IconRestore size={14} />}
                loading={reset.isPending}
                disabled={save.isPending}
                onClick={async () => {
                  if (await askConfirm(t('webBrief.resetConfirm', { name: data.name }), { danger: true })) reset.mutate();
                }}
              >
                {t('webBrief.reset')}
              </Button>
            ) : null}
          </Group>
        ) : null}
      </Stack>

      {editing ? (
        <BriefCustomSectionModal
          initial={editing === 'new' ? null : editing}
          takenIds={draft.custom.map((c) => c.id)}
          presets={data.presets ?? []}
          allowEveryone={director}
          onClose={() => setEditing(null)}
          onSubmit={(section) => {
            setDraft((d) => (d ? withCustomSection(d, section) : d));
            setEditing(null);
          }}
        />
      ) : null}
      {previewing ? (
        <BriefPreviewModal
          userId={memberUserId}
          name={data.name}
          // Unsaved changes are previewed as they are on screen (full access only).
          draft={dirty && data.access === 'full' ? setupToPatch(draft) : undefined}
          onClose={() => setPreviewing(false)}
        />
      ) : null}
      {copying && data.raw ? <BriefCopyModal fromUserId={memberUserId} raw={data.raw} onClose={() => setCopying(false)} /> : null}
    </Box>
  );
}
