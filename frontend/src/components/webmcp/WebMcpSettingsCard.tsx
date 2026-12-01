'use client';

import { Badge, Card, Code, Group, List, Stack, Switch, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconBrowser } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { getModelContext, WEBMCP_TOOLS_KEY } from './WebMcpBridge';

type WebMcpSettings = { enabled: boolean; allowChanges: boolean };

const SETTINGS_KEY = ['webmcp-settings'];

/** Settings → Live Connect: Browser AI (WebMCP) on/off, and whether it may change data. */
export function WebMcpSettingsCard() {
  const { t } = useT();
  const qc = useQueryClient();
  const supported = getModelContext() !== null;

  const { data } = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => api.get<WebMcpSettings>('webmcp/settings'),
  });

  const save = useMutation({
    mutationFn: (patch: Partial<WebMcpSettings>) => api.patch<WebMcpSettings>('webmcp/settings', patch),
    onSuccess: (next) => {
      qc.setQueryData(SETTINGS_KEY, next);
      qc.invalidateQueries({ queryKey: WEBMCP_TOOLS_KEY });
      notifications.show({ title: t('webSettings.webMcp.saved'), message: '', color: 'success' });
    },
  });

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Group justify="space-between">
          <Group gap="xs">
            <IconBrowser size={22} />
            <Title order={4}>{t('webSettings.webMcp.title')}</Title>
          </Group>
          <Badge color={supported ? 'success' : 'gray'} variant="light">
            {supported ? t('webSettings.webMcp.browserReady') : t('webSettings.webMcp.browserNotReady')}
          </Badge>
        </Group>
        <Text size="sm" c="dimmed">{t('webSettings.webMcp.intro')}</Text>

        <Switch
          label={t('webSettings.webMcp.enable')}
          description={t('webSettings.webMcp.enableHelp')}
          checked={data?.enabled ?? false}
          disabled={!data || save.isPending}
          onChange={(e) => save.mutate({ enabled: e.currentTarget.checked })}
        />
        <Switch
          label={t('webSettings.webMcp.allowChanges')}
          description={t('webSettings.webMcp.allowChangesHelp')}
          checked={data?.allowChanges ?? false}
          disabled={!data?.enabled || save.isPending}
          onChange={(e) => save.mutate({ allowChanges: e.currentTarget.checked })}
        />

        <div>
          <Text size="sm" fw={500} mb={4}>{t('webSettings.webMcp.howTitle')}</Text>
          <List size="sm" spacing={2}>
            <List.Item>
              {t('webSettings.webMcp.how1')} <Code>chrome://flags/#enable-webmcp-testing</Code>
            </List.Item>
            <List.Item>{t('webSettings.webMcp.how2')}</List.Item>
            <List.Item>{t('webSettings.webMcp.how3')}</List.Item>
          </List>
        </div>
      </Stack>
    </Card>
  );
}
