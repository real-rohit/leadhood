'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useCallback, useEffect, useState } from 'react';
import {
  Accordion,
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Code,
  CopyButton,
  Group,
  List,
  Loader,
  Modal,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconCheck,
  IconCopy,
  IconMailForward,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import api from '@/utils/api';

type Forward = {
  id: string;
  address: string;
  displayName: string | null;
  sourceAddress: string | null;
  userId: string | null;
  userName: string | null;
  assignedUserId: string | null;
  aiMode: string;
  active: boolean;
  lastReceivedAt: string | null;
  pendingConfirmation: {
    provider: string;
    code?: string | null;
    link?: string | null;
    subject?: string | null;
    receivedAt: string;
  } | null;
  status: 'waiting' | 'confirm' | 'connected';
  sendsAs: string | null;
  canManage: boolean;
};
type Guide = {
  provider: string;
  title: string;
  steps: string[];
  note?: string;
};
type Member = { value: string; label: string };

function Copy({ value }: { value: string }) {
  return (
    <CopyButton value={value}>
      {({ copied, copy }) => (
        <Tooltip label={copied ? 'Copied' : 'Copy'}>
          <ActionIcon variant="subtle" onClick={copy} aria-label="Copy">
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          </ActionIcon>
        </Tooltip>
      )}
    </CopyButton>
  );
}

/**
 * Bring your own mailbox: the org/member forwards Gmail / Workspace / Hostinger / Zoho mail to a
 * Leadhood forwarding address; it lands in the inbox as chats + leads. Owner also sets up
 * "send as" their domain. A member sees and manages only their own forward.
 */
export function ForwardingManager({
  isOwner,
  myUserId,
  members = [],
  onlyUserId,
}: {
  isOwner: boolean;
  myUserId?: string;
  members?: Member[];
  /** member profile page: show/create only this member's forward */
  onlyUserId?: string;
}) {
  const [rows, setRows] = useState<Forward[] | null>(null);
  const [guideFor, setGuideFor] = useState<Forward | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [creating, setCreating] = useState<{
    userId: string | null;
    sourceAddress: string;
    displayName: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const list = await api.get<Forward[]>('/email/forwarding');
      setRows(onlyUserId ? list.filter((r) => r.userId === onlyUserId) : list);
    } catch (err: any) {
      setRows([]);
      notifications.show({
        color: 'red',
        message: err.message || 'Could not load forwarding addresses',
      });
    }
  }, [onlyUserId]);

  useEffect(() => {
    load();
  }, [load]);

  const openGuide = async (f: Forward) => {
    setGuideFor(f);
    setGuides(
      await api.get<Guide[]>(
        `/email/forwarding-guides?address=${encodeURIComponent(f.address)}`,
      ),
    );
  };

  const create = async () => {
    if (!creating) return;
    setBusy(true);
    try {
      const f = await api.post<Forward>('/email/forwarding', {
        userId: creating.userId,
        sourceAddress: creating.sourceAddress.trim() || null,
        displayName: creating.displayName.trim() || null,
      });
      setCreating(null);
      await load();
      if (f) openGuide(f);
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || 'Could not create',
      });
    } finally {
      setBusy(false);
    }
  };

  const patch = async (f: Forward, body: Record<string, unknown>) => {
    try {
      await api.patch(`/email/forwarding/${f.id}`, body);
      load();
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || 'Could not save',
      });
    }
  };

  const remove = async (f: Forward) => {
    if (
      !(await askConfirm(`Delete ${f.address}? Mail forwarded to it afterwards will bounce. Chats stay.`, { danger: true }))
    )
      return;
    await api.delete(`/email/forwarding/${f.id}`);
    load();
  };

  if (rows === null) return <Loader size="sm" />;
  const canCreateTeam = isOwner && !onlyUserId;
  const mine = rows.some((r) => r.userId === (onlyUserId || myUserId));

  return (
    <Stack>
      <Paper withBorder radius="md" p="md">
        <Group justify="space-between" mb="xs" align="flex-start">
          <div>
            <Title order={5}>
              <IconMailForward size={18} style={{ verticalAlign: -3 }} /> Bring
              your email into Leadhood
            </Title>
            <Text size="xs" c="dimmed" maw={620}>
              Forward your own mailbox (Gmail, Google Workspace, Hostinger,
              Zoho…) to your Leadhood forwarding address. New mail shows up in
              the inbox as chats and leads; your mailbox keeps working as
              before.
            </Text>
          </div>
          <Group gap={6}>
            {!mine && (
              <Button
                size="xs"
                variant="light"
                leftSection={<IconPlus size={14} />}
                onClick={() =>
                  setCreating({
                    userId: onlyUserId || myUserId || null,
                    sourceAddress: '',
                    displayName: '',
                  })
                }
              >
                {onlyUserId
                  ? 'Get their forwarding address'
                  : 'Get my forwarding address'}
              </Button>
            )}
            {canCreateTeam && (
              <Button
                size="xs"
                leftSection={<IconPlus size={14} />}
                onClick={() =>
                  setCreating({
                    userId: null,
                    sourceAddress: '',
                    displayName: '',
                  })
                }
              >
                Team address (e.g. sales@)
              </Button>
            )}
          </Group>
        </Group>

        {!rows.length ? (
          <Text size="sm" c="dimmed">
            No forwarding address yet.
          </Text>
        ) : (
          <Stack gap="sm">
            {rows.map((f) => (
              <Paper
                key={f.id}
                withBorder
                radius="sm"
                p="sm"
                style={{ opacity: f.active ? 1 : 0.6 }}
              >
                <Group justify="space-between" wrap="wrap" gap="xs" align="flex-start">
                  <div style={{ minWidth: 0 }}>
                    <Group gap={4} wrap="nowrap">
                      <Code style={{ wordBreak: 'break-all' }}>
                        {f.address}
                      </Code>
                      <Copy value={f.address} />
                    </Group>
                    <Text size="xs" c="dimmed" mt={2}>
                      {f.userId
                        ? `${f.userName || 'Member'}'s own mail`
                        : 'Team address'}
                      {f.sourceAddress ? ` · from ${f.sourceAddress}` : ''}
                      {f.sendsAs
                        ? ` · replies go out as ${f.sendsAs}`
                        : f.sourceAddress
                          ? ` · replies: "via Leadhood", Reply-To ${f.sourceAddress}`
                          : ''}
                    </Text>
                  </div>
                  <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
                    {f.status === 'connected' ? (
                      <Badge color="green" variant="light">
                        Connected
                      </Badge>
                    ) : f.status === 'confirm' ? (
                      <Badge color="yellow" variant="light">
                        Confirm forwarding
                      </Badge>
                    ) : (
                      <Badge color="gray" variant="light">
                        Waiting for first mail
                      </Badge>
                    )}
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={() => openGuide(f)}
                    >
                      How to set up
                    </Button>
                    {f.canManage && (
                      <Tooltip label="Delete">
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          onClick={() => remove(f)}
                          aria-label="Delete"
                        >
                          <IconTrash size={14} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Group>

                {f.pendingConfirmation && (
                  <Alert
                    color="yellow"
                    mt="xs"
                    title={`${f.pendingConfirmation.provider === 'gmail' ? 'Gmail' : 'Your provider'} asks you to confirm the forward`}
                  >
                    <Stack gap={4}>
                      {f.pendingConfirmation.code && (
                        <Group gap={4}>
                          <Text size="sm">
                            Confirmation code:{' '}
                            <b>{f.pendingConfirmation.code}</b>
                          </Text>
                          <Copy value={f.pendingConfirmation.code} />
                        </Group>
                      )}
                      {f.pendingConfirmation.link && (
                        <Anchor
                          href={f.pendingConfirmation.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          size="sm"
                        >
                          Open the confirm link
                        </Anchor>
                      )}
                      <Group gap="xs">
                        <Text size="xs" c="dimmed">
                          Then switch forwarding on in your mailbox. This box
                          goes away when the first mail arrives.
                        </Text>
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          onClick={() =>
                            api
                              .post(
                                `/email/forwarding/${f.id}/dismiss-confirmation`,
                              )
                              .then(load)
                          }
                        >
                          Done
                        </Button>
                      </Group>
                    </Stack>
                  </Alert>
                )}

                {f.canManage && (
                  <Group gap="xs" mt="xs" align="flex-end">
                    <TextInput
                      size="xs"
                      label="Forwarding from"
                      placeholder="sales@yourdomain.com"
                      defaultValue={f.sourceAddress || ''}
                      onBlur={(e) =>
                        e.currentTarget.value.trim() !==
                          (f.sourceAddress || '') &&
                        patch(f, {
                          sourceAddress: e.currentTarget.value.trim() || null,
                        })
                      }
                    />
                    <TextInput
                      size="xs"
                      label="Sender name"
                      placeholder="Stone Expert Sales"
                      defaultValue={f.displayName || ''}
                      onBlur={(e) =>
                        e.currentTarget.value.trim() !==
                          (f.displayName || '') &&
                        patch(f, {
                          displayName: e.currentTarget.value.trim() || null,
                        })
                      }
                    />
                    <Select
                      size="xs"
                      label="AI on these chats"
                      w={150}
                      data={[
                        { value: 'active', label: 'AI replies' },
                        { value: 'passive', label: 'AI only reads' },
                        { value: 'disabled', label: 'AI off' },
                      ]}
                      value={f.aiMode}
                      onChange={(v) => v && patch(f, { aiMode: v })}
                      allowDeselect={false}
                    />
                    {isOwner && !f.userId && (
                      <Select
                        size="xs"
                        label="New leads go to"
                        w={180}
                        placeholder="Routing rules decide"
                        data={members}
                        value={f.assignedUserId}
                        clearable
                        searchable
                        onChange={(v) => patch(f, { assignedUserId: v })}
                      />
                    )}
                  </Group>
                )}
              </Paper>
            ))}
          </Stack>
        )}
      </Paper>

      <Modal
        opened={!!creating}
        onClose={() => setCreating(null)}
        title={
          creating?.userId
            ? 'Forwarding address for a member'
            : 'Team forwarding address'
        }
      >
        {creating && (
          <Stack>
            {isOwner &&
              !onlyUserId &&
              creating.userId !== null &&
              members.length > 0 && (
                <Select
                  label="Member"
                  data={members}
                  value={creating.userId}
                  onChange={(v) => setCreating({ ...creating, userId: v })}
                  searchable
                />
              )}
            <TextInput
              label="The mailbox you will forward from"
              description="Optional — e.g. sales@yourdomain.com or you@gmail.com. Mail from this address never becomes a lead."
              placeholder="sales@yourdomain.com"
              value={creating.sourceAddress}
              onChange={(e) =>
                setCreating({
                  ...creating,
                  sourceAddress: e.currentTarget.value,
                })
              }
            />
            <TextInput
              label="Sender name"
              placeholder="Stone Expert Sales"
              value={creating.displayName}
              onChange={(e) =>
                setCreating({ ...creating, displayName: e.currentTarget.value })
              }
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setCreating(null)}>
                Cancel
              </Button>
              <Button loading={busy} onClick={create}>
                Get address
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal
        opened={!!guideFor}
        onClose={() => setGuideFor(null)}
        title="Set up forwarding"
        size="lg"
      >
        {guideFor && (
          <Stack>
            <Group gap={4}>
              <Text size="sm">Your forwarding address:</Text>
              <Code>{guideFor.address}</Code>
              <Copy value={guideFor.address} />
            </Group>
            <Accordion variant="separated" defaultValue="gmail">
              {guides.map((g) => (
                <Accordion.Item key={g.provider} value={g.provider}>
                  <Accordion.Control>{g.title}</Accordion.Control>
                  <Accordion.Panel>
                    <List type="ordered" size="sm" spacing={4}>
                      {g.steps.map((s) => (
                        <List.Item key={s}>{s}</List.Item>
                      ))}
                    </List>
                    {g.note && (
                      <Text size="xs" c="dimmed" mt="xs">
                        {g.note}
                      </Text>
                    )}
                  </Accordion.Panel>
                </Accordion.Item>
              ))}
            </Accordion>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
