'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Button, Card, Group, ScrollArea, Stack, Table, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconRefresh } from '@tabler/icons-react';
import api from '@/utils/api';
import { ConfirmModal, ErrorBlock, LoadingBlock } from '../components/ui';
import { dateTime, fromNow } from '../components/format';

type Rates = Record<string, number>;
type PriceRow = {
  key: string;
  vendor: string;
  model: string;
  kind: string;
  status: string;
  ourPrice: Rates;
  livePrice: Rates | null;
  billedPrice: Rates;
  source: string | null;
  sourceModel: string | null;
  fetchedAt: string | null;
  approvedAt: string | null;
  lastVerifiedAt: string | null;
  driftPct: number | null;
  needsCheck: boolean;
};
type ManualRow = {
  key: string;
  vendor: string;
  label: string;
  where: string;
  pricePage: string;
  lastVerifiedAt: string | null;
  note: string | null;
  priceApiAt: string | null;
  balanceCheckAt: string | null;
  stale: boolean;
};
type RunResult = { ok: boolean; at: string; models?: number; error?: string; skipped?: string };
type Snapshot = {
  day: string;
  takenAt: string;
  windowFrom: string | null;
  windowTo: string | null;
  status: string;
  driftPct: number | null;
  factor: number | null;
  vendorUsd: number | null;
  vendorUnits: number | null;
  vendorUnit: string | null;
  expectedUnits: number | null;
  loggedUsd: number;
  loggedCalls: number;
  balance: number | null;
  balanceUnit: string | null;
  implied: Rates | null;
  alertedAt: string | null;
};
type AccountRow = {
  vendor: string;
  label: string;
  method: string;
  priceApi: RunResult | null;
  verifiedApi: boolean;
  lastRun: RunResult | null;
  latest: Snapshot | null;
  history: Array<{ day: string; status: string; driftPct: number | null }>;
};
type SourceResult = { ok: boolean; models: number; error?: string; at: string };
type VendorPriceView = {
  policy: { lowerTolerance: number; maxRatio: number; manualMaxAgeDays: number };
  reconcilePolicy: { threshold: number; minUsd: number };
  sync: {
    lastRunAt?: string;
    lastOkAt?: string;
    sources?: Record<string, SourceResult>;
    vendorApis?: Record<string, RunResult>;
    accounts?: Record<string, RunResult>;
  };
  cache: { entries: number; loadedAt: string | null };
  prices: PriceRow[];
  manual: ManualRow[];
  accounts: AccountRow[];
  summary: {
    models: number;
    raised: number;
    pendingReview: number;
    rejected: number;
    notInFeed: number;
    staleChecks: number;
    fromVendorApi: number;
    realCostHigher: number;
  };
};

const QK = ['admin-ai-platform-vendor-prices'];

const STATUS: Record<string, { label: string; color: string; hint: string }> = {
  same: { label: 'Same', color: 'gray', hint: 'The feed has our price.' },
  raised: { label: 'Raised', color: 'caution', hint: 'The vendor price went up: billed at the new price.' },
  lowered: { label: 'Lowered', color: 'success', hint: 'A small cut (or an approved one): billed at the new price.' },
  pending_lower: { label: 'Needs review', color: 'info', hint: 'A bigger cut: still billed at our price until you approve it.' },
  rejected: { label: 'Rejected', color: 'danger', hint: 'The feed price is too far from ours to trust: ignored.' },
  not_in_feed: { label: 'Not in feed', color: 'gray', hint: 'No feed lists this model: check its price by hand.' },
};

const SOURCE: Record<string, string> = {
  litellm: 'LiteLLM feed',
  openrouter: 'OpenRouter feed',
  vendor_api: 'vendor API',
  manual: 'by hand',
};

