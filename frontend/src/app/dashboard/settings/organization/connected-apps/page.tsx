'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Accordion,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconApps, IconPlugConnected, IconRefresh, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';

type SettingField =
  | { key: string; type: 'number'; min: number; max: number; defaultValue: number | null }
  | { key: string; type: 'select'; options: string[]; defaultValue: string };

type ToolInfo = { name: string; title?: string; description?: string };

type Connection = {
  id: string;
  status: 'active' | 'needs_reconnect';
  enabled: boolean;
  accountName: string | null;
  accountEmail: string | null;
  settings: Record<string, unknown>;
  tools: ToolInfo[];
  toolsFetchedAt: string | null;
  lastUsedAt: string | null;
  lastError: string | null;
  connectedByName: string | null;
  createdAt: string;
};

type Provider = {
  key: string;
  name: string;
  website: string;
  mcpUrl: string;
  settingsFields: SettingField[];
  allowedTools: string[];
  connection: Connection | null;
  /** No own connection: the org uses the one Leadhood shares with every organization. */
  sharedFromPlatform?: boolean;
  sharedConnection?: { status: string; enabled: boolean; accountName: string | null; accountEmail: string | null } | null;
  /** This org's own connection is the one shared with every organization. */
  sharedWithEveryone?: boolean;
  /** Runs only on the account Leadhood shares with every org: no own connection. */
  platformOnly?: boolean;
};

type Overview = { canManage: boolean; providers: Provider[] };

type ActivityRow = {
  id: string;
  toolName: string;
  success: boolean;
  errorMessage: string | null;
  durationMs: number | null;
  userName: string | null;
  createdAt: string;
};

const OVERVIEW_KEY = ['connected-apps'];

export default function ConnectedAppsPage() {
  const qc = useQueryClient();
  const { t } = useT();
  const { data, isLoading } = useQuery({
    queryKey: OVERVIEW_KEY,
    queryFn: () => api.get<Overview>('connected-apps'),
  });

  // Result of a sign-in (?connected= / ?connect_error=), shown once.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const connectError = params.get('connect_error');
    if (connected) {
      notifications.show({ color: 'success', message: t('webSettings.connectedApps.connectedToast') });
      qc.invalidateQueries({ queryKey: OVERVIEW_KEY });
    } else if (connectError) {
      notifications.show({ color: 'danger', title: t('webSettings.connectedApps.connectError'), message: connectError });
    }
    if (connected || connectError) {
      window.history.replaceState(null, '', window.location.pathname);
    }
    // Runs once on load; the language arriving later must not show the toast again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Stack gap="lg" maw={920}>
      <Group>
        <IconApps size={28} />
        <div>
          <Title order={2}>{t('webSettings.connectedApps.title')}</Title>
          <Text c="dimmed" size="sm">{t('webSettings.connectedApps.subtitle')}</Text>
        </div>
      </Group>
      <Text size="sm" c="dimmed">
        {t('webSettings.connectedApps.liveConnectHint')}{' '}
        <Anchor component={Link} href="/dashboard/settings/organization/live-connect" size="sm">
          {t('webSettings.nav.liveConnect')}
        </Anchor>
      </Text>
      {data && !data.canManage && (
        <Text size="sm" c="dimmed">{t('webSettings.connectedApps.ownerOnly')}</Text>
      )}
      {isLoading && <Text c="dimmed">{t('webSettings.connectedApps.loading')}</Text>}
      {(data?.providers || []).map((p) => (
        <ProviderCard key={p.key} provider={p} canManage={!!data?.canManage} />
      ))}
    </Stack>
  );
}

