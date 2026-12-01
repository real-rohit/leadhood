'use client';

/**
 * System Console → AI platform → Studio tiers (PRD v2.1 FR-21, Super Admin only; the API answers
 * 403 to anyone else even with the URL). Tier editor (ordered engines, credits per 5-second clip,
 * plans, on/off), provider accounts, fallback rate per provider (FR-22) and Studio usage per org
 * (credits charged vs provider cost, margin). Provider names are fine here: customers never see
 * this page. 1 credit = ₹ (1 ÷ credits per rupee).
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  MultiSelect,
  NumberInput,
  ScrollArea,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowDown, IconArrowUp, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import { ErrorBlock, LoadingBlock } from '../components/ui';

interface Engine {
  provider: string;
  model: string;
  enabled: boolean;
}
interface Tier {
  id: 'smart_mix' | 'budget' | 'good' | 'best';
  enabled: boolean;
  creditsPer5s: number;
  plans: string[];
  engines: Engine[];
}
interface TiersView {
  tiers: Tier[];
  engines: Array<{ provider: string; providerLabel: string; model: string; label: string; usdPerSecond: number }>;
  accounts: Array<{ id: string; label: string; available: boolean; reason: string | null }>;
  rupeePerCredit: number;
  usdInr: number;
  fallbackRates: Array<{ provider: string; attempts: number; failures: number; fallbackRate: number }>;
  usage: Array<{
    organizationId: string;
    name: string | null;
    clips: number;
    credits: number;
    costUsd: number;
    chargedInr: number;
    costInr: number;
    marginInr: number;
    marginPct: number | null;
  }>;
}

const TIER_NAMES: Record<Tier['id'], string> = {
  smart_mix: 'Smart Mix',
  budget: 'Low price (Kam daam)',
  good: 'Good quality (Achhi quality)',
  best: 'Best quality',
};
const PLANS = ['trial', 'starter', 'growth', 'business', 'custom'];
const KEY = ['admin-ai-platform', 'studio-tiers'];
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export function StudioTiersTab() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<TiersView>('/admin/ai-platform/studio-tiers'),
  });
  const [draft, setDraft] = useState<Tier[] | null>(null);
  useEffect(() => {
    if (data && !draft) setDraft(data.tiers);
  }, [data, draft]);
  const save = useMutation({
    mutationFn: (tiers: Tier[]) => api.put<TiersView>('/admin/ai-platform/studio-tiers', { tiers }),
    onSuccess: (res) => {
      qc.setQueryData(KEY, res);
      setDraft(res.tiers);
      notifications.show({ color: 'teal', message: 'Studio tiers saved' });
    },
    onError: (e: Error) => notifications.show({ color: 'red', message: e.message }),
  });

  if (isLoading) return <LoadingBlock />;
  if (isError || !data) return <ErrorBlock error={error as Error} />;
  const tiers = draft ?? data.tiers;
  const engineLabel = (e: Pick<Engine, 'provider' | 'model'>) => {
    const spec = data.engines.find((x) => x.provider === e.provider && x.model === e.model);
    return spec ? `${spec.providerLabel} · ${spec.label}` : `${e.provider} · ${e.model}`;
  };
  const change = (id: Tier['id'], patch: Partial<Tier>) =>
    setDraft(tiers.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const moveEngine = (t: Tier, i: number, dir: -1 | 1) => {
    const list = [...t.engines];
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    change(t.id, { engines: list });
  };
  const dirty = JSON.stringify(tiers) !== JSON.stringify(data.tiers);

  return (
    <Stack gap="md">
      <Card withBorder>
        <Group justify="space-between" mb="xs">
          <div>
            <Title order={4}>Quality tiers</Title>
            <Text size="sm" c="dimmed">
              Customers pick a tier, never a provider. A clip runs on the first enabled, healthy engine; on a
              failure, offline engine or refused prompt the next engine of the same tier is tried (at most 2
              fallbacks). The customer pays the tier price. 1 credit = {inr(data.rupeePerCredit)}.
            </Text>
          </div>
          <Group gap="xs">
            <Button variant="default" disabled={!dirty} onClick={() => setDraft(data.tiers)}>
              Undo
            </Button>
            <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(tiers)}>
              Save tiers
            </Button>
          </Group>
        </Group>
        <Stack gap="sm">
          {tiers.map((t) => (
            <Card key={t.id} withBorder padding="sm">
              <Group justify="space-between" align="flex-start" wrap="wrap">
                <Group gap="sm">
                  <Switch checked={t.enabled} onChange={(e) => change(t.id, { enabled: e.currentTarget.checked })} />
                  <Text fw={700}>{TIER_NAMES[t.id]}</Text>
                  <Badge variant="light">{t.id}</Badge>
                </Group>
                <Group gap="sm" align="flex-end">
                  <NumberInput
                    label="Credits per 5-sec clip"
                    w={170}
                    min={0}
                    max={100000}
                    value={t.creditsPer5s}
                    onChange={(v) => change(t.id, { creditsPer5s: Number(v) || 0 })}
                    description={inr(t.creditsPer5s * data.rupeePerCredit)}
                  />
                  <MultiSelect
                    label="Plans that see it (empty = all)"
                    w={260}
                    data={PLANS}
                    value={t.plans}
                    onChange={(plans) => change(t.id, { plans })}
                    clearable
                  />
                </Group>
              </Group>
              <Table mt="xs" verticalSpacing={4}>
                <Table.Tbody>
                  {t.engines.map((e, i) => (
                    <Table.Tr key={`${e.provider}|${e.model}`}>
                      <Table.Td w={30}>
                        <Text size="xs" c="dimmed">
                          {i + 1}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{engineLabel(e)}</Text>
                      </Table.Td>
                      <Table.Td w={90}>
                        <Switch
                          size="xs"
                          checked={e.enabled}
                          onChange={(ev) =>
                            change(t.id, {
                              engines: t.engines.map((x, k) => (k === i ? { ...x, enabled: ev.currentTarget.checked } : x)),
                            })
                          }
                        />
                      </Table.Td>
                      <Table.Td w={110}>
                        <Group gap={2}>
                          <ActionIcon variant="subtle" aria-label="Move up" onClick={() => moveEngine(t, i, -1)}>
                            <IconArrowUp size={14} />
                          </ActionIcon>
                          <ActionIcon variant="subtle" aria-label="Move down" onClick={() => moveEngine(t, i, 1)}>
                            <IconArrowDown size={14} />
                          </ActionIcon>
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            aria-label="Remove"
                            onClick={() => change(t.id, { engines: t.engines.filter((_, k) => k !== i) })}
                          >
                            <IconTrash size={14} />
                          </ActionIcon>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              <Select
                mt="xs"
                size="xs"
                w={420}
                placeholder="Add an engine"
                searchable
                value={null}
                data={data.engines
                  .filter((x) => !t.engines.some((e) => e.provider === x.provider && e.model === x.model))
                  .map((x) => ({
                    value: `${x.provider}|${x.model}`,
                    label: `${x.providerLabel} · ${x.label} ($${(x.usdPerSecond * 5).toFixed(2)} / 5 s)`,
                  }))}
                onChange={(v) => {
                  if (!v) return;
                  const [provider, ...rest] = v.split('|');
                  change(t.id, { engines: [...t.engines, { provider, model: rest.join('|'), enabled: true }] });
                }}
              />
            </Card>
          ))}
        </Stack>
      </Card>

      <Card withBorder>
        <Title order={4} mb="xs">
          Provider accounts
        </Title>
        <Text size="sm" c="dimmed" mb="xs">
          Keys and connections as your current organization sees them (platform keys apply to every org without its own).
        </Text>
        <Group gap="xs">
          {data.accounts.map((a) => (
            <Badge key={a.id} color={a.available ? 'teal' : 'gray'} variant="light" title={a.reason ?? ''}>
              {a.label}: {a.available ? 'ready' : 'not set up'}
            </Badge>
          ))}
        </Group>
      </Card>

      <Card withBorder>
        <Title order={4} mb="xs">
          Fallback rate per provider (last 30 days)
        </Title>
        {data.fallbackRates.length === 0 ? (
          <Text size="sm" c="dimmed">
            No tier clips yet.
          </Text>
        ) : (
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Provider</Table.Th>
                <Table.Th>Attempts</Table.Th>
                <Table.Th>Failed (fell back)</Table.Th>
                <Table.Th>Fallback rate</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.fallbackRates.map((r) => (
                <Table.Tr key={r.provider}>
                  <Table.Td>{data.accounts.find((a) => a.id === r.provider)?.label ?? r.provider}</Table.Td>
                  <Table.Td>{r.attempts}</Table.Td>
                  <Table.Td>{r.failures}</Table.Td>
                  <Table.Td>
                    <Badge color={r.fallbackRate > 0.2 ? 'red' : r.fallbackRate > 0.05 ? 'yellow' : 'teal'} variant="light">
                      {(r.fallbackRate * 100).toFixed(1)}%
                    </Badge>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Card>

      <Card withBorder>
        <Title order={4} mb="xs">
          Studio usage per organization (last 30 days)
        </Title>
        {data.usage.length === 0 ? (
          <Text size="sm" c="dimmed">
            No tier clips yet.
          </Text>
        ) : (
          <ScrollArea>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Organization</Table.Th>
                  <Table.Th>Clips</Table.Th>
                  <Table.Th>Credits charged</Table.Th>
                  <Table.Th>Charged</Table.Th>
                  <Table.Th>Provider cost</Table.Th>
                  <Table.Th>Margin</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.usage.map((o) => (
                  <Table.Tr key={o.organizationId}>
                    <Table.Td>{o.name ?? o.organizationId}</Table.Td>
                    <Table.Td>{o.clips}</Table.Td>
                    <Table.Td>{Math.round(o.credits).toLocaleString('en-IN')}</Table.Td>
                    <Table.Td>{inr(o.chargedInr)}</Table.Td>
                    <Table.Td>
                      {inr(o.costInr)} <Text span size="xs" c="dimmed">(${o.costUsd.toFixed(2)})</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text span c={o.marginInr < 0 ? 'red' : undefined}>
                        {inr(o.marginInr)}
                        {o.marginPct != null ? ` (${o.marginPct}%)` : ''}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Card>
    </Stack>
  );
}
