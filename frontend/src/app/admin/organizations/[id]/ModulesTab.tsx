'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Modal, SegmentedControl, Stack, Switch, Text, Title, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';

type OrgModule = {
  key: string;
  label: string;
  description: string;
  group: string;
  default: boolean;
  env: string | null;
  /** The org's own setting; null = default. */
  set: boolean | null;
  /** False when the server's env kill-switch turns the module off for everyone. */
  allowed: boolean;
  enabled: boolean;
  /** Rows the module holds for this org (warning before switching off). */
  records?: number;
};

type ModulesResponse = { workspaceType: 'business' | 'colony'; modules: OrgModule[] };

const GROUPS = ['Areas', 'Colony', 'Modules', 'Operations forms', 'Operations flows'];
const GROUP_HINT: Record<string, string> = {
  Areas: 'Big areas of the app. Off = pages, API, background jobs, AI and MCP tools for it stop. Data is kept.',
};

/** Super Admin: turn this organization's modules on or off (organizations.settings.enabledModules). */
export function ModulesTab({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const [ask, setAsk] = useState<{ title: string; body: ReactNode; confirm: string; danger?: boolean; run: () => void } | null>(null);
  const key = ['admin-organization-modules', orgId];
  const { data, isLoading, isError } = useQuery({
    queryKey: key,
    queryFn: () => api.get<ModulesResponse>(`/admin/organizations/${orgId}/modules`),
  });
  const save = useMutation({
    mutationFn: (modules: Record<string, boolean | null>) =>
      api.patch<ModulesResponse>(`/admin/organizations/${orgId}/modules`, { modules }),
    onSuccess: (res, vars) => {
      qc.setQueryData(key, res);
      const [k] = Object.keys(vars);
      const m = res.modules.find((x) => x.key === k);
      notifications.show({ color: 'teal', message: m ? `${m.label}: ${(m.set ?? m.default) ? 'turned on' : 'turned off'}` : 'Saved' });
    },
    onError: (e: Error) => notifications.show({ color: 'red', message: e.message }),
  });
  const setType = useMutation({
    mutationFn: (workspaceType: string) =>
      api.patch<ModulesResponse>(`/admin/organizations/${orgId}/workspace-type`, { workspaceType }),
    onSuccess: (res) => {
      qc.setQueryData(key, (prev: ModulesResponse | undefined) => ({
        ...res,
        modules: res.modules.map((m) => ({ ...m, records: prev?.modules.find((p) => p.key === m.key)?.records })),
      }));
      notifications.show({ color: 'teal', message: `Workspace type: ${res.workspaceType}` });
    },
    onError: (e: Error) => notifications.show({ color: 'red', message: e.message }),
  });

  const change = (m: OrgModule, on: boolean) => {
    // Back on the default value: clear the org setting instead of pinning it.
    const run = () => save.mutate({ [m.key]: on === m.default ? null : on });
    if (!on && (m.records ?? 0) > 0) {
      setAsk({
        title: `Turn off ${m.label}?`,
        body: `${m.label} has ${m.records!.toLocaleString('en-IN')} records. They are kept, just hidden, and come back when you turn it on again.`,
        confirm: 'Turn off',
        danger: true,
        run,
      });
      return;
    }
    run();
  };

  const confirmType = (next: string) => {
    if (!data || next === data.workspaceType) return;
    setAsk({
      title: `Make this a ${next} workspace?`,
      body:
        next === 'colony'
          ? 'Sales areas (leads, sales AI, follow-ups, broadcast, products, Meta Ads…) turn off and Colony turns on, unless a switch below was set by hand. No data is deleted.'
          : 'Every area goes back to on (unless set by hand below) and Colony turns off. No data is deleted.',
      confirm: 'Change',
      run: () => setType.mutate(next),
    });
  };

  if (isLoading) return <Group justify="center" p="lg"><Loader size="sm" /></Group>;
  if (isError || !data) return <Alert color="red">Could not load the modules of this organization.</Alert>;

  return (
    <Stack gap="lg">
      <Modal opened={Boolean(ask)} onClose={() => setAsk(null)} title={ask?.title} centered>
        <Stack gap="md">
          <Text size="sm">{ask?.body}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setAsk(null)}>Cancel</Button>
            <Button
              color={ask?.danger ? 'red' : undefined}
              onClick={() => {
                ask?.run();
                setAsk(null);
              }}
            >
              {ask?.confirm}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Text size="sm" c="dimmed">
        Turn features on or off for this organization. Only Super Admin can change these; the organization sees them
        read-only.
      </Text>
      <Card withBorder padding="sm" radius="md">
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Stack gap={2} style={{ flex: 1, minWidth: 220 }}>
            <Text fw={600} size="sm">Workspace type</Text>
            <Text size="xs" c="dimmed">Picks the module preset, the AI and the default pages.</Text>
          </Stack>
          <SegmentedControl
            value={data.workspaceType}
            disabled={setType.isPending}
            onChange={confirmType}
            data={[
              { value: 'business', label: 'Business' },
              { value: 'colony', label: 'Colony' },
            ]}
          />
        </Group>
      </Card>
      {GROUPS.map((g) => {
        const items = data.modules.filter((m) => m.group === g);
        if (!items.length) return null;
        return (
          <Stack key={g} gap="xs">
            <Title order={5}>{g}</Title>
            {GROUP_HINT[g] && <Text size="xs" c="dimmed">{GROUP_HINT[g]}</Text>}
            {items.map((m) => (
              <Card key={m.key} withBorder padding="sm" radius="md">
                <Group justify="space-between" wrap="nowrap" align="flex-start">
                  <Stack gap={2} style={{ flex: 1 }}>
                    <Group gap={6}>
                      <Text fw={600} size="sm">{m.label}</Text>
                      {(m.records ?? 0) > 0 && (
                        <Badge size="xs" variant="light" color="gray">{m.records!.toLocaleString('en-IN')} records</Badge>
                      )}
                      {!m.allowed && (
                        <Tooltip label={`${m.env} is off on the server`}>
                          <Badge size="xs" variant="light" color="red">Off on server</Badge>
                        </Tooltip>
                      )}
                    </Group>
                    <Text size="xs" c="dimmed">{m.description}</Text>
                  </Stack>
                  <Group gap={6} wrap="nowrap">
                    <Switch
                      checked={m.set ?? m.default}
                      disabled={save.isPending}
                      onChange={(e) => change(m, e.currentTarget.checked)}
                      aria-label={`${m.label} on or off`}
                    />
                  </Group>
                </Group>
              </Card>
            ))}
          </Stack>
        );
      })}
    </Stack>
  );
}
