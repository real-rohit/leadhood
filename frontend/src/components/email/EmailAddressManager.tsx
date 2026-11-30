'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  Paper,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';

export type EmailAddressRow = {
  id: string;
  organizationId: string;
  organizationName?: string;
  address: string;
  domain: string;
  displayName?: string | null;
  userId?: string | null;
  userName?: string | null;
  createLeads: boolean;
  adminOnly?: boolean;
  mailboxEnabled: boolean;
  forwardTo?: string | null;
  forwardEnabled: boolean;
  aiMode: string;
  assignedUserId?: string | null;
  signature?: string | null;
  active: boolean;
  canManage?: boolean;
};

type Member = { value: string; label: string };
type Draft = {
  id?: string;
  adminOnly: boolean;
  username: string;
  domain: string;
  displayName: string;
  userId: string | null;
  createLeads: boolean;
  mailboxEnabled: boolean;
  forwardTo: string;
  forwardEnabled: boolean;
  aiMode: string;
  assignedUserId: string | null;
  signature: string;
  active: boolean;
};

const emptyDraft = (domain: string): Draft => ({
  adminOnly: false,
  username: '',
  domain,
  displayName: '',
  userId: null,
  createLeads: true,
  mailboxEnabled: true,
  forwardTo: '',
  forwardEnabled: false,
  aiMode: 'active',
  assignedUserId: null,
  signature: '',
  active: true,
});

/**
 * Org email addresses: shared ones (sales@ → leads) and member mailboxes (rahul@ → own Mail
 * page, forwarded to their personal email, leads only if the owner switches it on).
 * Used by Settings → Email (owner) and the super admin console (any org).
 */
