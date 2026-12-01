'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';

type UserEmails = {
  user: { id: string; name: string; email: string };
  mailbox: {
    id: string;
    address: string;
    organizationId: string;
    forwardTo: string | null;
    forwardEnabled: boolean;
  } | null;
  organizations: Array<{ id: string; slug: string }>;
  platformDomain: string;
};

/** Super admin: change a person's login (personal) email and their @ventaiq.si username. */
export function UserEmailsModal({
  userId,
  onClose,
  onSaved,
}: {
  userId: string | null;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [data, setData] = useState<UserEmails | null>(null);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [orgId, setOrgId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [forward, setForward] = useState(false);

  useEffect(() => {
    if (!userId) return;
    setData(null);
    api
      .get<UserEmails>(`/email/users/${userId}`)
      .then((d) => {
        setData(d);
        setEmail(d.user.email);
        setUsername(d.mailbox ? d.mailbox.address.split('@')[0] : '');
        setOrgId(d.organizations[0]?.id || null);
        setForward(!!d.mailbox?.forwardEnabled);
      })
      .catch((err) =>
        notifications.show({
          color: 'red',
          message: err.message || 'Could not load',
        }),
      );
  }, [userId]);

  const save = async () => {
    if (!userId || !data) return;
    setSaving(true);
    try {
      const next = await api.patch<UserEmails>(`/email/users/${userId}`, {
        email: email.trim() !== data.user.email ? email.trim() : undefined,
        ventaiqUsername:
          username.trim() &&
          username.trim() !== data.mailbox?.address.split('@')[0]
            ? username.trim()
            : undefined,
        organizationId: data.mailbox ? undefined : orgId,
      });
      if (next.mailbox && next.mailbox.forwardEnabled !== forward) {
        await api.patch(`/email/addresses/${next.mailbox.id}`, {
          // Forwarding follows the (new) personal email.
          ...(forward ? { forwardTo: next.user.email } : {}),
          forwardEnabled: forward,
        });
      }
      setData(next);
      notifications.show({ color: 'green', message: 'Saved' });
      onSaved?.();
      onClose();
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || 'Could not save',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      opened={!!userId}
      onClose={onClose}
      title={data ? `Emails — ${data.user.name}` : 'Emails'}
    >
      {!data ? (
        <Loader size="sm" />
      ) : (
        <Stack>
          <TextInput
            label="Personal email (login)"
            description="Login codes and mail forwarding go here. Must be their real email."
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
          <TextInput
            label="Leadhood email"
            description={
              data.mailbox
                ? 'Renaming keeps all their mail. The old address stops receiving.'
                : 'No Leadhood mailbox yet — type a username to create one.'
            }
            value={username}
            onChange={(e) => setUsername(e.currentTarget.value)}
            rightSection={
              <Text size="xs" c="dimmed" pr={60}>
                @{data.platformDomain}
              </Text>
            }
            rightSectionWidth={100}
          />
          <Switch
            label="Forward Leadhood mail to the personal email"
            description="Login codes go to both emails either way."
            checked={forward}
            onChange={(e) => setForward(e.currentTarget.checked)}
          />
          {!data.mailbox && data.organizations.length > 1 && (
            <Select
              label="Mailbox belongs to org"
              data={data.organizations.map((o) => ({
                value: o.id,
                label: o.slug,
              }))}
              value={orgId}
              onChange={setOrgId}
              allowDeselect={false}
            />
          )}
          {!data.mailbox && !data.organizations.length && (
            <Alert color="yellow">
              This person is in no organization, so a mailbox can't be made yet.
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={saving} onClick={save}>
              Save
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
