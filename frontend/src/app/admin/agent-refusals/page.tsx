'use client';

/**
 * Super admin: AI Agent (Veda) refusals across every workspace — turns where it said it cannot,
 * a tool failed, no tool matched or it gave no answer. Similar asks are grouped with one team
 * status (New / Planned / Fixed / Won't do) and a note, so the team keeps closing the gaps.
 * Same data and rules as MCP list_agent_refusals / update_agent_refusal_status.
 */
import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Group,
  Modal,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMessageReport, IconRefresh } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { PageHeader } from '../components/ui';
import type { AdminOrgRow } from '../components/types';

const CATEGORIES = ['no_capability', 'tool_error', 'no_tool_match', 'no_answer', 'round_limit', 'not_allowed', 'partial_data'] as const;
const STATUSES = ['new', 'planned', 'fixed', 'wont_do'] as const;
type Status = (typeof STATUSES)[number];

const STATUS_COLOR: Record<Status, string> = { new: 'danger', planned: 'warning', fixed: 'success', wont_do: 'gray' };

type Group = {
  fingerprint: string;
  count: number;
  orgCount: number;
  lastAt: string;
  sampleAsk: string;
  sampleReply: string;
  categories: string[];
  missingTools: string[];
  status: Status;
  note: string | null;
};
type Row = {
  id: string;
  createdAt: string;
  organizationName: string | null;
  userName: string | null;
  ask: string;
  reply: string;
  category: string;
  reason: string | null;
  missingTool: string | null;
  toolsUsed: string[];
  fingerprint: string;
  status: Status;
};

