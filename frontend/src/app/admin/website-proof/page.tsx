'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Group, NumberInput, SimpleGrid, Stack, Switch, Table, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconInfoCircle, IconTrophy } from '@tabler/icons-react';
import api from '@/utils/api';
import { EmptyState, ErrorBlock, LoadingBlock, PageHeader } from '../components/ui';

type Settings = {
  minAiMessages: number;
  minChats: number;
  maxShown: number;
  namedOrgIds: string[];
  hiddenOrgIds: string[];
};
type Workspace = {
  organizationId: string;
  companyName: string | null;
  industry: string | null;
  aiMessages: number;
  chats: number;
  afterHours: number;
  followups: number;
  named: boolean;
  hidden: boolean;
  qualifies: boolean;
  shown: boolean;
};
type ProofItem = { label: string; named: boolean; chats: number; medianReplySeconds: number | null };
type ProofResponse = {
  settings: Settings;
  defaults: Settings;
  workspaces: Workspace[];
  live: { updatedAt: string; items: ProofItem[] };
};

const num = (n: number) => n.toLocaleString('en-IN');
const NUMBER_FIELDS: { key: 'minAiMessages' | 'minChats' | 'maxShown'; label: string; hint: string; max: number }[] = [
  { key: 'minAiMessages', label: 'AI messages needed', hint: 'Sent to customers in the last 30 days', max: 1_000_000 },
  { key: 'minChats', label: 'Customer chats needed', hint: 'Chats the AI answered in the last 30 days', max: 1_000_000 },
  { key: 'maxShown', label: 'Businesses shown at most', hint: 'Busiest first, 1 to 6', max: 6 },
];

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Website proof: real 30-day AI numbers on the home page (GET /public/landing-proof). Businesses
 * qualify on their own; a name shows only when switched on here. MCP: get_landing_proof,
 * update_landing_proof_settings.
 */
export default function WebsiteProofPage() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['admin-landing-proof'],
    queryFn: () => api.get<ProofResponse>('/admin/billing/landing-proof'),
  });
  const [form, setForm] = useState<Settings | null>(null);

  useEffect(() => {
    if (data) setForm(data.settings);
  }, [data]);

  const save = useMutation({
    mutationFn: (settings: Settings) => api.put<ProofResponse>('/admin/billing/landing-proof', settings),
    onSuccess: (res) => {
      qc.setQueryData(['admin-landing-proof'], res);
      notifications.show({ color: 'success', title: 'Website proof saved', message: 'The home page shows the new list now.' });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', title: 'Could not save', message: e.message }),
  });

  if (isLoading || (data && !form)) return <LoadingBlock />;
  if (error || !data || !form) return <ErrorBlock error={error} onRetry={() => refetch()} />;

  const s = data.settings;
  const dirty =
    form.minAiMessages !== s.minAiMessages ||
    form.minChats !== s.minChats ||
    form.maxShown !== s.maxShown ||
    !sameList(form.namedOrgIds, s.namedOrgIds) ||
    !sameList(form.hiddenOrgIds, s.hiddenOrgIds);
  const valid = NUMBER_FIELDS.every(({ key, max }) => Number.isInteger(form[key]) && form[key] >= 1 && form[key] <= max);
  const toggle = (list: 'namedOrgIds' | 'hiddenOrgIds', id: string, on: boolean) =>
    setForm((f) => (f ? { ...f, [list]: on ? [...new Set([...f[list], id])] : f[list].filter((x) => x !== id) } : f));

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconTrophy size={22} />}
        title="Website proof"
        description="Real numbers from the last 30 days on the home page. A business shows up on its own once its AI does enough work."
      />
      <Alert variant="light" color="info" icon={<IconInfoCircle size={18} />}>
        Businesses are shown by industry only (for example &ldquo;A marble and granite business&rdquo;). Turn on
        &ldquo;Show name&rdquo; only for a business that agreed to be named on the website. The home page recounts every 6
        hours, and right away when you save here.
      </Alert>

      <Card padding="lg">
        <Text fw={700} mb="sm">
          On the home page now
        </Text>
        {data.live.items.length ? (
          <Stack gap={4}>
            {data.live.items.map((i) => (
              <Text key={i.label} size="sm">
                {i.label}
                {i.named ? '' : ' (no name)'}: {num(i.chats)} customer chats
                {i.medianReplySeconds !== null ? `, replies in about ${i.medianReplySeconds} sec` : ''}
              </Text>
            ))}
          </Stack>
        ) : (
          <Text size="sm" c="dimmed">
            Nothing yet. No business is over the bar, so the section is hidden on the website.
          </Text>
        )}
      </Card>

      <SimpleGrid cols={{ base: 1, md: 3 }} spacing="lg">
        {NUMBER_FIELDS.map(({ key, label, hint, max }) => (
          <NumberInput
            key={key}
            label={label}
            description={`${hint}. Default ${num(data.defaults[key])}`}
            min={1}
            max={max}
            thousandSeparator=","
            allowDecimal={false}
            allowNegative={false}
            value={form[key]}
            onChange={(v) => setForm((f) => (f ? { ...f, [key]: typeof v === 'number' ? v : 0 } : f))}
          />
        ))}
      </SimpleGrid>

      <Card padding={0}>
        {data.workspaces.length ? (
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="sm" horizontalSpacing="md">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Business</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>AI messages</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>Chats</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>9 pm to 9 am</Table.Th>
                  <Table.Th>On the website</Table.Th>
                  <Table.Th>Show name</Table.Th>
                  <Table.Th>Hide</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.workspaces.map((w) => {
                  const name = w.companyName || w.organizationId;
                  return (
                    <Table.Tr key={w.organizationId}>
                      <Table.Td>
                        <Text size="sm" fw={600}>
                          {name}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {w.industry || 'No industry set'}
                        </Text>
                      </Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{num(w.aiMessages)}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{num(w.chats)}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{num(w.afterHours)}</Table.Td>
                      <Table.Td>
                        {w.shown ? (
                          <Badge color="success" variant="light">
                            Shown
                          </Badge>
                        ) : w.hidden ? (
                          <Badge color="gray" variant="light">
                            Hidden
                          </Badge>
                        ) : w.qualifies ? (
                          <Badge color="info" variant="light">
                            Over the bar, not in top {s.maxShown}
                          </Badge>
                        ) : (
                          <Badge color="gray" variant="outline">
                            Under the bar
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Switch
                          aria-label={`Show the name of ${name}`}
                          checked={form.namedOrgIds.includes(w.organizationId)}
                          onChange={(e) => toggle('namedOrgIds', w.organizationId, e.currentTarget.checked)}
                        />
                      </Table.Td>
                      <Table.Td>
                        <Switch
                          aria-label={`Hide ${name} from the website`}
                          checked={form.hiddenOrgIds.includes(w.organizationId)}
                          onChange={(e) => toggle('hiddenOrgIds', w.organizationId, e.currentTarget.checked)}
                        />
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        ) : (
          <EmptyState
            icon={<IconTrophy size={28} />}
            title="No AI work in the last 30 days"
            hint="Businesses appear here as soon as their AI sends messages to customers."
          />
        )}
      </Card>

      <Group justify="flex-end">
        <Button variant="default" disabled={!dirty} onClick={() => setForm(s)}>
          Undo changes
        </Button>
        <Button disabled={!dirty || !valid} loading={save.isPending} onClick={() => save.mutate(form)}>
          Save
        </Button>
      </Group>
    </Stack>
  );
}
