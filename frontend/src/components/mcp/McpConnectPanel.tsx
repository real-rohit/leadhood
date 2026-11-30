'use client';

import {
  Badge,
  Button,
  Card,
  CopyButton,
  Group,
  List,
  Loader,
  Paper,
  PasswordInput,
  Stack,
  Tabs,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCheck, IconCopy, IconRefresh } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

export type McpClient = {
  id: string;
  label: string;
  steps: string[];
};

export type McpConnection = {
  id: string;
  name: string;
  clientType: string;
  keyPrefix: string;
  scopes: string[];
  /** Also works in the other orgs where this person is owner or admin. */
  allOrganizations?: boolean;
  lastUsedAt: string | null;
  createdAt: string;
  createdByName?: string | null;
};

export type McpConnectInfo = {
  mcpUrl: string;
  clients: McpClient[];
  oauth: { clientId: string; clientSecret: string | null };
  /** Owner/admin: all connections + the org secret. Others: only their own. */
  canManage?: boolean;
  keys: McpConnection[];
  connected: boolean;
  note: string;
};

export const MCP_CONNECT_INFO_KEY = ['mcp-connect-info'];

/** Shared by Live Connect and onboarding; polls until an AI has made its first MCP call. */
export function useMcpConnectInfo() {
  return useQuery({
    queryKey: MCP_CONNECT_INFO_KEY,
    queryFn: () => api.get<McpConnectInfo>('mcp/admin/connect-info'),
    refetchInterval: (query) => (query.state.data?.connected ? false : 5_000),
  });
}

function CopyField({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const Input = secret ? PasswordInput : TextInput;
  const { t } = useT();
  return (
    <Group align="flex-end" wrap="nowrap" gap="xs">
      <Input label={label} value={value} readOnly style={{ flex: 1 }} />
      <CopyButton value={value}>
        {({ copied, copy }) => (
          <Button
            variant="light"
            onClick={copy}
            leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
          >
            {copied ? t('app.copied') : t('app.copy')}
          </Button>
        )}
      </CopyButton>
    </Group>
  );
}

export function McpConnectPanel() {
  const qc = useQueryClient();
  const { t } = useT();
  const { data, isLoading } = useMcpConnectInfo();

  const rotateOauth = useMutation({
    mutationFn: () => api.post<any>('mcp/admin/oauth-client/rotate', {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: MCP_CONNECT_INFO_KEY });
      notifications.show({
        title: t('webSettings.mcp.newSecret'),
        message: t('webSettings.mcp.newSecretBody'),
        color: 'success',
      });
    },
  });

  if (isLoading || !data) {
    return <Text c="dimmed">{t('app.loading')}</Text>;
  }

  return (
    <Stack gap="md">
      <Paper withBorder p="md" radius="md">
        <Group justify="space-between" mb="sm">
          <Text fw={600}>{t('webSettings.mcp.details')}</Text>
          {data.connected ? (
            <Badge color="success" leftSection={<IconCheck size={12} />}>
              {t('webSettings.mcp.connected')}
            </Badge>
          ) : (
            <Badge color="neutral" variant="light" leftSection={<Loader size={10} />}>
              {t('webSettings.mcp.waiting')}
            </Badge>
          )}
        </Group>
        <Stack gap="sm">
          <CopyField label="MCP URL" value={data.mcpUrl} />
          <Text size="xs" c="dimmed">
            {t('webSettings.mcp.urlHelp')}
          </Text>
          <CopyField label="Client ID" value={data.oauth.clientId} />
          {data.oauth.clientSecret && (
            <CopyField label="Client secret" value={data.oauth.clientSecret} secret />
          )}
          {data.canManage !== false && (
            <Button
              variant="subtle"
              size="xs"
              leftSection={<IconRefresh size={14} />}
              onClick={() => rotateOauth.mutate()}
              loading={rotateOauth.isPending}
              w="fit-content"
            >
              {t('webSettings.mcp.newSecret')}
            </Button>
          )}
        </Stack>
      </Paper>

      <Card withBorder>
        <Text fw={600} mb="sm">
          {t('webSettings.mcp.howTo')}
        </Text>
        <Tabs defaultValue={data.clients[0]?.id}>
          <Tabs.List>
            {data.clients.map((c) => (
              <Tabs.Tab key={c.id} value={c.id}>
                {c.label}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          {data.clients.map((c) => (
            <Tabs.Panel key={c.id} value={c.id} pt="md">
              <List size="sm" spacing="xs" type="ordered">
                {c.steps.map((s) => (
                  <List.Item key={s}>{s}</List.Item>
                ))}
              </List>
            </Tabs.Panel>
          ))}
        </Tabs>
        <Text size="xs" c="dimmed" mt="sm">
          {t('webSettings.mcp.tokenNote')}
        </Text>
      </Card>
    </Stack>
  );
}
