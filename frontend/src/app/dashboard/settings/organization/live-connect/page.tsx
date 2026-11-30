'use client';

import { Button, Card, Group, Stack, Switch, Table, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPlugConnected, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';
import { WebMcpSettingsCard } from '@/components/webmcp/WebMcpSettingsCard';
import {
  MCP_CONNECT_INFO_KEY,
  McpConnectPanel,
  useMcpConnectInfo,
} from '@/components/mcp/McpConnectPanel';
import { toolLabel } from '@/utils/tool-label';

export default function LiveConnectPage() {
  const qc = useQueryClient();
  const { t } = useT();
  const { data } = useMcpConnectInfo();
  // Owner/admin see every member's connections, so show whose each one is.
  const showMember = data?.canManage !== false;

  const { data: audit } = useQuery({
    queryKey: ['mcp-audit'],
    queryFn: () => api.get<any[]>('mcp/admin/audit?limit=30'),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => api.delete(`mcp/admin/keys/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: MCP_CONNECT_INFO_KEY });
      notifications.show({ title: t('webSettings.liveConnect.disconnected'), message: t('webSettings.liveConnect.disconnectedBody'), color: 'success' });
    },
  });

  // One AI connection can serve every org this person runs (owner/admin there).
  const multiOrg = (useAuthStore((s) => s.userProfile?.organizationsCount) ?? 1) > 1;
  const allOrgsMutation = useMutation({
    mutationFn: ({ id, allOrganizations }: { id: string; allOrganizations: boolean }) =>
      api.patch(`mcp/admin/keys/${id}`, { allOrganizations }),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: MCP_CONNECT_INFO_KEY });
      notifications.show({
        title: vars.allOrganizations ? t('webSettings.liveConnect.allOrgs') : t('webSettings.liveConnect.thisOrgOnly'),
        message: vars.allOrganizations
          ? t('webSettings.liveConnect.allOrgsBody')
          : t('webSettings.liveConnect.thisOrgOnlyBody'),
        color: 'success',
      });
    },
  });

  const labelFor = (clientType: string) =>
    data?.clients.find((c) => c.id === clientType)?.label || clientType;

  return (
    <Stack gap="lg" maw={920}>
      <Group>
        <IconPlugConnected size={28} />
        <div>
          <Title order={2}>{t('webSettings.liveConnect.title')}</Title>
          <Text c="dimmed" size="sm">
            {data?.note || t('webSettings.liveConnect.subtitle')}
          </Text>
        </div>
      </Group>

      <McpConnectPanel />

      <WebMcpSettingsCard />

      <Card withBorder>
        <Title order={4} mb="sm">{t('webSettings.liveConnect.connectedAis')}</Title>
        {data?.canManage === false && (
          <Text size="sm" c="dimmed" mb="sm">{t('webSettings.liveConnect.ownOnly')}</Text>
        )}
        <Table.ScrollContainer minWidth={720} type="native">
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webSettings.liveConnect.colConnection')}</Table.Th>
              {showMember && <Table.Th>{t('webSettings.liveConnect.colMember')}</Table.Th>}
              <Table.Th>{t('webSettings.liveConnect.colAi')}</Table.Th>
              <Table.Th>{t('webSettings.liveConnect.colConnectedOn')}</Table.Th>
              <Table.Th>{t('webSettings.liveConnect.colLastUsed')}</Table.Th>
              {multiOrg && <Table.Th>{t('webSettings.liveConnect.colAllOrgs')}</Table.Th>}
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(data?.keys || []).length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={5 + (multiOrg ? 1 : 0) + (showMember ? 1 : 0)}>
                  <Text c="dimmed">{t('webSettings.liveConnect.none')}</Text>
                </Table.Td>
              </Table.Tr>
            )}
            {(data?.keys || []).map((k) => (
              <Table.Tr key={k.id}>
                <Table.Td style={{ wordBreak: 'break-word', minWidth: 200 }}>{k.name}</Table.Td>
                {showMember && <Table.Td>{k.createdByName || '—'}</Table.Td>}
                <Table.Td>{labelFor(k.clientType)}</Table.Td>
                <Table.Td>{new Date(k.createdAt).toLocaleDateString()}</Table.Td>
                <Table.Td>{k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : t('webSettings.liveConnect.never')}</Table.Td>
                {multiOrg && (
                  <Table.Td>
                    <Switch
                      checked={k.allOrganizations !== false}
                      disabled={allOrgsMutation.isPending && allOrgsMutation.variables?.id === k.id}
                      onChange={(e) =>
                        allOrgsMutation.mutate({ id: k.id, allOrganizations: e.currentTarget.checked })
                      }
                      aria-label={t('webSettings.liveConnect.allOrgsAria')}
                    />
                  </Table.Td>
                )}
                <Table.Td>
                  <Group justify="flex-end">
                    <Button
                      color="danger"
                      variant="subtle"
                      size="xs"
                      leftSection={<IconTrash size={14} />}
                      onClick={() => revokeMutation.mutate(k.id)}
                      loading={revokeMutation.isPending && revokeMutation.variables === k.id}
                    >
                      {t('webSettings.liveConnect.disconnect')}
                    </Button>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        </Table.ScrollContainer>
        <Text size="xs" c="dimmed" mt="sm">
          {multiOrg && `${t('webSettings.liveConnect.multiOrgNote')} `}
          {t('webSettings.liveConnect.expiryNote')}
        </Text>
      </Card>

      <Card withBorder>
        <Title order={4} mb="sm">{t('webSettings.liveConnect.recentCalls')}</Title>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webSettings.liveConnect.colTool')}</Table.Th>
              <Table.Th>{t('app.ok')}</Table.Th>
              <Table.Th>{t('webSettings.liveConnect.colWhen')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(audit || []).slice(0, 20).map((row: any) => (
              <Table.Tr key={row.id}>
                <Table.Td title={row.toolName}>{toolLabel(row.toolName)}</Table.Td>
                <Table.Td style={{ wordBreak: 'break-word' }} title={row.success ? undefined : String(row.errorMessage || '').slice(0, 400)}>
                  {row.success ? t('app.yes') : isRawDbError(row.errorMessage) ? t('webSettings.liveConnect.dbError') : row.errorMessage}
                </Table.Td>
                <Table.Td>{row.createdAt ? new Date(row.createdAt).toLocaleString() : ''}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>
    </Stack>
  );
}

/** A database failure ("Failed query: …" with the whole SQL) is not something to show in a table. */
function isRawDbError(msg: unknown): boolean {
  const s = typeof msg === 'string' ? msg : '';
  return /^(Failed query:|DrizzleQueryError|canceling statement)/i.test(s) || s.length > 400;
}
