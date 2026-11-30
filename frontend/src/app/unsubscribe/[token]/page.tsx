'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Alert, Button, Container, Loader, Paper, Stack, Text, Textarea, Title } from '@mantine/core';
import { IconCircleCheck, IconMailOff } from '@tabler/icons-react';
import { resolveBaseUrl } from '@/utils/api';
import { useT } from '@/i18n/app';

type Info = { valid: false } | { valid: true; businessName: string; email: string; unsubscribed: boolean };

/** Public page the unsubscribe link in every campaign mail opens. No login. */
export default function UnsubscribePage() {
  const { t } = useT();
  const { token } = useParams<{ token: string }>();
  const preview = token === 'preview';
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const base = resolveBaseUrl();

  useEffect(() => {
    if (preview) return;
    fetch(`${base}/public/email/unsubscribe/${encodeURIComponent(token)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Info) => {
        setInfo(d);
        if (d.valid && d.unsubscribed) setDone(true);
      })
      .catch(() => setError(true));
  }, [base, token, preview]);

  const confirm = async () => {
    setBusy(true);
    try {
      const r = await fetch(`${base}/public/email/unsubscribe/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() || undefined }),
      });
      if (!r.ok) throw new Error(String(r.status));
      setDone(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--color-bg-page)', display: 'flex', alignItems: 'center' }}>
      <Container size={460} w="100%" px="md">
        <Paper withBorder radius="lg" p="xl">
          {preview ? (
            <Alert color="info">{t('webEmailMarketing.unsub.preview')}</Alert>
          ) : error ? (
            <Alert color="danger">{t('webEmailMarketing.unsub.error')}</Alert>
          ) : !info ? (
            <Loader />
          ) : !info.valid ? (
            <Alert color="warning">{t('webEmailMarketing.unsub.invalid')}</Alert>
          ) : done ? (
            <Stack align="center" gap="sm" ta="center">
              <IconCircleCheck size={44} color="var(--mantine-color-success-6)" />
              <Title order={3}>{t('webEmailMarketing.unsub.doneTitle')}</Title>
              <Text c="dimmed">{t('webEmailMarketing.unsub.doneText', { business: info.businessName, email: info.email })}</Text>
            </Stack>
          ) : (
            <Stack gap="md">
              <Stack align="center" gap="xs" ta="center">
                <IconMailOff size={40} />
                <Title order={3}>{t('webEmailMarketing.unsub.title')}</Title>
                <Text c="dimmed">{t('webEmailMarketing.unsub.text', { business: info.businessName, email: info.email })}</Text>
              </Stack>
              <Textarea label={t('webEmailMarketing.unsub.reason')} autosize minRows={2} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
              <Button fullWidth color="danger" loading={busy} onClick={confirm}>{t('webEmailMarketing.unsub.confirm')}</Button>
            </Stack>
          )}
        </Paper>
      </Container>
    </div>
  );
}
