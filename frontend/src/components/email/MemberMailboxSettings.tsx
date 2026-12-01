'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Group, Paper, Switch, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMail } from '@tabler/icons-react';
import api from '@/utils/api';
import type { EmailAddressRow } from './EmailAddressManager';

/**
 * Member profile: their username@ventaiq.si. The owner creates it and decides whether
 * mail to it makes leads (off by default); forwarding is the member's own choice.
 */
export function MemberMailboxSettings({
  userId,
  memberName,
  canManage,
}: {
  userId: string;
  memberName: string;
  canManage: boolean;
}) {
  const [box, setBox] = useState<EmailAddressRow | null | undefined>(undefined);
  const [username, setUsername] = useState(() =>
    memberName
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.|\.$/g, ''),
  );
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await api.get<EmailAddressRow[]>('/email/addresses');
      setBox(rows.find((r) => r.userId === userId) || null);
    } catch {
      setBox(null);
    }
  }, [userId]);
  useEffect(() => {
    load();
  }, [load]);

  const patch = async (body: Partial<EmailAddressRow>) => {
    if (!box) return;
    try {
      setBox(
        await api
          .patch<EmailAddressRow>(`/email/addresses/${box.id}`, body)
          .then((r) => ({ ...box, ...r })),
      );
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || 'Could not save',
      });
    }
  };

  const create = async () => {
    setBusy(true);
    try {
      await api.post('/email/addresses', { username, userId });
      await load();
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || 'Could not create',
      });
    } finally {
      setBusy(false);
    }
  };

  if (box === undefined) return null;
  if (!box && !canManage) return null;

  return (
    <Paper withBorder radius="md" p="sm" mt="md">
      <Group gap={6} mb={6}>
        <IconMail size={16} />
        <Text fw={600} size="sm">
          Leadhood email
        </Text>
      </Group>
      {!box ? (
        <Group align="flex-end" gap="xs">
          <TextInput
            size="xs"
            label="Username"
            value={username}
            onChange={(e) => setUsername(e.currentTarget.value)}
            rightSection={
              <Text size="xs" c="dimmed" pr={40}>
                @ventaiq.si
              </Text>
            }
            rightSectionWidth={90}
          />
          <Button
            size="xs"
            loading={busy}
            disabled={!username.trim()}
            onClick={create}
          >
            Create mailbox
          </Button>
        </Group>
      ) : (
        <>
          <Text size="sm">{box.address}</Text>
          <Text size="xs" c="dimmed" mb={6}>
            Can log in with this address · login codes go to both emails
          </Text>
          <Switch
            size="sm"
            mb="xs"
            label={
              box.forwardTo
                ? `Forward mail to ${box.forwardTo}`
                : 'Forward mail to their personal email'
            }
            description={
              box.forwardTo
                ? 'Every mail to this address is copied to their personal email.'
                : 'Set their personal email first (super admin → People → Edit emails).'
            }
            checked={box.forwardEnabled}
            disabled={!canManage || !box.forwardTo}
            onChange={(e) => patch({ forwardEnabled: e.currentTarget.checked })}
          />
          <Switch
            size="sm"
            label="Make leads from mail to this address"
            description="Off = only their mailbox. On = new mail also becomes a chat + lead assigned to them."
            checked={box.createLeads}
            disabled={!canManage}
            onChange={(e) => patch({ createLeads: e.currentTarget.checked })}
          />
        </>
      )}
    </Paper>
  );
}