export function EmailAddressManager({
  organizationId,
  membersUrl,
  canManage,
  superAdmin = false,
}: {
  /** System Console: may make official boxes only super admins see */
  superAdmin?: boolean;
  /** omit in Settings (the active org); set in the super admin console */
  organizationId?: string;
  /** '/team' in Settings, '/admin/organizations/:id/members' in the console */
  membersUrl: string;
  canManage: boolean;
}) {
  const [rows, setRows] = useState<EmailAddressRow[] | null>(null);
  const [domains, setDomains] = useState<string[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<EmailAddressRow | null>(null);

  const load = useCallback(async () => {
    try {
      const q = organizationId ? `?organizationId=${organizationId}` : '';
      const [list, doms, team] = await Promise.all([
        api.get<EmailAddressRow[]>(`/email/addresses${q}`),
        api
          .get<Array<{ domain: string; active: boolean }>>('/email/domains')
          .catch(() => []),
        canManage
          ? api.get<any>(membersUrl).catch(() => [])
          : Promise.resolve([]),
      ]);
      setRows(list.filter((r: any) => r.kind !== 'forward'));
      setDomains(doms.filter((d) => d.active).map((d) => d.domain));
      const raw: any[] = Array.isArray(team)
        ? team
        : team?.members || team?.items || [];
      setMembers(
        raw
          .map((m) => ({
            value: m.userId || m.user?.id || m.id,
            label: m.name || m.user?.name || m.email || m.user?.email,
          }))
          .filter((m) => m.value && m.label),
      );
    } catch (err: any) {
      setRows([]);
      notifications.show({
        color: 'red',
        message: err.message || 'Could not load email addresses',
      });
    }
  }, [organizationId, membersUrl, canManage]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    const body: Record<string, unknown> = {
      ...(superAdmin ? { adminOnly: draft.adminOnly } : {}),
      displayName: draft.displayName || null,
      createLeads: draft.createLeads,
      mailboxEnabled: draft.mailboxEnabled,
      forwardTo: draft.forwardTo.trim() || null,
      forwardEnabled: draft.forwardEnabled,
      aiMode: draft.aiMode,
      assignedUserId: draft.assignedUserId,
      signature: draft.signature || null,
      active: draft.active,
    };
    try {
      if (draft.id) {
        await api.patch(`/email/addresses/${draft.id}`, {
          ...body,
          userId: draft.userId,
        });
      } else {
        await api.post('/email/addresses', {
          ...body,
          username: draft.username.trim().toLowerCase(),
          domain: draft.domain,
          userId: draft.userId,
          ...(organizationId ? { organizationId } : {}),
          // A member mailbox forwards to their login email unless one is typed here.
          ...(draft.userId && !draft.forwardTo.trim()
            ? { forwardTo: undefined, forwardEnabled: undefined }
            : {}),
        });
      }
      setDraft(null);
      load();
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || 'Could not save',
      });
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      await api.delete(`/email/addresses/${toDelete.id}`);
      setToDelete(null);
      load();
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || 'Could not delete',
      });
    }
  };

  const quickToggle = async (
    row: EmailAddressRow,
    patch: Partial<EmailAddressRow>,
  ) => {
    try {
      await api.patch(`/email/addresses/${row.id}`, patch);
      load();
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err.message || 'Could not change',
      });
    }
  };

  if (rows === null) return <Loader size="sm" />;

  return (
    <Paper withBorder radius="md" p="md">
      <Group justify="space-between" mb="sm">
        <div>
          <Title order={5}>Email addresses</Title>
          <Text size="xs" c="dimmed">
            Shared addresses (like sales@) turn mail into leads in the inbox.
            Member addresses are their own mailbox; they make leads only if you
            switch it on.
          </Text>
        </div>
        {canManage && (
          <Button
            size="xs"
            leftSection={<IconPlus size={14} />}
            onClick={() => setDraft(emptyDraft(domains[0] || 'ventaiq.si'))}
            disabled={!domains.length}
          >
            Add address
          </Button>
        )}
      </Group>
      {!rows.length ? (
        <Text size="sm" c="dimmed">
          No email addresses yet.
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={760}>
          <Table striped highlightOnHover verticalSpacing="xs" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Address</Table.Th>
                <Table.Th>Mailbox of</Table.Th>
                <Table.Th>Makes leads</Table.Th>
                <Table.Th>Forward to</Table.Th>
                <Table.Th>AI</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id} style={{ opacity: r.active ? 1 : 0.5 }}>
                  <Table.Td>
                    <Text size="sm" fw={600}>
                      {r.address}
                    </Text>
                    {!r.active && (
                      <Badge size="xs" color="gray">
                        Off
                      </Badge>
                    )}
                    {r.adminOnly && (
                      <Badge size="xs" color="violet" variant="light">
                        Super admins only
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td>
                    {r.userName || (
                      <Text size="xs" c="dimmed">
                        Shared
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Switch
                      size="xs"
                      checked={r.createLeads}
                      disabled={!canManage}
                      onChange={(e) =>
                        quickToggle(r, { createLeads: e.currentTarget.checked })
                      }
                      aria-label="Makes leads"
                    />
                  </Table.Td>
                  <Table.Td>
                    {r.forwardTo ? (
                      <Group gap={6} wrap="nowrap">
                        <Switch
                          size="xs"
                          checked={r.forwardEnabled}
                          onChange={(e) =>
                            quickToggle(r, {
                              forwardEnabled: e.currentTarget.checked,
                            })
                          }
                          aria-label="Forwarding"
                        />
                        <Text size="xs">{r.forwardTo}</Text>
                      </Group>
                    ) : (
                      <Text size="xs" c="dimmed">
                        —
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Badge
                      size="xs"
                      variant="light"
                      color={
                        r.aiMode === 'active'
                          ? 'green'
                          : r.aiMode === 'passive'
                            ? 'yellow'
                            : 'gray'
                      }
                    >
                      {r.aiMode}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    {canManage && (
                      <Group gap={2} justify="flex-end" wrap="nowrap">
                        <Tooltip label="Edit">
                          <ActionIcon
                            variant="subtle"
                            aria-label="Edit"
                            onClick={() =>
                              setDraft({
                                id: r.id,
                                adminOnly: !!r.adminOnly,
                                username: r.address.split('@')[0],
                                domain: r.domain,
                                displayName: r.displayName || '',
                                userId: r.userId || null,
                                createLeads: r.createLeads,
                                mailboxEnabled: r.mailboxEnabled,
                                forwardTo: r.forwardTo || '',
                                forwardEnabled: r.forwardEnabled,
                                aiMode: r.aiMode,
                                assignedUserId: r.assignedUserId || null,
                                signature: r.signature || '',
                                active: r.active,
                              })
                            }
                          >
                            <IconPencil size={16} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label="Delete">
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            aria-label="Delete"
                            onClick={() => setToDelete(r)}
                          >
                            <IconTrash size={16} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      <Modal
        opened={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.id ? 'Edit email address' : 'New email address'}
        size="lg"
      >
        {draft && (
          <Stack>
            {draft.id ? (
              <Text fw={600}>
                {draft.username}@{draft.domain}
              </Text>
            ) : (
              <Group grow align="flex-end">
                <TextInput
                  label="Username"
                  placeholder="sales or rahul"
                  value={draft.username}
                  onChange={(e) =>
                    setDraft({ ...draft, username: e.currentTarget.value })
                  }
                />
                <Select
                  label="Domain"
                  data={domains}
                  value={draft.domain}
                  onChange={(v) =>
                    setDraft({ ...draft, domain: v || draft.domain })
                  }
                  allowDeselect={false}
                />
              </Group>
            )}
            {superAdmin && (
              <Switch
                label="Official Leadhood box — only super admins see and open it"
                description="For support@, billing@ and the like. Never makes leads; hidden from the org's owner and members."
                checked={draft.adminOnly}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    adminOnly: e.currentTarget.checked,
                    userId: e.currentTarget.checked ? null : draft.userId,
                    createLeads: e.currentTarget.checked
                      ? false
                      : draft.createLeads,
                  })
                }
              />
            )}
            <Select
              label="Mailbox of (member)"
              description="Pick a member for their own mailbox. Leave empty for a shared address like sales@."
              placeholder="Shared address"
              data={members}
              value={draft.userId}
              searchable
              clearable
              onChange={(v) =>
                setDraft({
                  ...draft,
                  userId: v,
                  createLeads: v ? false : draft.createLeads,
                  aiMode: v ? 'passive' : draft.aiMode,
                })
              }
            />
            <TextInput
              label="Sender name"
              placeholder="Stone Expert Sales"
              value={draft.displayName}
              onChange={(e) =>
                setDraft({ ...draft, displayName: e.currentTarget.value })
              }
            />
            <Switch
              label="Make leads from this address"
              description={
                draft.userId
                  ? 'Off by default for a member mailbox'
                  : 'New mail becomes a chat + lead in the inbox'
              }
              checked={draft.createLeads}
              onChange={(e) =>
                setDraft({ ...draft, createLeads: e.currentTarget.checked })
              }
            />
            {draft.createLeads && (
              <Group grow>
                <Select
                  label="AI on these chats"
                  data={[
                    { value: 'active', label: 'Active (AI replies)' },
                    { value: 'passive', label: 'Passive (AI only reads)' },
                    { value: 'disabled', label: 'Off' },
                  ]}
                  value={draft.aiMode}
                  onChange={(v) =>
                    setDraft({ ...draft, aiMode: v || 'active' })
                  }
                  allowDeselect={false}
                />
                <Select
                  label="New leads go to"
                  placeholder="Routing rules decide"
                  data={members}
                  value={draft.assignedUserId}
                  clearable
                  searchable
                  onChange={(v) => setDraft({ ...draft, assignedUserId: v })}
                />
              </Group>
            )}
            <Switch
              label="Keep a mailbox (Mail page)"
              checked={draft.mailboxEnabled}
              onChange={(e) =>
                setDraft({ ...draft, mailboxEnabled: e.currentTarget.checked })
              }
            />
            <TextInput
              label="Forward a copy to"
              description={
                draft.userId && !draft.id
                  ? 'Empty = the member’s personal (login) email'
                  : 'An outside address, e.g. a Gmail'
              }
              placeholder="name@gmail.com"
              value={draft.forwardTo}
              onChange={(e) =>
                setDraft({ ...draft, forwardTo: e.currentTarget.value })
              }
            />
            {(draft.forwardTo.trim() || (draft.userId && !draft.id)) && (
              <Switch
                label="Forwarding on"
                checked={draft.forwardEnabled || (!!draft.userId && !draft.id)}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    forwardEnabled: e.currentTarget.checked,
                  })
                }
              />
            )}
            <Textarea
              label="Signature"
              autosize
              minRows={2}
              value={draft.signature}
              onChange={(e) =>
                setDraft({ ...draft, signature: e.currentTarget.value })
              }
            />
            {draft.id && (
              <Switch
                label="Address on"
                checked={draft.active}
                onChange={(e) =>
                  setDraft({ ...draft, active: e.currentTarget.checked })
                }
              />
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button
                loading={saving}
                onClick={save}
                disabled={!draft.id && !draft.username.trim()}
              >
                Save
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal
        opened={!!toDelete}
        onClose={() => setToDelete(null)}
        title="Delete email address?"
      >
        <Text size="sm" mb="md">
          {toDelete?.address} stops receiving mail and its mailbox is deleted.
          Chats and leads already in the inbox stay.
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setToDelete(null)}>
            Cancel
          </Button>
          <Button color="red" onClick={confirmDelete}>
            Delete
          </Button>
        </Group>
      </Modal>
    </Paper>
  );
}
