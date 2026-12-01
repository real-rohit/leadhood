'use client';

import React, { useEffect, useState } from 'react';
import { Button, Drawer, Group, Loader, MultiSelect, NumberInput, Select, Stack, Switch, Text } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import api, { readableApiErrorMessage } from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { AiTuneupService, type AiTuneupSettings } from '@/services/ai-tuneup.service';
import { TeamService } from '@/services/team.service';

const SETTINGS_KEY = ['aiTuneupSettings'] as const;

type WhatsAppInstance = { id: string; name?: string | null; phoneNumber?: string | null; provider?: string | null };

/** Monday of the ISO week that holds `date`, as YYYY-MM-DD (local calendar). */
function mondayKey(date: Date): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const shift = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - shift);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/**
 * Schedule & alerts for the weekly Tune-up (`GET/PUT /ai/tuneup/settings`). Owner/admin only; the
 * page opens it only when `canAct` is true. Saves a partial patch with every setting the backend
 * knows (enabled, weekday, hour, recipients, whatsapp, notifierInstanceId, reminder,
 * anchorWeekStart); `recipients` is replaced, never merged.
 */
export function TuneupSettingsDrawer({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const orgId = useAuthStore((st) => st.userProfile?.organizationId);
  const settings = useQuery({ queryKey: SETTINGS_KEY, queryFn: AiTuneupService.settings, enabled: opened });
  const team = useQuery({ queryKey: ['team', 'users'], queryFn: TeamService.listUsers, enabled: opened, staleTime: 5 * 60_000 });
  const instances = useQuery({
    queryKey: ['aiTuneupNotifierInstances', orgId],
    queryFn: async () => (await api.get<WhatsAppInstance[]>(`/organizations/${orgId}/whatsapp-instances`)) || [],
    enabled: opened && !!orgId,
    staleTime: 5 * 60_000,
  });

  const [draft, setDraft] = useState<AiTuneupSettings | null>(null);
  useEffect(() => {
    if (settings.data) setDraft(settings.data);
  }, [settings.data]);

  const save = useMutation({
    mutationFn: (patch: Partial<AiTuneupSettings>) => AiTuneupService.updateSettings(patch),
    onSuccess: (saved) => {
      queryClient.setQueryData(SETTINGS_KEY, saved);
      notifications.show({ message: t('webTuneup.settings.saved'), color: 'success' });
      onClose();
    },
    onError: (err) =>
      notifications.show({ title: t('webTuneup.settings.saveFailed'), message: readableApiErrorMessage(err), color: 'danger' }),
  });

  const customRecipients = Array.isArray(draft?.recipients);
  const people = (team.data ?? []).map((u) => ({ value: u.id, label: u.name || u.email || u.id }));
  const instanceOptions = [
    { value: '', label: t('webTuneup.settings.notifierDefault') },
    ...(instances.data ?? []).map((i) => ({ value: i.id, label: [i.name, i.phoneNumber].filter(Boolean).join(' · ') || i.id })),
  ];
  const anchorDate = draft?.anchorWeekStart ? new Date(`${draft.anchorWeekStart}T00:00:00`) : null;

  return (
    <Drawer opened={opened} onClose={onClose} position="right" size="md" title={t('webTuneup.settings.title')}>
      {settings.isLoading || !draft ? (
        settings.isError ? (
          <Text c="danger" size="sm">
            {t('webTuneup.settings.loadFailed')}
          </Text>
        ) : (
          <Group justify="center" py="xl">
            <Loader size="sm" />
          </Group>
        )
      ) : (
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webTuneup.settings.intro')}
          </Text>
          <Switch
            label={t('webTuneup.settings.enabled')}
            description={t('webTuneup.settings.enabledHelp')}
            checked={draft.enabled}
            onChange={(e) => setDraft({ ...draft, enabled: e.currentTarget.checked })}
          />
          <Group grow>
            <Select
              label={t('webTuneup.settings.weekday')}
              value={String(draft.weekday)}
              onChange={(v) => v && setDraft({ ...draft, weekday: Number(v) as AiTuneupSettings['weekday'] })}
              data={[1, 2, 3, 4, 5, 6, 7].map((d) => ({
                value: String(d),
                label: t(`webTuneup.settings.weekday.${d}` as 'webTuneup.settings.weekday.1'),
              }))}
              allowDeselect={false}
            />
            <NumberInput
              label={t('webTuneup.settings.hour')}
              value={draft.hour}
              onChange={(v) => setDraft({ ...draft, hour: typeof v === 'number' ? Math.min(23, Math.max(0, v)) : 9 })}
              min={0}
              max={23}
            />
          </Group>
          <Select
            label={t('webTuneup.settings.recipients')}
            value={customRecipients ? 'custom' : 'owners_admins'}
            onChange={(v) =>
              setDraft({ ...draft, recipients: v === 'custom' ? (customRecipients ? draft.recipients : []) : 'owners_admins' })
            }
            data={[
              { value: 'owners_admins', label: t('webTuneup.settings.recipientsOwnersAdmins') },
              { value: 'custom', label: t('webTuneup.settings.recipientsCustom') },
            ]}
            allowDeselect={false}
          />
          {customRecipients && (
            <MultiSelect
              label={t('webTuneup.settings.recipientsPick')}
              data={people}
              value={draft.recipients as string[]}
              onChange={(ids) => setDraft({ ...draft, recipients: ids })}
              searchable
              nothingFoundMessage={team.isLoading ? undefined : '–'}
            />
          )}
          <Switch
            label={t('webTuneup.settings.whatsapp')}
            description={t('webTuneup.settings.whatsappHelp')}
            checked={draft.whatsapp}
            onChange={(e) => setDraft({ ...draft, whatsapp: e.currentTarget.checked })}
          />
          {draft.whatsapp && (
            <Select
              label={t('webTuneup.settings.notifierInstance')}
              description={t('webTuneup.settings.notifierInstanceHelp')}
              value={draft.notifierInstanceId ?? ''}
              onChange={(v) => setDraft({ ...draft, notifierInstanceId: v || null })}
              data={instanceOptions}
              allowDeselect={false}
              searchable
            />
          )}
          <Switch
            label={t('webTuneup.settings.reminder')}
            description={t('webTuneup.settings.reminderHelp')}
            checked={draft.reminder}
            onChange={(e) => setDraft({ ...draft, reminder: e.currentTarget.checked })}
          />
          <DateInput
            label={t('webTuneup.settings.anchorWeekStart')}
            description={t('webTuneup.settings.anchorWeekStartHelp')}
            value={anchorDate}
            onChange={(v) => setDraft({ ...draft, anchorWeekStart: v ? mondayKey(new Date(v)) : null })}
            valueFormat="YYYY-MM-DD"
            clearable
          />
          <Group justify="flex-end">
            <Button
              onClick={() =>
                save.mutate({
                  enabled: draft.enabled,
                  weekday: draft.weekday,
                  hour: draft.hour,
                  recipients: draft.recipients,
                  whatsapp: draft.whatsapp,
                  notifierInstanceId: draft.notifierInstanceId ?? null,
                  reminder: draft.reminder,
                  anchorWeekStart: draft.anchorWeekStart ?? null,
                })
              }
              loading={save.isPending}
            >
              {t('webTuneup.settings.save')}
            </Button>
          </Group>
        </Stack>
      )}
    </Drawer>
  );
}
