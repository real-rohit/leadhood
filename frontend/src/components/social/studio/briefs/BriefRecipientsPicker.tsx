'use client';

import { MultiSelect, SimpleGrid, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import type { StudioBriefPlanRecipients } from '@/services/video-studio-briefs.service';
import type { BriefRefs } from './useBriefRefs';

/**
 * Who gets a morning brief plan. Owner / admin pick any members, teams and work groups; a member's
 * own plan always has only themself (shown as text, not a picker).
 */
export function BriefRecipientsPicker({
  value,
  onChange,
  refs,
  isAdmin,
  disabled,
  error,
}: {
  value: StudioBriefPlanRecipients;
  onChange: (next: StudioBriefPlanRecipients) => void;
  refs: BriefRefs;
  isAdmin: boolean;
  disabled?: boolean;
  error?: string | null;
}) {
  const { t } = useT();

  if (!isAdmin) {
    return (
      <Stack gap={2}>
        <Text size="sm" fw={500}>{t('webStudioBriefs.field.recipients')}</Text>
        <Text size="sm" c="dimmed">{t('webStudioBriefs.field.recipientsMine')}</Text>
      </Stack>
    );
  }

  // Keep picked ids visible even when their name list has not loaded (or they left the org).
  const withPicked = (options: { value: string; label: string }[], ids: string[], fallback: string) => [
    ...options,
    ...ids.filter((id) => !options.some((o) => o.value === id)).map((id) => ({ value: id, label: fallback })),
  ];

  return (
    <Stack gap={6}>
      <Stack gap={0}>
        <Text size="sm" fw={500}>{t('webStudioBriefs.field.recipients')}</Text>
        <Text size="xs" c="dimmed">{t('webStudioBriefs.field.recipientsHelp')}</Text>
      </Stack>
      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
        <MultiSelect
          label={t('webStudioBriefs.field.members')}
          placeholder={t('webStudioBriefs.field.pickPh')}
          data={withPicked(refs.members, value.userIds, t('webStudioBriefs.preview.member'))}
          value={value.userIds}
          onChange={(userIds) => onChange({ ...value, userIds })}
          searchable
          clearable
          disabled={disabled}
        />
        <MultiSelect
          label={t('webStudioBriefs.field.teams')}
          placeholder={t('webStudioBriefs.field.pickPh')}
          data={withPicked(refs.teamOptions, value.teamIds, t('webStudioBriefs.preview.team'))}
          value={value.teamIds}
          onChange={(teamIds) => onChange({ ...value, teamIds })}
          searchable
          clearable
          disabled={disabled}
        />
        <MultiSelect
          label={t('webStudioBriefs.field.workGroups')}
          placeholder={t('webStudioBriefs.field.pickPh')}
          data={withPicked(refs.groupOptions, value.workGroupIds, t('webStudioBriefs.preview.workGroup'))}
          value={value.workGroupIds}
          onChange={(workGroupIds) => onChange({ ...value, workGroupIds })}
          searchable
          clearable
          disabled={disabled}
        />
      </SimpleGrid>
      {error && <Text size="xs" c="danger">{error}</Text>}
    </Stack>
  );
}