function ProviderCard({ provider: p, canManage }: { provider: Provider; canManage: boolean }) {
  const qc = useQueryClient();
  const { t } = useT();
  const c = p.connection;
  const shared = !c && p.sharedFromPlatform ? p.sharedConnection : null;
  const isSuperAdmin = useAuthStore((s) => !!s.userProfile?.isSuperAdmin);
  const orgId = useAuthStore((s) => s.userProfile?.organizationId || null);
  const refresh = () => qc.invalidateQueries({ queryKey: OVERVIEW_KEY });
  const fail = (err: unknown) =>
    notifications.show({ color: 'danger', message: (err as Error)?.message || t('webSettings.connectedApps.failed') });

  const connect = useMutation({
    mutationFn: () => api.post<{ url: string }>(`connected-apps/${p.key}/connect`),
    onSuccess: (res) => {
      window.location.href = res.url;
    },
    onError: fail,
  });
  const update = useMutation({
    mutationFn: (body: { enabled?: boolean; settings?: Record<string, unknown> }) =>
      api.patch(`connected-apps/${p.key}`, body),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'success', message: t('webSettings.connectedApps.saved') });
    },
    onError: fail,
  });
  const test = useMutation({
    mutationFn: () => api.post(`connected-apps/${p.key}/refresh-tools`),
    onSuccess: () => {
      refresh();
      qc.invalidateQueries({ queryKey: ['connected-apps-activity', p.key] });
      notifications.show({ color: 'success', message: t('webSettings.connectedApps.testOk') });
    },
    onError: (err) => {
      refresh();
      fail(err);
    },
  });
  const disconnect = useMutation({
    mutationFn: () => api.delete(`connected-apps/${p.key}`),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'success', message: t('webSettings.connectedApps.disconnected', { name: p.name }) });
    },
    onError: fail,
  });

  const share = useMutation({
    mutationFn: (on: boolean) =>
      on
        ? api.put(`admin/connected-apps/shared/${p.key}`, { organizationId: orgId })
        : api.delete(`admin/connected-apps/shared/${p.key}`),
    onSuccess: (_res, on) => {
      refresh();
      notifications.show({
        color: 'success',
        message: on ? t('webSettings.connectedApps.shareOn') : t('webSettings.connectedApps.shareOff'),
      });
    },
    onError: fail,
  });

  const status = !c
    ? shared
      ? { color: 'success', label: t('webSettings.connectedApps.sharedBadge') }
      : { color: 'neutral', label: t('webSettings.connectedApps.available') }
    : c.status === 'needs_reconnect'
      ? { color: 'warning', label: t('webSettings.connectedApps.needsReconnect') }
      : !c.enabled
        ? { color: 'neutral', label: t('webSettings.connectedApps.off') }
        : { color: 'success', label: t('webSettings.connectedApps.connected') };

  return (
    <Card withBorder>
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div>
          <Group gap="xs">
            <Title order={4}>{p.name}</Title>
            <Badge color={status.color} variant="light">{status.label}</Badge>
          </Group>
          <Text size="sm" c="dimmed" mt={4}>
            {t(`webSettings.connectedApps.${p.key}.description` as any)}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            {t('webSettings.connectedApps.mcpOnly', { name: p.name })}
          </Text>
        </div>
        {canManage && (
          <Group gap="xs" wrap="nowrap">
            {(!c || c.status === 'needs_reconnect') && (!p.platformOnly || !!c || (isSuperAdmin && !shared)) && (
              <Button
                leftSection={<IconPlugConnected size={16} />}
                loading={connect.isPending}
                onClick={() => connect.mutate()}
              >
                {c ? t('webSettings.connectedApps.reconnect') : t('webSettings.connectedApps.connect')}
              </Button>
            )}
          </Group>
        )}
      </Group>

      {shared && (
        <Stack gap={4} mt="md">
          <Text size="sm">
            {t('webSettings.connectedApps.sharedLine', {
              name: p.name,
              account: [shared.accountName, shared.accountEmail].filter(Boolean).join(' · ') || p.name,
            })}
          </Text>
          {canManage && (
            <Text size="xs" c="dimmed">
              {p.platformOnly
                ? t('webSettings.connectedApps.platformOnlyHint', { name: p.name })
                : t('webSettings.connectedApps.sharedOwnHint', { name: p.name })}
            </Text>
          )}
        </Stack>
      )}

      {c && (
        <Stack gap="sm" mt="md">
          <Group gap="xl">
            <Info label={t('webSettings.connectedApps.account')} value={[c.accountName, c.accountEmail].filter(Boolean).join(' · ') || '—'} />
            <Info label={t('webSettings.connectedApps.connectedBy')} value={c.connectedByName || '—'} />
            <Info
              label={t('webSettings.connectedApps.lastUsed')}
              value={c.lastUsedAt ? new Date(c.lastUsedAt).toLocaleString() : t('webSettings.connectedApps.never')}
            />
          </Group>
          {c.lastError && (
            <Text size="sm" c="danger">{t('webSettings.connectedApps.lastError')}: {c.lastError}</Text>
          )}
          <Switch
            label={t('webSettings.connectedApps.enabled')}
            description={t('webSettings.connectedApps.enabledHelp', { name: p.name })}
            checked={c.enabled}
            disabled={!canManage || update.isPending}
            onChange={(e) => update.mutate({ enabled: e.currentTarget.checked })}
          />
          {isSuperAdmin && orgId && (c.status === 'active' || p.sharedWithEveryone) && (
            <Switch
              label={t('webSettings.connectedApps.shareWithAll')}
              description={t('webSettings.connectedApps.shareWithAllHelp', { name: p.name })}
              checked={!!p.sharedWithEveryone}
              disabled={share.isPending}
              onChange={(e) => share.mutate(e.currentTarget.checked)}
            />
          )}

          <Accordion variant="separated" multiple>
            {p.settingsFields.length > 0 && (
              <Accordion.Item value="settings">
                <Accordion.Control>{t('webSettings.connectedApps.settingsTitle')}</Accordion.Control>
                <Accordion.Panel>
                  <SettingsForm provider={p} connection={c} canManage={canManage} saving={update.isPending} onSave={(settings) => update.mutate({ settings })} />
                </Accordion.Panel>
              </Accordion.Item>
            )}
            <Accordion.Item value="tools">
              <Accordion.Control>{t('webSettings.connectedApps.toolsTitle', { count: c.tools.length })}</Accordion.Control>
              <Accordion.Panel>
                <ToolList provider={p} tools={c.tools} />
              </Accordion.Panel>
            </Accordion.Item>
            <Accordion.Item value="activity">
              <Accordion.Control>{t('webSettings.connectedApps.activityTitle')}</Accordion.Control>
              <Accordion.Panel>
                <Activity providerKey={p.key} />
              </Accordion.Panel>
            </Accordion.Item>
          </Accordion>

          {canManage && (
            <Group justify="flex-end" gap="xs">
              <Button
                variant="default"
                size="xs"
                leftSection={<IconRefresh size={14} />}
                loading={test.isPending}
                onClick={() => test.mutate()}
              >
                {t('webSettings.connectedApps.testConnection')}
              </Button>
              <Button
                color="danger"
                variant="subtle"
                size="xs"
                leftSection={<IconTrash size={14} />}
                loading={disconnect.isPending}
                onClick={async () => {
                  if (await askConfirm(t('webSettings.connectedApps.disconnectConfirm', { name: p.name }), { danger: true })) disconnect.mutate();
                }}
              >
                {t('webSettings.connectedApps.disconnect')}
              </Button>
            </Group>
          )}
        </Stack>
      )}
    </Card>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <Text size="xs" c="dimmed">{label}</Text>
      <Text size="sm">{value}</Text>
    </div>
  );
}

