'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Stack, Switch, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import { OpsFormsService } from '@/services/operations.service';

/** Settings: operations forms whose updates (with photos) become draft posts (G2.3). */
export function SocialOpsDraftForms({
  selected,
  saving,
  onChange,
}: {
  selected: string[];
  saving: boolean;
  onChange: (ids: string[]) => void;
}) {
  const { t } = useT();
  const { data: forms } = useQuery({
    queryKey: ['ops-forms', 'social-drafts'],
    queryFn: () => OpsFormsService.listForms(),
  });
  const live = (forms ?? []).filter((f) => f.status === 'published' || selected.includes(f.id));

  return (
    <div>
      <Text size="sm" fw={600} mt="lg">
        {t('webMore.social.opsDraftsTitle')}
      </Text>
      <Text size="xs" c="dimmed" mb="xs">
        {t('webMore.social.opsDraftsHelp')}
      </Text>
      {live.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webMore.social.opsDraftsNone')}
        </Text>
      ) : (
        <Stack gap={6}>
          {live.map((form) => (
            <Switch
              key={form.id}
              size="sm"
              label={form.name}
              checked={selected.includes(form.id)}
              disabled={saving}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                onChange(on ? [...selected, form.id] : selected.filter((id) => id !== form.id));
              }}
            />
          ))}
        </Stack>
      )}
    </div>
  );
}
