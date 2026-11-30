'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Code,
  CopyButton,
  Group,
  Modal,
  Paper,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconCopy, IconMail, IconPlus } from '@tabler/icons-react';
import api from '@/utils/api';
import { PageHeader } from '../components/ui';
import type { AdminOrgRow } from '../components/types';
import { EmailAddressManager } from '@/components/email/EmailAddressManager';

type Domain = {
  id: string;
  organizationId: string | null;
  domain: string;
  dkimSelector: string;
  relayConfigured: boolean;
  relayMode: string | null;
  active: boolean;
};
type DnsRecord = {
  type: string;
  name: string;
  value: string;
  priority?: number;
  note?: string;
};
type LogRow = {
  id: string;
  fromAddress: string;
  recipients: string[];
  subject: string;
  spamScore: number | null;
  status: string;
  detail: string;
  createdAt: string;
};

/** Super admin: mail domains, every org's addresses (Leadhood's own official boxes too), spam. */
export default function AdminEmailPage() {
  const [domains, setDomains] = useState<Domain[]>([]);
  const [orgs, setOrgs] = useState<AdminOrgRow[]>([]);
  const [orgId, setOrgId] = useState<string | null>(null);
  const [newDomain, setNewDomain] = useState('');
  const [dns, setDns] = useState<{
    domain: string;
    records: DnsRecord[];
  } | null>(null);
  const [relayFor, setRelayFor] = useState<Domain | null>(null);
  const [relayUrl, setRelayUrl] = useState('');
  const [relayMode, setRelayMode] = useState<'fallback' | 'always'>('fallback');
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [logStatus, setLogStatus] = useState<string>('spam');

  const load = useCallback(async () => {
    const [d, o] = await Promise.all([
      api.get<Domain[]>('/email/domains'),
      api.get<{ organizations: AdminOrgRow[] }>('/admin/organizations'),
    ]);
    setDomains(d);
    setOrgs(o.organizations);
    setOrgId(
      (cur) =>
        cur ||
        o.organizations.find((x) => /ventaiq/i.test(x.slug || x.name))?.id ||
        o.organizations[0]?.id ||
        null,
    );
  }, []);

  const loadLogs = useCallback(async () => {
    try {
      setLogs(
        await api.get<LogRow[]>(
          `/email/inbound-logs?status=${logStatus}&limit=100`,
        ),
      );
    } catch {
      setLogs([]);
    }
  }, [logStatus]);

  useEffect(() => {
    load().catch((err) =>
      notifications.show({
        color: 'red',
        message: err.message || 'Could not load',
      }),
    );
  }, [load]);
  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) notifications.show({ color: 'green', message: ok });
      load();
    } catch (err: any) {
      notifications.show({ color: 'red', message: err.message || 'Failed' });
    }
  };

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconMail size={22} />}
        title="Email"
        description="Our own mail server (mail.ventaiq.si): domains, every organization's addresses and member mailboxes, and mail held as spam."
      />

      <Paper withBorder radius="md" p="md">
        <Group justify="space-between" mb="sm">
          <Title order={5}>Mail domains</Title>
          <Group gap={6}>
            <TextInput
              size="xs"
              placeholder="ventaiq.si"
              value={newDomain}
              onChange={(e) => setNewDomain(e.currentTarget.value)}
            />
            <Button
              size="xs"
              leftSection={<IconPlus size={14} />}
              disabled={!newDomain.trim()}
              onClick={() =>
                run(
                  () =>
                    api.post('/email/domains', { domain: newDomain.trim() }),
                  'Domain added — now add its DNS records',
                ).then(() => setNewDomain(''))
              }
            >
              Add domain
            </Button>
          </Group>
        </Group>
        <Table fz="sm" verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Domain</Table.Th>
              <Table.Th>DKIM selector</Table.Th>
              <Table.Th>Relay</Table.Th>
              <Table.Th>On</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {domains.map((d) => (
              <Table.Tr key={d.id}>
                <Table.Td fw={600}>
                  {d.domain}{' '}
                  {!d.organizationId && (
                    <Badge size="xs" variant="light">
                      platform
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{d.dkimSelector}</Table.Td>
                <Table.Td>
                  {d.relayConfigured ? (
                    `${d.relayMode}`
                  ) : (
                    <Text size="xs" c="dimmed">
                      direct only
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Switch
                    size="xs"
                    checked={d.active}
                    onChange={(e) =>
                      run(() =>
                        api.patch(`/email/domains/${d.id}`, {
                          active: e.currentTarget.checked,
                        }),
                      )
                    }
                    aria-label="Domain on"
                  />
                </Table.Td>
                <Table.Td>
                  <Group gap={4} justify="flex-end">
                    <Button
                      size="compact-xs"
                      variant="light"
                      onClick={async () =>
                        setDns(await api.get(`/email/domains/${d.id}/dns`))
                      }
                    >
                      DNS records
                    </Button>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={() => {
                        setRelayFor(d);
                        setRelayUrl('');
                        setRelayMode((d.relayMode as any) || 'fallback');
                      }}
                    >
                      Relay
                    </Button>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Paper>

      <Paper withBorder radius="md" p="md">
        <Group mb="sm">
          <Title order={5}>Organization</Title>
          <Select
            size="xs"
            w={280}
            searchable
            data={orgs.map((o) => ({ value: o.id, label: o.name || o.slug }))}
            value={orgId}
            onChange={setOrgId}
            allowDeselect={false}
          />
        </Group>
        {orgId && (
          <EmailAddressManager
            key={orgId}
            organizationId={orgId}
            membersUrl={`/admin/organizations/${orgId}/members`}
            canManage
            superAdmin
          />
        )}
      </Paper>

      <Paper withBorder radius="md" p="md">
        <Group justify="space-between" mb="sm">
          <Title order={5}>Received mail log</Title>
          <Select
            size="xs"
            w={160}
            data={[
              { value: 'spam', label: 'Held as spam' },
              { value: 'delivered', label: 'Delivered' },
              { value: 'dropped', label: 'Dropped' },
              { value: 'released', label: 'Released' },
            ]}
            value={logStatus}
            onChange={(v) => setLogStatus(v || 'spam')}
            allowDeselect={false}
          />
        </Group>
        {!logs.length ? (
          <Text size="sm" c="dimmed">
            Nothing here.
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={700}>
            <Table fz="xs" verticalSpacing={4}>
              <Table.Tbody>
                {logs.map((l) => (
                  <Table.Tr key={l.id}>
                    <Table.Td>
                      {new Date(l.createdAt).toLocaleString()}
                    </Table.Td>
                    <Table.Td>{l.fromAddress}</Table.Td>
                    <Table.Td>{l.recipients.join(', ')}</Table.Td>
                    <Table.Td>{l.subject}</Table.Td>
                    <Table.Td>{l.spamScore ?? ''}</Table.Td>
                    <Table.Td>{l.detail}</Table.Td>
                    <Table.Td>
                      {l.status === 'spam' && (
                        <Button
                          size="compact-xs"
                          variant="light"
                          onClick={() =>
                            run(
                              () =>
                                api.post(`/email/inbound-logs/${l.id}/release`),
                              'Released',
                            ).then(loadLogs)
                          }
                        >
                          Not spam
                        </Button>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Paper>

      <Modal
        opened={!!dns}
        onClose={() => setDns(null)}
        title={`DNS records for ${dns?.domain || ''}`}
        size="xl"
      >
        <Text size="sm" mb="sm">
          Add these at the DNS host (Cloudflare: DNS only / grey cloud). Remove
          the old MX and SPF records at switch time — only one SPF record is
          allowed.
        </Text>
        <Table fz="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Type</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>Value</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {dns?.records.map((r) => (
              <Table.Tr key={`${r.type}-${r.name}`}>
                <Table.Td>{r.type}</Table.Td>
                <Table.Td>{r.name}</Table.Td>
                <Table.Td style={{ wordBreak: 'break-all' }}>
                  <Code>
                    {r.priority != null ? `${r.priority} ${r.value}` : r.value}
                  </Code>
                  {r.note && (
                    <Text size="xs" c="dimmed">
                      {r.note}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <CopyButton value={r.value}>
                    {({ copied, copy }) => (
                      <Tooltip label={copied ? 'Copied' : 'Copy'}>
                        <ActionIcon
                          variant="subtle"
                          onClick={copy}
                          aria-label="Copy"
                        >
                          {copied ? (
                            <IconCheck size={14} />
                          ) : (
                            <IconCopy size={14} />
                          )}
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </CopyButton>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Text size="xs" c="dimmed" mt="sm">
          Also set the server&apos;s reverse DNS (PTR) to mail.ventaiq.si in the
          Hostinger VPS panel.
        </Text>
      </Modal>

      <Modal
        opened={!!relayFor}
        onClose={() => setRelayFor(null)}
        title={`Relay for ${relayFor?.domain || ''}`}
      >
        <Stack>
          <Text size="sm">
            Optional. Mail goes straight to the receiver&apos;s server; a relay
            (Amazon SES or any SMTP) is only a backup — or used always.
          </Text>
          <TextInput
            label="SMTP URL"
            placeholder="smtp://USER:PASS@email-smtp.ap-south-1.amazonaws.com:587"
            value={relayUrl}
            onChange={(e) => setRelayUrl(e.currentTarget.value)}
          />
          <Select
            label="Use it"
            data={[
              { value: 'fallback', label: 'Only when direct sending fails' },
              { value: 'always', label: 'For every mail' },
            ]}
            value={relayMode}
            onChange={(v) => setRelayMode((v as any) || 'fallback')}
            allowDeselect={false}
          />
          <Group justify="space-between">
            {relayFor?.relayConfigured ? (
              <Button
                color="red"
                variant="subtle"
                onClick={() =>
                  run(
                    () =>
                      api.patch(`/email/domains/${relayFor.id}`, {
                        relayUrl: null,
                      }),
                    'Relay removed',
                  ).then(() => setRelayFor(null))
                }
              >
                Remove relay
              </Button>
            ) : (
              <span />
            )}
            <Button
              disabled={!relayUrl.trim() && !relayFor?.relayConfigured}
              onClick={() =>
                run(
                  () =>
                    api.patch(
                      `/email/domains/${relayFor!.id}`,
                      relayUrl.trim()
                        ? { relayUrl: relayUrl.trim(), relayMode }
                        : { relayMode },
                    ),
                  'Relay saved',
                ).then(() => setRelayFor(null))
              }
            >
              Save
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
