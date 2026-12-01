'use client';

import { useEffect, useState } from 'react';
import {
  Anchor,
  Button,
  Group,
  Paper,
  Stack,
  Switch,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import Link from 'next/link';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { EmailAddressManager } from '@/components/email/EmailAddressManager';
import { ForwardingManager } from '@/components/email/ForwardingManager';
import { SendDomainsManager } from '@/components/email/SendDomainsManager';

type MyBox = {
  id: string;
  address: string;
  forwardTo?: string | null;
  forwardEnabled: boolean;
  createLeads: boolean;
  signature?: string | null;
};

/** Settings → Email: my own mailbox (everyone) + the org's addresses (owner). */
export default function EmailSettingsPage() {
  const { userProfile } = useAuthStore();
  const isOwner =
    (userProfile?.role || '').toLowerCase() === 'owner' ||
    !!userProfile?.isSuperAdmin;
  const [mine, setMine] = useState<MyBox | null | undefined>(undefined);
  const [signature, setSignature] = useState('');
  const [members, setMembers] = useState<
    Array<{ value: string; label: string }>
  >([]);
  useEffect(() => {
    if (!isOwner) return;
    api
      .get<any[]>('/team')
      .then((team) =>
        setMembers(
          (team || []).map((m) => ({ value: m.id, label: m.name || m.email })),
        ),
      )
      .catch(() => undefined);
  }, [isOwner]);

  const load = async () => {
    try {
      const res = await api.get<{ mailbox: MyBox | null }>(
        '/email/addresses/me',
      );
      setMine(res.mailbox);
      setSignature(res.mailbox?.signature || '');
    } catch {
      setMine(null);
    }
  };
  useEffect(() => {
    load();
  }, []);

  const patchMine = async (patch: Partial<MyBox>) => {
    if (!mine) return;
    try {
      const updated = await api.patch<MyBox>(
        `/email/addresses/${mine.id}`,
        patch,
      );
      setMine({ ...mine, ...updated });
      notifications.show({ color: 'green', message: 'Saved' });
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || 'Could not save',
      });
    }
  };

  return (
    <Stack>
      <div>
        <Title order={3}>Email</Title>
        <Text size="sm" c="dimmed">
          Bring your own mailbox (Gmail, Google Workspace, Hostinger, Zoho…)
          into Leadhood with a forwarding address. Your mail stays where it is.
        </Text>
      </div>

      <ForwardingManager
        isOwner={isOwner}
        myUserId={userProfile?.id}
        members={members}
      />

      {isOwner && <SendDomainsManager />}

      {/* Leadhood team only: a real @ventaiq.si mailbox. */}
      {mine && (
        <Paper withBorder radius="md" p="md">
          <Title order={5} mb="xs">
            My mailbox
          </Title>
          {!mine ? null : (
            <Stack gap="sm">
              <Group gap="xs">
                <Text fw={600}>{mine.address}</Text>
                <Anchor component={Link} href="/dashboard/mail" size="sm">
                  Open Mail
                </Anchor>
              </Group>
              <Text size="xs" c="dimmed">
                You can log in with this address too. Login codes always go to
                your personal email and this mailbox.
              </Text>
              {mine.forwardTo ? (
                <Switch
                  label={`Forward my mail to ${mine.forwardTo}`}
                  description="Turn off to keep mail only in Leadhood. Login codes still reach both."
                  checked={mine.forwardEnabled}
                  onChange={(e) =>
                    patchMine({ forwardEnabled: e.currentTarget.checked })
                  }
                />
              ) : (
                <Text size="sm" c="dimmed">
                  No forwarding address set.
                </Text>
              )}
              <Text size="sm">
                Makes leads:{' '}
                {mine.createLeads ? 'yes (set by the owner)' : 'no'}
              </Text>
              <Textarea
                label="Signature"
                autosize
                minRows={2}
                value={signature}
                onChange={(e) => setSignature(e.currentTarget.value)}
              />
              <Group>
                <Button
                  size="xs"
                  variant="light"
                  onClick={() => patchMine({ signature })}
                >
                  Save signature
                </Button>
              </Group>
            </Stack>
          )}
        </Paper>
      )}

      {userProfile?.isSuperAdmin && (
        <EmailAddressManager membersUrl="/team" canManage superAdmin />
      )}
    </Stack>
  );
}
