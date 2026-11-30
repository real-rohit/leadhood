'use client';

import { useEffect, useState } from 'react';
import { Loader, Modal, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { api } from '@/utils/api';
import { useT } from '@/i18n/app';
import { LanguageSwitch } from '@/components/task-engine/LanguageSwitch';
import { useAuthStore } from '@/store/auth.store';
import { setDesktopModeEnabled, useDesktopModeEnabled } from '@/components/desktop/desktopStore';
import { DesktopLookPrefs } from '@/components/desktop/DesktopLookPrefs';
import { SetPasswordSection } from './SetPasswordSection';

type Me = { callSyncEnabled?: boolean; canToggleCallSync?: boolean; passwordSet?: boolean };

/** The signed-in user's own preferences (shared with the mobile app). */
export function MyPreferencesModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [saving, setSaving] = useState(false);
  const { t } = useT();
  const userId = useAuthStore((st) => st.userProfile?.id);
  const desktopMode = useDesktopModeEnabled();

  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    api
      .get<Me>('/auth/me')
      .then((res) => {
        if (!cancelled) setMe(res);
      })
      .catch(() => {
        if (!cancelled) setMe({});
      });
    return () => {
      cancelled = true;
    };
  }, [opened]);

  const save = async (value: boolean) => {
    setSaving(true);
    const previous = me;
    setMe((m) => ({ ...(m || {}), callSyncEnabled: value }));
    try {
      await api.patch('/auth/me', { callSyncEnabled: value });
    } catch (err: any) {
      setMe(previous);
      notifications.show({
        title: t('app.notSaved'),
        message: err?.response?.data?.message || t('app.tryAgain'),
        color: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('webSettings.prefs.title')} centered>
      {me === null ? (
        <Loader size="sm" />
      ) : (
        <Stack gap="md">
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('app.language')}
            </Text>
            <LanguageSwitch size="sm" />
            <Text size="xs" c="dimmed">
              {t('webSettings.prefs.languageHelp')}
            </Text>
          </Stack>
          <Switch
            checked={me.callSyncEnabled === true}
            disabled={saving || !me.canToggleCallSync}
            onChange={(e) => void save(e.currentTarget.checked)}
            label={t('webSettings.prefs.callSync')}
            description={t('webSettings.prefs.callSyncHelp')}
          />
          <Switch
            checked={desktopMode}
            disabled={!userId}
            onChange={(e) => userId && setDesktopModeEnabled(userId, e.currentTarget.checked)}
            label={t('webDesktop.prefs.switch')}
            description={t('webDesktop.prefs.help')}
            data-testid="desktop-mode-switch"
          />
          {desktopMode ? <DesktopLookPrefs /> : null}
          {me.passwordSet === false ? (
            <SetPasswordSection onSaved={() => setMe((m) => ({ ...(m || {}), passwordSet: true }))} />
          ) : null}
          <Text size="xs" c="dimmed">
            {t('webSettings.prefs.savedNote')}
          </Text>
        </Stack>
      )}
    </Modal>
  );
}