const CHECK: Record<string, { label: string; color: string; hint: string }> = {
  ok: { label: 'Matches', color: 'success', hint: 'The vendor charged what our logs say, within the threshold.' },
  higher: { label: 'Real cost higher', color: 'danger', hint: 'The vendor charged more than our logs: our price is too low.' },
  lower: { label: 'Lower', color: 'info', hint: 'The vendor charged less than our logs: we charge a little more than it costs.' },
  untracked: { label: 'Spend not logged', color: 'danger', hint: 'The vendor charged us for work our logs do not have.' },
  baseline: { label: 'First reading', color: 'gray', hint: 'The next reading is compared with this one.' },
  topup: { label: 'Top-up / reset', color: 'gray', hint: 'The balance went up or the period reset: no comparison this time.' },
  no_usage: { label: 'Too little use', color: 'gray', hint: 'Too little spend to compare.' },
  error: { label: 'Error', color: 'danger', hint: 'The vendor answer could not be read.' },
};

const pct = (n: number | null) => (n === null ? '-' : `${n > 0 ? '+' : ''}${n}%`);
const money = (n: number | null) => (n === null ? '-' : `$${Math.round(n * 100) / 100}`);
const runText = (r: RunResult | null | undefined) =>
  !r ? 'not run yet' : r.skipped ? r.skipped : r.ok ? `fetched ${fromNow(r.at)}` : `failed ${fromNow(r.at)} (${r.error ?? 'error'})`;

const FIELD: Record<string, string> = {
  input: 'in',
  output: 'out',
  cached: 'cache',
  text: 'text',
  image: 'image',
  audio: 'audio',
  video: 'video',
  usdPerSecond: '/s',
  usdPerCall: '/call',
  usdPer1kChars: '/1k chars',
};

function RatesText({ rates, base }: { rates: Rates | null; base?: Rates }) {
  if (!rates || !Object.keys(rates).length) return <Text size="sm" c="dimmed">-</Text>;
  return (
    <Stack gap={0}>
      {Object.keys(rates)
        .sort()
        .map((k) => {
          const diff = base && typeof base[k] === 'number' && Math.abs(base[k] - rates[k]) > Math.abs(base[k]) * 1e-9;
          return (
            <Text key={k} size="xs" fw={diff ? 600 : undefined} style={{ whiteSpace: 'nowrap' }}>
              {FIELD[k] ?? k} ${rates[k]}
            </Text>
          );
        })}
    </Stack>
  );
}

