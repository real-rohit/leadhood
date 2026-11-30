'use client';

import { useState } from 'react';
import { Button, PasswordInput, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { api } from '@/utils/api';
import { useT } from '@/i18n/app';

/**
 * "Set a password later": shown only to a WhatsApp code sign-up that has no password yet
 * (/auth/me passwordSet === false). The first password needs no current one.
 */
export function SetPasswordSection({ onSaved }: { onSaved: () => void }) {
  const { t } = useT();
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (pw.length < 8) return setError(t('webAuthOtp.password.tooShort'));
    if (pw !== again) return setError(t('webAuthOtp.password.mismatch'));
    setError(null);
    setSaving(true);
    try {
      await api.post('/auth/me/password', { newPassword: pw });
      notifications.show({ color: 'success', message: t('webAuthOtp.password.saved') });
      setPw('');
      setAgain('');
      onSaved();
    } catch (err: any) {
      setError(err?.message || t('app.tryAgain'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap={6} data-testid="set-password">
      <Text size="sm" fw={500}>
        {t('webAuthOtp.password.title')}
      </Text>
      <Text size="xs" c="dimmed">
        {t('webAuthOtp.password.notSet')}
      </Text>
      <PasswordInput
        size="sm"
        label={t('webAuthOtp.password.new')}
        autoComplete="new-password"
        value={pw}
        onChange={(e) => setPw(e.currentTarget.value)}
        error={error}
      />
      <PasswordInput
        size="sm"
        label={t('webAuthOtp.password.repeat')}
        autoComplete="new-password"
        value={again}
        onChange={(e) => setAgain(e.currentTarget.value)}
      />
      <Button size="xs" variant="light" loading={saving} onClick={() => void save()} style={{ alignSelf: 'flex-start' }}>
        {t('webAuthOtp.password.save')}
      </Button>
    </Stack>
  );
}