function SettingsForm({
  provider: p,
  connection: c,
  canManage,
  saving,
  onSave,
}: {
  provider: Provider;
  connection: Connection;
  canManage: boolean;
  saving: boolean;
  onSave: (settings: Record<string, unknown>) => void;
}) {
  const { t } = useT();
  const [values, setValues] = useState<Record<string, unknown>>(c.settings);
  useEffect(() => setValues(c.settings), [c.settings]);
  const field = (f: SettingField, suffix = '') => t(`webSettings.connectedApps.field.${p.key}.${f.key}${suffix}` as any);

  return (
    <Stack gap="sm">
      {p.settingsFields.map((f) =>
        f.type === 'number' ? (
          <NumberInput
            key={f.key}
            label={field(f)}
            description={field(f, 'Help')}
            placeholder={t('webSettings.connectedApps.noLimit')}
            min={f.min}
            max={f.max}
            allowDecimal={false}
            disabled={!canManage}
            value={values[f.key] == null ? '' : Number(values[f.key])}
            onChange={(v) => setValues((s) => ({ ...s, [f.key]: v === '' ? null : Number(v) }))}
          />
        ) : (
          <Select
            key={f.key}
            label={field(f)}
            description={field(f, 'Help')}
            disabled={!canManage}
            allowDeselect={false}
            data={f.options.map((o) => ({ value: o, label: field(f, `.${o}`) }))}
            value={String(values[f.key] ?? f.defaultValue)}
            onChange={(v) => v && setValues((s) => ({ ...s, [f.key]: v }))}
          />
        ),
      )}
      {canManage && (
        <Group justify="flex-end">
          <Button size="xs" loading={saving} onClick={() => onSave(values)}>
            {t('webSettings.connectedApps.save')}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

function ToolList({ provider: p, tools }: { provider: Provider; tools: ToolInfo[] }) {
  const { t } = useT();
  if (!tools.length) return <Text size="sm" c="dimmed">{t('webSettings.connectedApps.noTools')}</Text>;
  return (
    <Stack gap={6}>
      <Text size="xs" c="dimmed">{t('webSettings.connectedApps.toolsNote')}</Text>
      {tools.map((tool) => (
        <Group key={tool.name} gap="xs" wrap="nowrap" align="flex-start">
          <Badge size="xs" variant="light" color={p.allowedTools.includes(tool.name) ? 'success' : 'neutral'}>
            {p.allowedTools.includes(tool.name)
              ? t('webSettings.connectedApps.toolUsed')
              : t('webSettings.connectedApps.toolNotUsed')}
          </Badge>
          <div>
            <Text size="sm" fw={500}>{tool.title || tool.name}</Text>
            {tool.description && <Text size="xs" c="dimmed" lineClamp={2}>{tool.description}</Text>}
          </div>
        </Group>
      ))}
    </Stack>
  );
}

function Activity({ providerKey }: { providerKey: string }) {
  const { t } = useT();
  const { data } = useQuery({
    queryKey: ['connected-apps-activity', providerKey],
    queryFn: () => api.get<ActivityRow[]>(`connected-apps/${providerKey}/activity?limit=30`),
  });
  if (!data?.length) return <Text size="sm" c="dimmed">{t('webSettings.connectedApps.noActivity')}</Text>;
  return (
    <Table.ScrollContainer minWidth={560} type="native">
      <Table>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webSettings.connectedApps.colWhen')}</Table.Th>
            <Table.Th>{t('webSettings.connectedApps.colTool')}</Table.Th>
            <Table.Th>{t('webSettings.connectedApps.colMember')}</Table.Th>
            <Table.Th>{t('webSettings.connectedApps.colResult')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.map((row) => (
            <Table.Tr key={row.id}>
              <Table.Td>{new Date(row.createdAt).toLocaleString()}</Table.Td>
              <Table.Td>{row.toolName}</Table.Td>
              <Table.Td>{row.userName || '—'}</Table.Td>
              <Table.Td>
                {row.success ? (
                  <Badge size="xs" color="success" variant="light">{t('webSettings.connectedApps.ok')}</Badge>
                ) : (
                  <Text size="xs" c="danger">{row.errorMessage || t('webSettings.connectedApps.failed')}</Text>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}
