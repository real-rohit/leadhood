'use client';

import { Alert, Badge, Card, Code, Group, Loader, Stack, Table, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconPlugConnected } from '@tabler/icons-react';
import api from '@/utils/api';
import { PageHeader } from '../components/ui';

type Overview = {
  mcpUrl: string;
  reachOn: boolean;
  reachEnv: string;
  orgCount: number;
  toolCount: number;
  howTo: string;
  connections: {
    id: string;
    name: string;
    clientType: string | null;
    reachesAll: boolean;
    lastUsedAt: string | null;
    user: { name: string | null; email: string } | null;
  }[];
};

type Call = {
  id: string;
  organizationId: string;
  organizationSlug: string | null;
  toolName: string;
  success: boolean;
  errorMessage: string | null;
  durationMs: number | null;
  createdAt: string;
  user: { name: string | null; email: string } | null;
};

const when = (v: string | null) => (v ? new Date(v).toLocaleString('en-IN') : 'Never');

/** Admin → MCP: the Super Admin connection that reaches every organization, and its activity log. */
export default function AdminMcpPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin-mcp-overview'],
    queryFn: () => api.get<Overview>('/admin/mcp/overview'),
  });
  const { data: activity } = useQuery({
    queryKey: ['admin-mcp-activity'],
    queryFn: () => api.get<{ calls: Call[] }>('/admin/mcp/activity?limit=200'),
    refetchInterval: 30_000,
  });

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconPlugConnected size={22} />}
        title="MCP"
        description="One Super Admin MCP connection reaches every organization and acts as owner there. Every call is logged here and in that organization's MCP log."
      />
      {isLoading && <Group justify="center" p="lg"><Loader size="sm" /></Group>}
      {isError && <Alert color="red">Could not load the MCP overview.</Alert>}
      {data && (
        <>
          {!data.reachOn && (
            <Alert color="orange">
              Super Admin reach is off on the server ({data.reachEnv}). Connections reach only orgs where you are owner or admin.
            </Alert>
          )}
          <Card padding="lg">
            <Stack gap="xs">
              <Group gap="lg">
                <Text size="sm">Organizations reached: <b>{data.reachOn ? data.orgCount : 'memberships only'}</b></Text>
                <Text size="sm">Tools: <b>{data.toolCount}</b></Text>
              </Group>
              <Text size="sm">MCP URL: <Code>{data.mcpUrl}</Code></Text>
              <Text size="sm" c="dimmed">{data.howTo}</Text>
            </Stack>
          </Card>
          <Card padding="lg">
            <Stack gap="xs">
              <Text fw={600}>Super Admin connections</Text>
              {data.connections.length === 0 ? (
                <Text size="sm" c="dimmed">No Super Admin has connected an AI yet.</Text>
              ) : (
                <Table.ScrollContainer minWidth={560}>
                  <Table>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Connection</Table.Th>
                        <Table.Th>Person</Table.Th>
                        <Table.Th>Reach</Table.Th>
                        <Table.Th>Last used</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {data.connections.map((c) => (
                        <Table.Tr key={c.id}>
                          <Table.Td>{c.name}{c.clientType ? ` · ${c.clientType}` : ''}</Table.Td>
                          <Table.Td>{c.user?.name || c.user?.email || '—'}</Table.Td>
                          <Table.Td>
                            <Badge variant="light" color={c.reachesAll ? 'teal' : 'gray'}>
                              {c.reachesAll ? 'All organizations' : 'One organization'}
                            </Badge>
                          </Table.Td>
                          <Table.Td>{when(c.lastUsedAt)}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              )}
            </Stack>
          </Card>
        </>
      )}
      <Card padding="lg">
        <Stack gap="xs">
          <Text fw={600}>Activity (calls made through Super Admin reach)</Text>
          {!activity?.calls.length ? (
            <Text size="sm" c="dimmed">No calls yet.</Text>
          ) : (
            <Table.ScrollContainer minWidth={640}>
              <Table striped>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>When</Table.Th>
                    <Table.Th>Who</Table.Th>
                    <Table.Th>Organization</Table.Th>
                    <Table.Th>Tool</Table.Th>
                    <Table.Th>Result</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {activity.calls.map((c) => (
                    <Table.Tr key={c.id}>
                      <Table.Td>{when(c.createdAt)}</Table.Td>
                      <Table.Td>{c.user?.name || c.user?.email || '—'}</Table.Td>
                      <Table.Td>{c.organizationSlug || c.organizationId}</Table.Td>
                      <Table.Td><Code>{c.toolName}</Code></Table.Td>
                      <Table.Td>
                        {c.success ? (
                          <Badge color="teal" variant="light">OK</Badge>
                        ) : (
                          <Badge color="red" variant="light" title={c.errorMessage ?? ''}>Failed</Badge>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
