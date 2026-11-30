'use client';

import { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Group,
  Modal,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';

type OrgMember = { id: string; name: string; email: string; role: string };
type FoundUser = { id: string; name: string; email: string; organizations: string[] | null };

type MergeResult = {
  dryRun: boolean;
  from: { email: string; name: string };
  into: { email: string; name: string };
  moved: Record<string, number>;
};

/**
 * One person with two logins in an org (e.g. a separate account per company):
 * move everything the old login has in this org to the login they keep.
 */
export default function MergeAccountsModal({
  org,
  onClose,
}: {
  org: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const [fromEmail, setFromEmail] = useState('');
  const [intoEmail, setIntoEmail] = useState('');
  const [preview, setPreview] = useState<MergeResult | null>(null);
  const [loading, setLoading] = useState<'preview' | 'merge' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intoSearch, setIntoSearch] = useState('');
  const [keptUser, setKeptUser] = useState<FoundUser | null>(null);
  const [debouncedSearch] = useDebouncedValue(intoSearch, 300);

  const { data: members = [], isLoading: membersLoading } = useQuery({
    queryKey: ['admin-org-members', org?.id],
    queryFn: () => api.get<OrgMember[]>(`/admin/organizations/${org!.id}/members`),
    enabled: !!org,
  });

  // Login to keep: any login on the platform, found by name or email.
  const searchTerm = debouncedSearch.trim();
  const { data: found = [], isFetching: searching } = useQuery({
    queryKey: ['admin-user-search', searchTerm],
    queryFn: () => api.get<FoundUser[]>(`/admin/users/search?q=${encodeURIComponent(searchTerm)}`),
    enabled: !!org && searchTerm.length >= 2 && searchTerm !== intoLabel(keptUser),
  });

  const fromOptions = members.map((m) => ({
    value: m.email,
    label: `${m.name} · ${m.email} · ${m.role}`,
  }));
  const intoOptions = useMemo(() => {
    const users = keptUser && !found.some((u) => u.id === keptUser.id) ? [keptUser, ...found] : found;
    return users
      .filter((u) => u.email !== fromEmail)
      .map((u) => ({ value: u.email, label: intoLabel(u) }));
  }, [found, keptUser, fromEmail]);

  const close = () => {
    setFromEmail('');
    setIntoEmail('');
    setIntoSearch('');
    setKeptUser(null);
    setPreview(null);
    setError(null);
    onClose();
  };

  const run = async (dryRun: boolean) => {
    if (!org) return;
    setLoading(dryRun ? 'preview' : 'merge');
    setError(null);
    try {
      const res = await api.post<MergeResult>(
        `/admin/organizations/${org.id}/merge-members`,
        { fromEmail: fromEmail.trim(), intoEmail: intoEmail.trim(), dryRun },
      );
      if (dryRun) {
        setPreview(res);
      } else {
        notifications.show({
          title: 'Accounts merged',
          message: `${res.from.email} is now part of ${res.into.email} in ${org.name}.`,
          color: 'success',
        });
        close();
      }
    } catch (err: any) {
      setError(err?.message || 'Merge failed');
    } finally {
      setLoading(null);
    }
  };

  const rows = preview
    ? Object.entries(preview.moved).sort((a, b) => b[1] - a[1])
    : [];

  return (
    <Modal
      opened={org !== null}
      onClose={close}
      title={`Merge accounts · ${org?.name ?? ''}`}
      size="lg"
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          Same person, two logins in this organization. Everything the old login has here
          (leads, chats, tasks, calls, targets, WhatsApp numbers, MCP keys, history) moves to the
          login they keep. Other organizations are not touched. The old login is switched off
          once it belongs to no organization.
        </Text>
        <Select
          label="Old login (merge from)"
          description="Members of this organization."
          placeholder={membersLoading ? 'Loading members…' : 'Pick the login to retire'}
          data={fromOptions}
          value={fromEmail || null}
          onChange={(v) => {
            setFromEmail(v || '');
            setPreview(null);
          }}
          searchable
          clearable
          nothingFoundMessage="No member matches"
        />
        <Select
          label="Login to keep (merge into)"
          description="Type a name or email. Can be a login from another organization; it joins this one with the higher of the two roles."
          placeholder="Search by name or email"
          data={intoOptions}
          value={intoEmail || null}
          onChange={(v) => {
            setIntoEmail(v || '');
            setKeptUser(v ? (found.find((u) => u.email === v) ?? keptUser) : null);
            setPreview(null);
          }}
          searchable
          clearable
          searchValue={intoSearch}
          onSearchChange={setIntoSearch}
          filter={({ options }) => options}
          nothingFoundMessage={
            searchTerm.length < 2 ? 'Type at least 2 letters' : searching ? 'Searching…' : 'No login found'
          }
        />

        {error && (
          <Alert color="danger" variant="light">
            {error}
          </Alert>
        )}

        {preview && (
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              Preview: {preview.from.email} → {preview.into.email}
            </Text>
            {rows.length === 0 ? (
              <Text size="sm" c="dimmed">
                Nothing to move.
              </Text>
            ) : (
              <ScrollArea h={220}>
                <Table verticalSpacing={4} fz="xs">
                  <tbody>
                    {rows.map(([what, n]) => (
                      <tr key={what}>
                        <td>{what}</td>
                        <td style={{ textAlign: 'right' }}>{n}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </ScrollArea>
            )}
            <Text size="xs" c="dimmed">
              This cannot be undone.
            </Text>
          </Stack>
        )}

        <Group justify="flex-end">
          <Button variant="light" onClick={close}>
            Cancel
          </Button>
          {!preview ? (
            <Button
              onClick={() => run(true)}
              loading={loading === 'preview'}
              disabled={!fromEmail.trim() || !intoEmail.trim()}
            >
              Preview
            </Button>
          ) : (
            <Button color="danger" onClick={() => run(false)} loading={loading === 'merge'}>
              Merge accounts
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}

function intoLabel(u: FoundUser | null): string {
  if (!u) return '';
  const orgs = (u.organizations || []).filter(Boolean);
  return `${u.name} · ${u.email}${orgs.length ? ` (${orgs.join(', ')})` : ''}`;
}
