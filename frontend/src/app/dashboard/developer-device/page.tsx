'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Center, Group, Loader, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconFingerprint, IconShieldCheck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { devDeviceService } from '@/services/dev-access.service';
import { answerPasskey, passkeyCancelled } from '@/utils/passkey';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fmt = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Developer setup approval: `scripts/dev/dev-setup.sh` prints a code and this link. The developer
 * checks the code and approves with a passkey (a password session alone is not enough).
 */
function DeviceApproval() {
  const { t } = useT();
  const params = useSearchParams();
  const [typed, setTyped] = useState(params.get('code') ?? '');
  const [code, setCode] = useState(params.get('code') ?? '');
  const [result, setResult] = useState<'approved' | 'denied' | null>(null);

  const info = useQuery({
    queryKey: ['dev-device', code],
    queryFn: () => devDeviceService.describe(code),
    enabled: !!code,
    retry: false,
  });

  const approve = useMutation({
    mutationFn: async () => {
      const opts = await devDeviceService.options(code);
      const response = await answerPasskey(opts);
      return devDeviceService.approve(code, opts.challengeId, response);
    },
    onSuccess: () => setResult('approved'),
  });
  const deny = useMutation({ mutationFn: () => devDeviceService.deny(code), onSuccess: () => setResult('denied') });

  const d = info.data;
  return (
    <Center py="xl">
      <Card withBorder maw={560} w="100%" padding="lg">
        <Stack>
          <Group gap="xs">
            <IconShieldCheck size={24} />
            <Title order={3}>{t('webDevAccess.device.title')}</Title>
          </Group>
          <Text size="sm" c="dimmed">{t('webDevAccess.device.subtitle')}</Text>
          <Group align="flex-end">
            <TextInput
              style={{ flex: 1 }}
              label={t('webDevAccess.device.codeLabel')}
              placeholder="ABCD-EFGH"
              value={typed}
              onChange={(e) => setTyped(e.currentTarget.value.toUpperCase())}
              styles={{ input: { fontFamily: 'monospace', letterSpacing: 2 } }}
            />
            <Button variant="default" disabled={!typed.trim()} onClick={() => { setResult(null); setCode(typed.trim()); }}>
              {t('webDevAccess.device.check')}
            </Button>
          </Group>

          {result === 'approved' ? <Alert color="success">{t('webDevAccess.device.approved')}</Alert> : null}
          {result === 'denied' ? <Alert color="caution">{t('webDevAccess.device.denied')}</Alert> : null}
          {info.isLoading ? <Loader size="sm" /> : null}
          {info.error ? <Alert color="danger">{errMsg(info.error)}</Alert> : null}

          {d && !result ? (
            <Stack gap="sm">
              <Text size="xl" fw={700} ff="monospace" ta="center">{d.userCode}</Text>
              <Text size="sm">
                {t('webDevAccess.device.computer')}: <b>{[d.clientInfo.user, d.clientInfo.hostname].filter(Boolean).join('@') || '—'}</b>
                {d.clientInfo.os ? ` · ${d.clientInfo.os}` : ''}
              </Text>
              <Text size="xs" c="dimmed">{t('webDevAccess.device.requested', { date: fmt(d.createdAt) })}</Text>
              {d.status === 'expired' ? (
                <Alert color="caution">{t('webDevAccess.device.status.expired')}</Alert>
              ) : d.status !== 'pending' ? (
                <Alert color="caution">{t('webDevAccess.device.status.done')}</Alert>
              ) : !d.isDeveloper ? (
                <Alert color="danger">{t('webDevAccess.device.notDeveloper')}</Alert>
              ) : !d.hasPasskey ? (
                <Alert color="caution">
                  <Stack gap="xs">
                    <Text size="sm">{t('webDevAccess.device.needPasskey')}</Text>
                    <Button component={Link} href="/dashboard/settings/passkeys" size="xs" w="fit-content" leftSection={<IconFingerprint size={16} />}>
                      {t('webDevAccess.device.addPasskey')}
                    </Button>
                  </Stack>
                </Alert>
              ) : (
                <>
                  <Alert color="caution">{t('webDevAccess.device.warning')}</Alert>
                  {approve.error ? (
                    <Alert color={passkeyCancelled(approve.error) ? 'gray' : 'danger'}>
                      {passkeyCancelled(approve.error) ? t('webDevAccess.passkeys.cancelled') : errMsg(approve.error)}
                    </Alert>
                  ) : null}
                  <Group justify="space-between">
                    <Button variant="subtle" color="danger" loading={deny.isPending} onClick={() => deny.mutate()}>
                      {t('webDevAccess.device.deny')}
                    </Button>
                    <Button leftSection={<IconFingerprint size={18} />} loading={approve.isPending} onClick={() => approve.mutate()}>
                      {t('webDevAccess.device.approve')}
                    </Button>
                  </Group>
                </>
              )}
            </Stack>
          ) : null}
        </Stack>
      </Card>
    </Center>
  );
}

export default function DeveloperDevicePage() {
  return (
    <Suspense fallback={<Loader size="sm" />}>
      <DeviceApproval />
    </Suspense>
  );
}
