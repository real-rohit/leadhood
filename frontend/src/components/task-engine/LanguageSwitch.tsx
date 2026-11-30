'use client';

import React from 'react';
import { Select } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { TaskEngineService, type TaskEngineLanguage } from '@/services/task-engine.service';
import { TE_LANGUAGES, TE_LANGUAGE_QUERY, useTe } from '@/i18n/task-engine';

/**
 * My own app language (screens + WhatsApp). Saved on the server, so it follows
 * me to every device; labels the server writes refresh too. The owner's choice
 * also becomes the org default.
 */
export function LanguageSwitch({ size = 'xs', w = 170 }: { size?: 'xs' | 'sm'; w?: number | string }) {
  const queryClient = useQueryClient();
  const { lang, t } = useTe();
  const change = async (value: string) => {
    try {
      const info = await TaskEngineService.setMyLanguage(value as TaskEngineLanguage);
      queryClient.setQueryData(TE_LANGUAGE_QUERY, info);
      // The owner's choice is the new org default (members' lists, settings screens).
      void queryClient.invalidateQueries({ queryKey: ['organization-settings'] });
      // Server-built labels (late by…, board notes) come back in the new language.
      void queryClient.invalidateQueries({
        predicate: (q) => String(q.queryKey[0] ?? '').startsWith('task-engine'),
      });
    } catch (err: any) {
      notifications.show({ color: 'danger', message: err?.message || t('common.tryAgain') });
    }
  };
  return (
    <Select
      size={size}
      w={w}
      value={lang}
      onChange={(v) => v && void change(v)}
      data={TE_LANGUAGES}
      allowDeselect={false}
      comboboxProps={{ withinPortal: true }}
      aria-label={t('common.language')}
    />
  );
}