export default function AgentRefusalsPage() {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [orgId, setOrgId] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [tab, setTab] = useState<string | null>('groups');
  const [group, setGroup] = useState<Group | null>(null);
  const [noteFor, setNoteFor] = useState<Group | null>(null);
  const [noteText, setNoteText] = useState('');

  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (orgId) p.set('organizationId', orgId);
    if (category) p.set('category', category);
    if (status) p.set('status', status);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    return p;
  }, [orgId, category, status, from, to]);

  const orgs = useQuery({
    queryKey: ['admin-organizations'],
    queryFn: () => api.get<{ organizations: AdminOrgRow[] }>('/admin/organizations'),
  });
  const groups = useQuery({
    queryKey: ['admin-agent-refusals', 'groups', params.toString()],
    queryFn: () => api.get<{ groups: Group[]; byCategory: Array<{ category: string; count: number }> }>(`/admin/agent-refusals/groups?${params}`),
  });
  const rowParams = useMemo(() => {
    const p = new URLSearchParams(params);
    if (group) p.set('fingerprint', group.fingerprint);
    p.set('limit', '300');
    return p;
  }, [params, group]);
  const rows = useQuery({
    queryKey: ['admin-agent-refusals', 'rows', rowParams.toString()],
    queryFn: () => api.get<Row[]>(`/admin/agent-refusals?${rowParams}`),
    enabled: tab === 'rows',
  });

  const save = useMutation({
    mutationFn: (body: { fingerprints: string[]; status: Status; note?: string }) => api.put('/admin/agent-refusals/status', body),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webAgentRefusals.saved') });
      void qc.invalidateQueries({ queryKey: ['admin-agent-refusals'] });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const when = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  const catLabel = (c: string) => ((CATEGORIES as readonly string[]).includes(c) ? t(`webAgentRefusals.cat.${c as (typeof CATEGORIES)[number]}`) : c);
  const statusData = STATUSES.map((s) => ({ value: s, label: t(`webAgentRefusals.status.${s}`) }));
  const total = (groups.data?.byCategory ?? []).reduce((n, c) => n + c.count, 0);

  return (
    <Stack gap="lg" data-testid="admin-agent-refusals">
      <PageHeader icon={<IconMessageReport size={22} />} title={t('webAgentRefusals.title')} description={t('webAgentRefusals.subtitle')} />

      <Card withBorder radius="lg" padding="md">
        <Group align="flex-end" gap="sm" wrap="wrap">
          <Select
            label={t('webAgentRefusals.workspace')}
            placeholder={t('webAgentRefusals.allWorkspaces')}
            data={(orgs.data?.organizations ?? []).map((o) => ({ value: o.id, label: o.name }))}
            value={orgId}
            onChange={setOrgId}
            searchable
            clearable
            w={220}
          />
          <Select
            label={t('webAgentRefusals.category')}
            placeholder={t('webAgentRefusals.allCategories')}
            data={CATEGORIES.map((c) => ({ value: c, label: catLabel(c) }))}
            value={category}
            onChange={setCategory}
            clearable
            w={190}
          />
          <Select
            label={t('webAgentRefusals.status')}
            placeholder={t('webAgentRefusals.allStatuses')}
            data={statusData}
            value={status}
            onChange={setStatus}
            clearable
            w={160}
          />
          <TextInput type="date" label={t('webAgentRefusals.from')} value={from} onChange={(e) => setFrom(e.currentTarget.value)} w={160} />
          <TextInput type="date" label={t('webAgentRefusals.to')} value={to} onChange={(e) => setTo(e.currentTarget.value)} w={160} />
          <Button variant="light" leftSection={<IconRefresh size={16} />} onClick={() => void qc.invalidateQueries({ queryKey: ['admin-agent-refusals'] })}>
            {t('webAgentRefusals.refresh')}
          </Button>
        </Group>
        <Group gap="xs" mt="md">
          <Badge variant="filled" color="primary">
            {t('webAgentRefusals.total', { n: total })}
          </Badge>
          {(groups.data?.byCategory ?? []).map((c) => (
            <Badge
              key={c.category}
              component="button"
              type="button"
              variant={category === c.category ? 'filled' : 'light'}
              title={category === c.category ? t('webAgentRefusals.clearCategory') : undefined}
              style={{ cursor: 'pointer', border: 0 }}
              onClick={() => setCategory(category === c.category ? null : c.category)}
            >
              {catLabel(c.category)}: {c.count}
            </Badge>
          ))}
        </Group>
      </Card>

      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="groups">{t('webAgentRefusals.tabGroups')}</Tabs.Tab>
          <Tabs.Tab value="rows">{t('webAgentRefusals.tabRows')}</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="groups" pt="md">
          {groups.isLoading ? (
            <Text c="dimmed">{t('webAgentRefusals.loading')}</Text>
          ) : groups.isError ? (
            <Text c="danger">{t('webAgentRefusals.loadFailed')}</Text>
          ) : !groups.data?.groups.length ? (
            <Text c="dimmed">{t('webAgentRefusals.empty')}</Text>
          ) : (
            <ScrollArea>
              <Table striped highlightOnHover verticalSpacing="sm" miw={900}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webAgentRefusals.ask')}</Table.Th>
                    <Table.Th ta="right">{t('webAgentRefusals.times')}</Table.Th>
                    <Table.Th ta="right">{t('webAgentRefusals.workspaces')}</Table.Th>
                    <Table.Th>{t('webAgentRefusals.lastSeen')}</Table.Th>
                    <Table.Th>{t('webAgentRefusals.missingTool')}</Table.Th>
                    <Table.Th>{t('webAgentRefusals.status')}</Table.Th>
                    <Table.Th>{t('webAgentRefusals.note')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {groups.data.groups.map((g) => (
                    <Table.Tr key={g.fingerprint}>
                      <Table.Td maw={380}>
                        <Text size="sm" fw={600} lineClamp={2} title={g.sampleAsk} style={{ wordBreak: 'break-word' }}>
                          {g.sampleAsk}
                        </Text>
                        <Text size="xs" c="dimmed" lineClamp={2}>
                          {g.sampleReply}
                        </Text>
                        <Group gap={4} mt={4}>
                          {g.categories.map((c) => (
                            <Badge key={c} size="xs" variant="light">
                              {catLabel(c)}
                            </Badge>
                          ))}
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            onClick={() => {
                              setGroup(g);
                              setTab('rows');
                            }}
                          >
                            {t('webAgentRefusals.showRows')}
                          </Button>
                        </Group>
                      </Table.Td>
                      <Table.Td ta="right">{g.count}</Table.Td>
                      <Table.Td ta="right">{g.orgCount}</Table.Td>
                      <Table.Td>
                        <Text size="xs">{when(g.lastAt)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" ff="monospace">
                          {g.missingTools.join(', ') || '—'}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Select
                          size="xs"
                          w={130}
                          data={statusData}
                          value={g.status}
                          allowDeselect={false}
                          styles={{ input: { color: `var(--mantine-color-${STATUS_COLOR[g.status]}-filled)` } }}
                          onChange={(v) => v && save.mutate({ fingerprints: [g.fingerprint], status: v as Status })}
                        />
                      </Table.Td>
                      <Table.Td maw={220}>
                        {g.note ? (
                          <Text size="xs" lineClamp={3}>
                            {g.note}
                          </Text>
                        ) : null}
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          onClick={() => {
                            setNoteFor(g);
                            setNoteText(g.note ?? '');
                          }}
                        >
                          {g.note ? t('webAgentRefusals.editNote') : t('webAgentRefusals.addNote')}
                        </Button>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}
        </Tabs.Panel>

        <Tabs.Panel value="rows" pt="md">
          {group ? (
            <Group mb="sm" gap="xs">
              <Text size="sm">{t('webAgentRefusals.onlyGroup', { ask: group.sampleAsk.slice(0, 80) })}</Text>
              <Button size="compact-xs" variant="light" onClick={() => setGroup(null)}>
                {t('webAgentRefusals.clearGroup')}
              </Button>
            </Group>
          ) : null}
          {rows.isLoading ? (
            <Text c="dimmed">{t('webAgentRefusals.loading')}</Text>
          ) : rows.isError ? (
            <Text c="danger">{t('webAgentRefusals.loadFailed')}</Text>
          ) : !rows.data?.length ? (
            <Text c="dimmed">{t('webAgentRefusals.empty')}</Text>
          ) : (
            <ScrollArea>
              <Table striped verticalSpacing="sm" miw={1000}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webAgentRefusals.when')}</Table.Th>
                    <Table.Th>{t('webAgentRefusals.workspace')}</Table.Th>
                    <Table.Th>{t('webAgentRefusals.member')}</Table.Th>
                    <Table.Th>{t('webAgentRefusals.ask')}</Table.Th>
                    <Table.Th>{t('webAgentRefusals.reply')}</Table.Th>
                    <Table.Th>{t('webAgentRefusals.reason')}</Table.Th>
                    <Table.Th>{t('webAgentRefusals.toolsUsed')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.data.map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td>
                        <Text size="xs">{when(r.createdAt)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{r.organizationName || '—'}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{r.userName || '—'}</Text>
                      </Table.Td>
                      <Table.Td maw={260}>
                        <Text size="sm" style={{ wordBreak: 'break-word' }}>{r.ask}</Text>
                      </Table.Td>
                      <Table.Td maw={320}>
                        <Text size="xs" c="dimmed" lineClamp={4}>
                          {r.reply}
                        </Text>
                      </Table.Td>
                      <Table.Td maw={220}>
                        <Badge size="xs" variant="light" mb={4}>
                          {catLabel(r.category)}
                        </Badge>
                        <Text size="xs">{r.reason}</Text>
                        {r.missingTool ? (
                          <Text size="xs" ff="monospace" c="dimmed">
                            {r.missingTool}
                          </Text>
                        ) : null}
                      </Table.Td>
                      <Table.Td maw={200}>
                        <Text size="xs" ff="monospace" c="dimmed">
                          {(r.toolsUsed ?? []).join(', ') || '—'}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}
        </Tabs.Panel>
      </Tabs>

      <Modal opened={!!noteFor} onClose={() => setNoteFor(null)} title={t('webAgentRefusals.note')} centered>
        <Stack gap="sm">
          <Text size="sm" fw={600} lineClamp={2}>
            {noteFor?.sampleAsk}
          </Text>
          <Textarea autosize minRows={3} maxLength={1000} placeholder={t('webAgentRefusals.notePlaceholder')} value={noteText} onChange={(e) => setNoteText(e.currentTarget.value)} />
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => setNoteFor(null)}>
              {t('webAgentRefusals.cancel')}
            </Button>
            <Button
              loading={save.isPending}
              onClick={() => {
                if (!noteFor) return;
                save.mutate({ fingerprints: [noteFor.fingerprint], status: noteFor.status, note: noteText });
                setNoteFor(null);
              }}
            >
              {t('webAgentRefusals.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