/** System Console → AI platform → Vendor prices: live feed prices next to ours, and what is billed. */
export function VendorPricesTab() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: QK, queryFn: () => api.get<VendorPriceView>('/admin/ai-platform/vendor-prices') });
  const [ask, setAsk] = useState<{ key: string; action: 'approve' | 'clear_approval' | 'verified'; title: string } | null>(null);
  const [note, setNote] = useState('');
  const onError = (title: string) => (e: Error) => notifications.show({ color: 'danger', title, message: e.message });
  const refresh = useMutation({
    mutationFn: () => api.post<{ ok: boolean; changed: number; realCostHigher?: number }>('/admin/ai-platform/vendor-prices/refresh', {}),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: QK });
      const higher = res.realCostHigher ? ` ${res.realCostHigher} vendor(s) cost more than we charge.` : '';
      notifications.show({
        color: res.ok ? (higher ? 'caution' : 'success') : 'danger',
        title: res.ok ? 'Prices fetched' : 'No price feed or vendor API answered',
        message: res.ok ? `${res.changed} new change(s).${higher}` : `Our prices stay as they are. Try again later.${higher}`,
      });
    },
    onError: onError('Could not fetch prices'),
  });
  const review = useMutation({
    mutationFn: (body: { key: string; action: string; note?: string }) => api.post<VendorPriceView>('/admin/ai-platform/vendor-prices/review', body),
    onSuccess: (res) => {
      qc.setQueryData(QK, res);
      setAsk(null);
      setNote('');
    },
    onError: onError('Could not save'),
  });

  if (isLoading) return <LoadingBlock />;
  if (error || !data) return <ErrorBlock error={error} onRetry={() => refetch()} />;
  const s = data.summary;
  const sources = Object.entries(data.sync.sources ?? {});

  return (
    <Stack gap="lg">
      <Card padding="lg">
        <Group justify="space-between" align="flex-start">
          <Stack gap={4}>
            <Text fw={600}>Vendor prices</Text>
            <Text size="sm" c="dimmed" maw={760}>
              Once a day the price feeds (LiteLLM price list, OpenRouter) are read for every model used in the last 60 days, and
              the fal.ai and ElevenLabs price APIs for their models. A
              higher price is billed at once. A cut of more than {Math.round(data.policy.lowerTolerance * 100)}% waits for your
              review. A price more than {data.policy.maxRatio}x off is ignored. Vendors with no feed need a check every{' '}
              {data.policy.manualMaxAgeDays} days.
            </Text>
            <Text size="xs" c="dimmed">
              Last good fetch: {data.sync.lastOkAt ? `${dateTime(data.sync.lastOkAt)} (${fromNow(data.sync.lastOkAt)})` : 'never'}
              {sources.map(([name, r]) => ` · ${name}: ${r.ok ? `${r.models} models` : `failed (${r.error ?? 'error'})`}`).join('')}
              {Object.entries(data.sync.vendorApis ?? {})
                .map(([name, r]) => ` · ${name} price API: ${r.ok ? `${r.models ?? 0} models` : runText(r)}`)
                .join('')}
            </Text>
          </Stack>
          <Button leftSection={<IconRefresh size={16} />} loading={refresh.isPending} onClick={() => refresh.mutate()}>
            Fetch prices now
          </Button>
        </Group>
        <Group gap="xs" mt="sm">
          <Badge variant="light">{s.models} models</Badge>
          {s.raised > 0 && <Badge color="caution" variant="light">{s.raised} raised</Badge>}
          {s.pendingReview > 0 && <Badge color="info" variant="light">{s.pendingReview} to review</Badge>}
          {s.rejected > 0 && <Badge color="danger" variant="light">{s.rejected} rejected</Badge>}
          {s.staleChecks > 0 && <Badge color="caution" variant="light">{s.staleChecks} prices to check by hand</Badge>}
          {s.fromVendorApi > 0 && <Badge color="gray" variant="light">{s.fromVendorApi} from vendor APIs</Badge>}
          {s.realCostHigher > 0 && <Badge color="danger" variant="light">{s.realCostHigher} vendors cost more than we charge</Badge>}
        </Group>
      </Card>

      {s.realCostHigher > 0 && (
        <Alert color="danger" icon={<IconAlertTriangle size={18} />}>
          A vendor charged us more than our usage logs say we spent there. Its price probably went up: check its price page and
          correct our price in the Credits tab. See Balance checks below.
        </Alert>
      )}

      {s.pendingReview > 0 && (
        <Alert color="info" icon={<IconAlertTriangle size={18} />}>
          Some vendors lowered a price. We still bill our price for them until you approve the new one.
        </Alert>
      )}

      <Card padding="lg">
        <Text fw={600} mb="xs">Models (US$ per 1M tokens, or per second / per call)</Text>
        {data.prices.length === 0 ? (
          <Text size="sm" c="dimmed">No prices fetched yet. Press &quot;Fetch prices now&quot;.</Text>
        ) : (
          <ScrollArea>
            <Table striped verticalSpacing="xs" miw={900}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Model</Table.Th>
                  <Table.Th>Our price</Table.Th>
                  <Table.Th>Live price</Table.Th>
                  <Table.Th>Billed now</Table.Th>
                  <Table.Th>Drift</Table.Th>
                  <Table.Th>Source</Table.Th>
                  <Table.Th>Fetched</Table.Th>
                  <Table.Th>Status</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.prices.map((p) => {
                  const st = STATUS[p.status] ?? { label: p.status, color: 'gray', hint: '' };
                  return (
                    <Table.Tr key={p.key}>
                      <Table.Td>
                        <Text size="sm" fw={500}>{p.model}</Text>
                        <Text size="xs" c="dimmed">{p.vendor} · {p.kind}</Text>
                      </Table.Td>
                      <Table.Td><RatesText rates={p.ourPrice} /></Table.Td>
                      <Table.Td><RatesText rates={p.livePrice} base={p.ourPrice} /></Table.Td>
                      <Table.Td><RatesText rates={p.billedPrice} base={p.ourPrice} /></Table.Td>
                      <Table.Td>
                        <Text size="xs" c={p.driftPct !== null && p.driftPct > 0 ? 'caution' : undefined}>{pct(p.driftPct)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{p.source ? (SOURCE[p.source] ?? p.source) : '-'}</Text>
                        {p.sourceModel && <Text size="xs" c="dimmed">{p.sourceModel}</Text>}
                      </Table.Td>
                      <Table.Td><Text size="xs">{p.fetchedAt ? fromNow(p.fetchedAt) : '-'}</Text></Table.Td>
                      <Table.Td>
                        <Badge color={st.color} variant="light" title={st.hint}>{st.label}</Badge>
                        {p.approvedAt && <Text size="xs" c="dimmed">approved {fromNow(p.approvedAt)}</Text>}
                        {p.status === 'not_in_feed' && (
                          <Text size="xs" c={p.needsCheck ? 'caution' : 'dimmed'}>
                            {p.lastVerifiedAt ? `checked ${fromNow(p.lastVerifiedAt)}` : 'never checked'}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {p.status === 'pending_lower' && (
                          <Button size="xs" variant="light" onClick={() => setAsk({ key: p.key, action: 'approve', title: `Bill ${p.model} at the lower live price?` })}>
                            Approve
                          </Button>
                        )}
                        {p.approvedAt && (
                          <Button size="xs" variant="subtle" onClick={() => setAsk({ key: p.key, action: 'clear_approval', title: `Go back to our price for ${p.model}?` })}>
                            Undo approval
                          </Button>
                        )}
                        {p.status === 'not_in_feed' && (
                          <Button size="xs" variant="subtle" onClick={() => setAsk({ key: p.key, action: 'verified', title: `Price of ${p.model} checked today?` })}>
                            Mark checked
                          </Button>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Card>

      <Card padding="lg">
        <Text fw={600}>Vendors without a price feed</Text>
        <Text size="sm" c="dimmed" mb="xs">
          Check the price page, correct our price in the Credits tab (voice / video price table) if it changed, then mark it checked.
          A vendor whose own price API answers needs no check by hand. HeyGen and Google Flow run on the customer&apos;s own account,
          and WhatsApp templates are billed to the customer&apos;s own WhatsApp account.
        </Text>
        <ScrollArea>
          <Table verticalSpacing="xs" miw={700}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Vendor</Table.Th>
                <Table.Th>Our price lives in</Table.Th>
                <Table.Th>Watched by</Table.Th>
                <Table.Th>Last checked</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.manual.map((m) => (
                <Table.Tr key={m.key}>
                  <Table.Td>
                    <Anchor href={m.pricePage} target="_blank" rel="noreferrer" size="sm">{m.label}</Anchor>
                    {m.note && <Text size="xs" c="dimmed">{m.note}</Text>}
                  </Table.Td>
                  <Table.Td><Text size="xs">{m.where}</Text></Table.Td>
                  <Table.Td>
                    {m.priceApiAt && <Text size="xs">vendor API, {fromNow(m.priceApiAt)}</Text>}
                    {m.balanceCheckAt && <Text size="xs">balance check, {fromNow(m.balanceCheckAt)}</Text>}
                    {!m.priceApiAt && !m.balanceCheckAt && <Text size="xs" c="dimmed">check by hand</Text>}
                  </Table.Td>
                  <Table.Td>
                    <Badge color={m.stale ? 'caution' : 'success'} variant="light">
                      {m.lastVerifiedAt ? fromNow(m.lastVerifiedAt) : 'Never'}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Button size="xs" variant="subtle" onClick={() => setAsk({ key: m.key, action: 'verified', title: `${m.label}: price checked today?` })}>
                      Mark checked
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Card>

      <Card padding="lg">
        <Text fw={600}>Balance checks</Text>
        <Text size="sm" c="dimmed" mb="xs" maw={760}>
          Once a day each vendor&apos;s balance or usage is read with our platform key and compared with what our usage logs say we
          spent there in the same period. A vendor that charged more than {Math.round(data.reconcilePolicy.threshold * 100)}% above
          our logs means its price went up (or we use it without logging): super admins get an alert. Vendors without a platform key
          are skipped.
        </Text>
        <ScrollArea>
          <Table verticalSpacing="xs" miw={900}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Vendor</Table.Th>
                <Table.Th>Period</Table.Th>
                <Table.Th>Vendor charged</Table.Th>
                <Table.Th>Our logs</Table.Th>
                <Table.Th>Drift</Table.Th>
                <Table.Th>Balance</Table.Th>
                <Table.Th>Last fetched</Table.Th>
                <Table.Th>Result</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.accounts.map((a) => {
                const l = a.latest;
                const st = l ? (CHECK[l.status] ?? { label: l.status, color: 'gray', hint: '' }) : null;
                const implied = l?.implied ? Object.fromEntries(Object.entries(l.implied).filter(([k]) => k !== 'factor')) : null;
                return (
                  <Table.Tr key={a.vendor}>
                    <Table.Td>
                      <Text size="sm" fw={500}>{a.label}</Text>
                      <Text size="xs" c="dimmed" maw={260}>{a.method}</Text>
                      {!a.verifiedApi && <Text size="xs" c="dimmed">Built from public docs; not yet seen answering with our key</Text>}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{l?.windowFrom ? `${dateTime(l.windowFrom)} to ${dateTime(l.windowTo ?? l.takenAt)}` : '-'}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">
                        {l && l.vendorUsd !== null
                          ? money(l.vendorUsd)
                          : l && l.vendorUnits !== null
                            ? `${l.vendorUnits} ${l.vendorUnit ?? ''}`
                            : '-'}
                      </Text>
                      {l && l.expectedUnits !== null && (
                        <Text size="xs" c="dimmed">expected {l.expectedUnits} {l.vendorUnit ?? ''}</Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{l ? money(l.loggedUsd) : '-'}</Text>
                      {l && <Text size="xs" c="dimmed">{l.loggedCalls} calls</Text>}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={l?.status === 'higher' ? 600 : undefined} c={l?.status === 'higher' ? 'danger' : undefined}>
                        {pct(l?.driftPct ?? null)}
                      </Text>
                      {implied && Object.keys(implied).length > 0 && <RatesText rates={implied} />}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{l && l.balance !== null ? `${l.balance} ${l.balanceUnit ?? ''}` : '-'}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{runText(a.lastRun)}</Text>
                      {a.priceApi && <Text size="xs" c="dimmed">price API: {runText(a.priceApi)}</Text>}
                    </Table.Td>
                    <Table.Td>
                      {st ? (
                        <Badge color={st.color} variant="light" title={st.hint}>{st.label}</Badge>
                      ) : (
                        <Text size="xs" c="dimmed">no reading yet</Text>
                      )}
                      {a.history.length > 1 && (
                        <Text size="xs" c="dimmed">
                          {a.history
                            .slice(1, 6)
                            .map((h) => `${h.day.slice(5)} ${pct(h.driftPct)}`)
                            .join(' · ')}
                        </Text>
                      )}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Card>

      <ConfirmModal
        opened={ask !== null}
        onClose={() => setAsk(null)}
        title={ask?.title ?? ''}
        confirmLabel={ask?.action === 'approve' ? 'Approve' : ask?.action === 'clear_approval' ? 'Undo approval' : 'Mark checked'}
        loading={review.isPending}
        onConfirm={() => ask && review.mutate({ key: ask.key, action: ask.action, note: note.trim() || undefined })}
      >
        <Stack gap="xs">
          <Text size="sm">
            {ask?.action === 'approve'
              ? 'Credits for this model are computed from the lower price from now on.'
              : ask?.action === 'clear_approval'
                ? 'Credits for this model go back to our price.'
                : 'Only mark it checked after our price matches the vendor price page.'}
          </Text>
          {ask?.action === 'verified' && (
            <TextInput label="Note (optional)" placeholder="What the price page says" value={note} onChange={(e) => setNote(e.currentTarget.value)} />
          )}
        </Stack>
      </ConfirmModal>
    </Stack>
  );
}
