'use client';

import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useT } from '@/i18n/app';
import api from '@/utils/api';
import { EM_KEY, type DraftProblem, type EmSettings } from './types';

/**
 * Sends one patch of the Morning EM setup (only the fields in it change) and tells the user how it
 * went. Resolves to true when it was saved.
 */
export function useSaveEm() {
  const qc = useQueryClient();
  const { t } = useT();

  const send = useCallback(
    async (patch: Record<string, unknown>, quiet = false): Promise<boolean> => {
      try {
        const next = await api.put<EmSettings>('/morning-em/settings', { patch });
        qc.setQueryData<EmSettings>([...EM_KEY, 'settings'], (old) => ({ ...(old ?? {}), ...next }));
        void qc.invalidateQueries({ queryKey: [...EM_KEY, 'sessions'] });
        if (!quiet) notifications.show({ color: 'success', message: t('webMorningEm.saved') });
        return true;
      } catch (e) {
        notifications.show({ color: 'danger', message: e instanceof Error && e.message ? e.message : t('webMorningEm.saveFailed') });
        return false;
      }
    },
    [qc, t],
  );

  const complain = useCallback(
    (problem: Exclude<DraftProblem, null>) =>
      notifications.show({
        color: 'danger',
        message: problem === 'hours' ? t('webMorningEm.badHours') : t('webMorningEm.badRows'),
      }),
    [t],
  );

  return { send, complain };
}
