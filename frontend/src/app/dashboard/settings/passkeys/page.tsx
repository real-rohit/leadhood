'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Group, Loader, Stack, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconFingerprint, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { passkeysService } from '@/services/dev-access.service';
import { addPasskey, passkeyCancelled, passkeysSupported } from '@/utils/passkey';

const KEY = ['passkeys'];
const fmt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Settings → Passkeys: sign in without a password; developers also approve the setup script with one. */
export default function PasskeysPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const list = useQuery({ queryKey: KEY, queryFn: passkeysService.list });
  const add = useMutation({
    mutationFn: () => addPasskey(name.trim() || undefined),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webDevAccess.passkeys.added') });
      setName('');
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) =>
      notifications.show({ color: passkeyCancelled(e) ? 'gray' : 'danger', message: passkeyCancelled(e) ? t('webDevAccess.passkeys.cancelled') : errMsg(e) }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => passkeysService.remove(id),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webDevAccess.passkeys.removed') });
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });
  const supported = passkeysSupported();

  return (
    <Stack maw={720}>
      <div>
        <Title order={3}>{t('webDevAccess.passkeys.title')}</Title>
        <Text c="dimmed" size="sm">{t('webDevAccess.passkeys.subtitle')}</Text>
      </div>
      {!supported ? <Alert color="caution">{t('webDevAccess.passkeys.unsupported')}</Alert> : null}
      <Group align="flex-end">
        <TextInput
          style={{ flex: 1 }}
          placeholder={t('webDevAccess.passkeys.namePlaceholder')}
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <Button leftSection={<IconFingerprint size={18} />} disabled={!supported} loading={add.isPending} onClick={() => add.mutate()}>
          {t('webDevAccess.passkeys.add')}
        </Button>
      </Group>
      {list.isLoading ? (
        <Loader size="sm" />
      ) : list.error ? (
        <Alert color="danger">{errMsg(list.error)}</Alert>
      ) : !list.data?.length ? (
        <Text c="dimmed">{t('webDevAccess.passkeys.empty')}</Text>
      ) : (
        list.data.map((p) => (
          <Card key={p.id} withBorder padding="sm">
            <Group justify="space-between" wrap="nowrap">
              <div>
                <Group gap="xs">
                  <Text fw={600}>{p.name}</Text>
                  <Badge variant="light">{t('webDevAccess.passkeys.domain', { domain: p.rpId })}</Badge>
                  {p.backedUp ? <Badge variant="light" color="success">{t('webDevAccess.passkeys.synced')}</Badge> : null}
                </Group>
                <Text size="xs" c="dimmed">
                  {t('webDevAccess.passkeys.created', { date: fmt(p.createdAt) })} ·{' '}
                  {p.lastUsedAt ? t('webDevAccess.passkeys.lastUsed', { date: fmt(p.lastUsedAt) }) : t('webDevAccess.passkeys.never')}
                </Text>
              </div>
              <Button
                variant="subtle"
                color="danger"
                leftSection={<IconTrash size={16} />}
                loading={remove.isPending && remove.variables === p.id}
                onClick={() => {
                  if (window.confirm(t('webDevAccess.passkeys.removeConfirm', { name: p.name }))) remove.mutate(p.id);
                }}
              >
                {t('webDevAccess.passkeys.remove')}
              </Button>
            </Group>
          </Card>
        ))
      )}
    </Stack>
  );
}
