'use client';

import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  MultiSelect,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconArrowBackUp, IconCheck, IconPlayerPlay, IconSettings, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

/**
 * Package M4: the Meta engine owner page (third view of Meta ads). Today's money picture, what the
 * engine did and why (with undo), what it proposes (approve / reject), what it could not do, and its
 * settings (mode, daily ceiling, hands-off campaigns, kill switch, pause rules).
 */

type Mode = 'off' | 'propose' | 'apply';
type Settings = {
  mode: Mode;
  killSwitch: boolean;
  handsOffCampaignIds: string[];
  windowDays: number;
  minSpendForPause: number;
  minLeadsForPause: number;
  pauseCpqMultiple: number;
  learningDays: number;
  runHour: number;
  notifyOwner: boolean;
};
type Picture = {
  from: string;
  to: string;
  currency: string;
  spend: number;
  leads: number;
  qualified: number;
  visits: number;
  sales: number;
  saleValue: number;
  costPerLead: number | null;
  costPerQualified: number | null;
  costPerVisit: number | null;
  costPerSale: number | null;
  roas: number | null;
  days?: number;
  ledger: { sales: number; value: number; missingValue: number; otherCurrency: number } | null;
};
type Decision = {
  kind: 'pause' | 'raise_budget' | 'lower_budget' | 'refresh_creative';
  level: string;
  objectId: string;
  objectName: string;
  reason: string;
  before: Record<string, number | string | null>;
  after: Record<string, number | string | null>;
  evidence: Record<string, number | null>;
  outcome: 'apply' | 'propose' | 'skip';
  blockedBy: string | null;
  clamped: boolean;
  changeId?: string | null;
  error?: string | null;
};
type Run = {
  id: string;
  day: string;
  trigger: string;
  dryRun: boolean;
  mode: Mode;
  status: string;
  picture: { yesterday?: Picture; window?: Picture; dailyBudget?: { totalActive: number; ceiling: number | null } };
  decisions: Decision[];
  notes: Array<{ code: string; detail: string }>;
  applied: number;
  proposed: number;
  skipped: number;
  error: string | null;
  startedAt: string;
};
type Proposal = {
  id: string;
  kind: Decision['kind'];
  level: string;
  objectName: string | null;
  objectId: string;
  reason: string;
  evidence: Record<string, number | null>;
  proposed: Record<string, number | null>;
  blockedBy: string | null;
  canApprove: boolean;
  error: string | null;
};
type Change = {
  id: string;
  objectName: string | null;
  objectId: string;
  action: string;
  before: Record<string, any>;
  after: Record<string, any>;
  source: string;
  createdAt: string;
  undoneAt: string | null;
  canUndo: boolean;
};
type Report = {
  connected: boolean;
  currency: string;
  settings: Settings;
  dailyBudgetCeiling: number | null;
  caps: { maxChangePct: number; maxBudgetChangesPerDay: number };
  hardCaps: { maxChangePct: number; maxBudgetChangesPerDay: number; maxAutoChangesPerRun: number };
  canApply: boolean;
  latestRun: Run | null;
  latestRealRun: Run | null;
  proposals: Proposal[];
  changes: Change[];
};

const KIND: Record<string, AppKey> = {
  pause: 'webMetaEngine.kind.pause',
  raise_budget: 'webMetaEngine.kind.raise',
  lower_budget: 'webMetaEngine.kind.lower',
  refresh_creative: 'webMetaEngine.kind.refresh',
};
const REASON: Record<string, AppKey> = {
  no_leads: 'webMetaEngine.reason.noLeads',
  cost_per_order: 'webMetaEngine.reason.costPerOrder',
  cost_per_qualified: 'webMetaEngine.reason.costPerQualified',
  cost_per_lead: 'webMetaEngine.reason.costPerLead',
  roas: 'webMetaEngine.reason.roas',
  fatigue: 'webMetaEngine.reason.fatigue',
  frequency: 'webMetaEngine.reason.frequency',
  creative_verdict: 'webMetaEngine.reason.creative',
  high_cost_per_qualified: 'webMetaEngine.reason.highCpq',
};
const BLOCK: Record<string, AppKey> = {
  mode_propose: 'webMetaEngine.block.modePropose',
  kill_switch: 'webMetaEngine.block.killSwitch',
  no_ceiling: 'webMetaEngine.block.noCeiling',
  hands_off: 'webMetaEngine.block.handsOff',
  too_young: 'webMetaEngine.block.tooYoung',
  learning: 'webMetaEngine.block.learning',
  learning_limited: 'webMetaEngine.block.learningLimited',
  min_spend: 'webMetaEngine.block.minSpend',
  min_sample: 'webMetaEngine.block.minSample',
  cpq_not_far_above: 'webMetaEngine.block.cpqNotFar',
  no_account_average: 'webMetaEngine.block.noAverage',
  has_sales: 'webMetaEngine.block.hasSales',
  last_running_ad: 'webMetaEngine.block.lastAd',
  once_a_day: 'webMetaEngine.block.onceADay',
  above_ceiling: 'webMetaEngine.block.aboveCeiling',
  no_daily_budget: 'webMetaEngine.block.noBudget',
  needs_person: 'webMetaEngine.block.needsPerson',
  run_limit: 'webMetaEngine.block.runLimit',
};
const NOTE: Record<string, AppKey> = {
  kill_switch: 'webMetaEngine.note.killSwitch',
  no_ceiling: 'webMetaEngine.note.noCeiling',
  no_account_average: 'webMetaEngine.note.noAverage',
  not_connected: 'webMetaEngine.note.notConnected',
  capi_off: 'webMetaEngine.note.capiOff',
  dataset_not_ready: 'webMetaEngine.note.datasetNotReady',
  goal_proposals: 'webMetaEngine.note.goalProposals',
  audiences_off: 'webMetaEngine.note.audiencesOff',
  creative_unavailable: 'webMetaEngine.note.creativeUnavailable',
};
const ACTION: Record<string, AppKey> = {
  pause: 'webMetaEngine.action.pause',
  resume: 'webMetaEngine.action.resume',
  set_budget: 'webMetaEngine.action.budget',
  publish: 'webMetaEngine.action.publish',
  goal_copy: 'webMetaEngine.action.goalCopy',
  boost: 'webMetaEngine.action.boost',
};
const SOURCE: Record<string, AppKey> = {
  auto: 'webMetaEngine.source.auto',
  web: 'webMetaEngine.source.web',
  mcp: 'webMetaEngine.source.mcp',
};

export function MetaEngineSection({ organizationId, role }: { organizationId: string; role: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const base = `/organizations/${organizationId}/meta-ads/engine`;
  const canEdit = ['owner', 'admin', 'super_admin'].includes(role);
  const key = ['meta-engine', organizationId];
  const report = useQuery({ queryKey: key, queryFn: () => api.get<Report>(base), retry: false });
  const [span, setSpan] = useState<'yesterday' | 'window'>('yesterday');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const data = report.data;
  const cur = data?.currency ?? 'INR';
  const money = (v: number | null | undefined) =>
    v === null || v === undefined ? '–' : `${cur === 'INR' ? '₹' : `${cur} `}${Math.round(v).toLocaleString('en-IN')}`;
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  const fail = (e: any) => notifications.show({ color: 'danger', title: t('webMetaEngine.failed'), message: e?.message || t('app.unknown') });

  const act = async (id: string, fn: () => Promise<unknown>, done: AppKey) => {
    setBusy(id);
    try {
      await fn();
      notifications.show({ color: 'success', message: t(done) });
      refresh();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const run = (dryRun: boolean) =>
    act(dryRun ? 'dry' : 'run', () => api.post(`${base}/run`, { dryRun }), dryRun ? 'webMetaEngine.dryRunDone' : 'webMetaEngine.runDone');

  const change = (d: { before: Record<string, any>; after: Record<string, any>; kind?: string; action?: string }) => {
    if (d.after?.dailyBudget != null || d.before?.dailyBudget != null) return `${money(Number(d.before?.dailyBudget))} → ${money(Number(d.after?.dailyBudget))}`;
    if (d.after?.status) return `${d.before?.status ?? '–'} → ${d.after.status}`;
    return '–';
  };

  const run_ = data?.latestRun ?? null;
  const picture = run_?.picture?.[span] ?? null;
  const did = useMemo(() => (data?.latestRealRun?.decisions ?? []).filter((d) => d.outcome === 'apply'), [data?.latestRealRun]);
  const couldNot = useMemo(() => (run_?.decisions ?? []).filter((d) => d.outcome === 'skip'), [run_]);

  if (report.isLoading)
    return (
      <Paper withBorder p="xl" radius="md">
        <Group justify="center">
          <Loader size="sm" />
        </Group>
      </Paper>
    );
  if (report.error || !data)
    return (
      <Alert color="danger" icon={<IconAlertTriangle size={16} />} title={t('webMetaEngine.loadFailed')}>
        <Stack gap="xs" align="flex-start">
          <Text size="sm">{(report.error as any)?.message || t('app.unknown')}</Text>
          <Button size="xs" variant="light" onClick={refresh}>
            {t('webMetaEngine.retry')}
          </Button>
        </Stack>
      </Alert>
    );

  const s = data.settings;
  const modeColor = s.killSwitch ? 'danger' : s.mode === 'apply' ? 'success' : s.mode === 'propose' ? 'primary' : 'gray';
  const modeLabel = s.killSwitch ? t('webMetaEngine.mode.stopped') : t(`webMetaEngine.mode.${s.mode}` as AppKey);

  return (
    <Stack gap="md">
      <Paper withBorder p="lg" radius="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Stack gap={4} style={{ flex: 1, minWidth: 240 }}>
            <Group gap="xs">
              <Title order={4}>{t('webMetaEngine.title')}</Title>
              <Badge color={modeColor} variant="light">
                {modeLabel}
              </Badge>
            </Group>
            <Text size="sm" c="dimmed">
              {t('webMetaEngine.help')}
            </Text>
          </Stack>
          {canEdit && (
            <Group gap="xs">
              <Button size="xs" variant="default" loading={busy === 'dry'} disabled={!data.connected} onClick={() => run(true)}>
                {t('webMetaEngine.dryRun')}
              </Button>
              {s.mode !== 'off' && (
                <Button size="xs" variant="light" leftSection={<IconPlayerPlay size={14} />} loading={busy === 'run'} disabled={!data.connected} onClick={() => run(false)}>
                  {t('webMetaEngine.runNow')}
                </Button>
              )}
              <Button size="xs" variant="default" leftSection={<IconSettings size={14} />} disabled={!data.connected} onClick={() => setSettingsOpen(true)}>
                {t('webMetaEngine.settings')}
              </Button>
            </Group>
          )}
        </Group>
        <Stack gap="xs" mt="md">
          {!data.connected && <Alert color="warning">{t('webMetaEngine.notConnected')}</Alert>}
          {data.connected && s.mode === 'off' && <Alert color="neutral">{t('webMetaEngine.offInfo')}</Alert>}
          {s.killSwitch && <Alert color="danger">{t('webMetaEngine.killSwitchOn')}</Alert>}
          {s.mode === 'apply' && !s.killSwitch && data.dailyBudgetCeiling == null && <Alert color="warning">{t('webMetaEngine.noCeiling')}</Alert>}
          <Text size="xs" c="dimmed">
            {t('webMetaEngine.caps', {
              pct: data.caps.maxChangePct,
              perDay: data.caps.maxBudgetChangesPerDay,
              perRun: data.hardCaps.maxAutoChangesPerRun,
              ceiling: data.dailyBudgetCeiling == null ? t('webMetaEngine.notSet') : money(data.dailyBudgetCeiling),
            })}
          </Text>
        </Stack>
      </Paper>

      <Paper withBorder p="lg" radius="md">
        <Group justify="space-between" mb="sm" wrap="wrap">
          <Title order={5}>{t('webMetaEngine.picture')}</Title>
          <SegmentedControl
            size="xs"
            value={span}
            onChange={(v) => setSpan(v as 'yesterday' | 'window')}
            data={[
              { value: 'yesterday', label: t('webMetaEngine.yesterday') },
              { value: 'window', label: t('webMetaEngine.lastDays', { n: run_?.picture?.window?.days ?? s.windowDays }) },
            ]}
          />
        </Group>
        {!picture ? (
          <Text size="sm" c="dimmed">
            {t('webMetaEngine.noRunYet')}
          </Text>
        ) : (
          <Stack gap="xs">
            <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="sm">
              {[
                { label: t('webMetaEngine.spend'), value: money(picture.spend), sub: null },
                { label: t('webMetaEngine.leads'), value: picture.leads, sub: t('webMetaEngine.costEach', { v: money(picture.costPerLead) }) },
                { label: t('webMetaEngine.qualified'), value: picture.qualified, sub: t('webMetaEngine.costEach', { v: money(picture.costPerQualified) }) },
                { label: t('webMetaEngine.visits'), value: picture.visits, sub: t('webMetaEngine.costEach', { v: money(picture.costPerVisit) }) },
                { label: t('webMetaEngine.sales'), value: picture.sales, sub: t('webMetaEngine.costEach', { v: money(picture.costPerSale) }) },
                { label: t('webMetaEngine.saleValue'), value: money(picture.saleValue), sub: picture.roas != null ? t('webMetaEngine.roas', { v: picture.roas }) : null },
              ].map((c) => (
                <Paper key={c.label} withBorder p="sm" radius="sm">
                  <Text size="xs" c="dimmed">
                    {c.label}
                  </Text>
                  <Text fw={600} size="lg">
                    {c.value}
                  </Text>
                  {c.sub && (
                    <Text size="xs" c="dimmed">
                      {c.sub}
                    </Text>
                  )}
                </Paper>
              ))}
            </SimpleGrid>
            <Text size="xs" c="dimmed">
              {t('webMetaEngine.cohortNote')}
              {picture.ledger ? ` ${t('webMetaEngine.ledgerLine', { n: picture.ledger.sales, v: money(picture.ledger.value) })}` : ''}
            </Text>
            {run_ && (
              <Text size="xs" c="dimmed">
                {t('webMetaEngine.lastRun', { when: new Date(run_.startedAt).toLocaleString() })}
                {run_.dryRun ? ` · ${t('webMetaEngine.dryRunTag')}` : ''}
              </Text>
            )}
          </Stack>
        )}
      </Paper>

      <Paper withBorder p="lg" radius="md">
        <Title order={5} mb="sm">
          {t('webMetaEngine.waiting', { n: data.proposals.length })}
        </Title>
        {data.proposals.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webMetaEngine.noProposals')}
          </Text>
        ) : (
          <ScrollArea>
            <Table striped verticalSpacing="xs" miw={720}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webMetaEngine.col.what')}</Table.Th>
                  <Table.Th>{t('webMetaEngine.col.why')}</Table.Th>
                  <Table.Th>{t('webMetaEngine.col.numbers')}</Table.Th>
                  <Table.Th>{t('webMetaEngine.col.change')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.proposals.map((p) => (
                  <Table.Tr key={p.id}>
                    <Table.Td>
                      <Text size="sm" fw={500}>
                        {KIND[p.kind] ? t(KIND[p.kind]) : p.kind}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {p.objectName || p.objectId}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{REASON[p.reason] ? t(REASON[p.reason]) : p.reason}</Text>
                      {p.blockedBy && BLOCK[p.blockedBy] && (
                        <Text size="xs" c="dimmed">
                          {t('webMetaEngine.notByItself', { why: t(BLOCK[p.blockedBy]) })}
                        </Text>
                      )}
                      {p.error && (
                        <Text size="xs" c="danger">
                          {p.error}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{t('webMetaEngine.evidence', { spend: money(p.evidence.spend), leads: p.evidence.leads ?? 0, q: p.evidence.qualified ?? 0, s: p.evidence.sales ?? p.evidence.orders ?? 0 })}</Text>
                      <Text size="xs" c="dimmed">
                        {t('webMetaEngine.cpqVsAccount', { v: money(p.evidence.costPerQualified), a: money(p.evidence.accountCostPerQualified) })}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">
                        {p.kind === 'pause'
                          ? t('webMetaEngine.toPaused')
                          : p.kind === 'refresh_creative'
                            ? t('webMetaEngine.newCreative')
                            : `${money(p.proposed.currentDailyBudget)} → ${money(p.proposed.dailyBudget)}`}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {canEdit && (
                        <Group gap={4} wrap="nowrap">
                          {p.canApprove && (
                            <Button
                              size="xs"
                              leftSection={<IconCheck size={14} />}
                              loading={busy === p.id}
                              onClick={() => act(p.id, () => api.post(`${base}/proposals/${p.id}/approve`, {}), 'webMetaEngine.approved')}
                            >
                              {t('webMetaEngine.approve')}
                            </Button>
                          )}
                          <Button
                            size="xs"
                            variant="default"
                            leftSection={<IconX size={14} />}
                            disabled={busy === p.id}
                            onClick={() => act(p.id, () => api.post(`${base}/proposals/${p.id}/reject`, {}), 'webMetaEngine.rejected')}
                          >
                            {t('webMetaEngine.reject')}
                          </Button>
                        </Group>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Paper>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Paper withBorder p="lg" radius="md">
          <Title order={5} mb="sm">
            {t('webMetaEngine.did')}
          </Title>
          {did.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t('webMetaEngine.didNothing')}
            </Text>
          ) : (
            <Stack gap="xs">
              {did.map((d) => (
                <div key={`${d.objectId}:${d.kind}`}>
                  <Text size="sm" fw={500}>
                    {t(KIND[d.kind])}: {d.objectName}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {change(d)} · {REASON[d.reason] ? t(REASON[d.reason]) : d.reason}
                    {d.clamped ? ` · ${t('webMetaEngine.clamped')}` : ''}
                  </Text>
                </div>
              ))}
            </Stack>
          )}
        </Paper>
        <Paper withBorder p="lg" radius="md">
          <Title order={5} mb="sm">
            {t('webMetaEngine.couldNot')}
          </Title>
          {couldNot.length === 0 && !(run_?.notes ?? []).length ? (
            <Text size="sm" c="dimmed">
              {t('webMetaEngine.couldNotNone')}
            </Text>
          ) : (
            <Stack gap="xs">
              {(run_?.notes ?? []).map((n) => (
                <Text key={n.code} size="sm">
                  {NOTE[n.code] ? t(NOTE[n.code]) : n.detail}
                </Text>
              ))}
              {couldNot.map((d) => (
                <div key={`${d.objectId}:${d.kind}`}>
                  <Text size="sm" fw={500}>
                    {t(KIND[d.kind])}: {d.objectName}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {d.blockedBy && BLOCK[d.blockedBy] ? t(BLOCK[d.blockedBy]) : d.blockedBy}
                  </Text>
                </div>
              ))}
            </Stack>
          )}
        </Paper>
      </SimpleGrid>

      <Paper withBorder p="lg" radius="md">
        <Title order={5} mb="sm">
          {t('webMetaEngine.changes')}
        </Title>
        {data.changes.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webMetaEngine.noChanges')}
          </Text>
        ) : (
          <ScrollArea>
            <Table verticalSpacing="xs" miw={640}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webMetaEngine.col.when')}</Table.Th>
                  <Table.Th>{t('webMetaEngine.col.what')}</Table.Th>
                  <Table.Th>{t('webMetaEngine.col.change')}</Table.Th>
                  <Table.Th>{t('webMetaEngine.col.by')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.changes.map((c) => (
                  <Table.Tr key={c.id}>
                    <Table.Td>
                      <Text size="xs">{new Date(c.createdAt).toLocaleString()}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{ACTION[c.action] ? t(ACTION[c.action]) : c.action}</Text>
                      <Text size="xs" c="dimmed">
                        {c.objectName || c.objectId}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{change(c)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{SOURCE[c.source] ? t(SOURCE[c.source]) : c.source}</Text>
                    </Table.Td>
                    <Table.Td>
                      {c.undoneAt ? (
                        <Badge variant="light" color="gray">
                          {t('webMetaEngine.undone')}
                        </Badge>
                      ) : (
                        canEdit &&
                        c.canUndo && (
                          <Button
                            size="xs"
                            variant="default"
                            leftSection={<IconArrowBackUp size={14} />}
                            loading={busy === c.id}
                            onClick={() => act(c.id, () => api.post(`${base}/changes/${c.id}/undo`, {}), 'webMetaEngine.undoDone')}
                          >
                            {t('webMetaEngine.undo')}
                          </Button>
                        )
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Paper>

      {settingsOpen && (
        <EngineSettingsModal
          organizationId={organizationId}
          report={data}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => {
            setSettingsOpen(false);
            refresh();
          }}
        />
      )}
    </Stack>
  );
}

function EngineSettingsModal({ organizationId, report, onClose, onSaved }: { organizationId: string; report: Report; onClose: () => void; onSaved: () => void }) {
  const { t } = useT();
  const [form, setForm] = useState<Settings>(report.settings);
  const [ceiling, setCeiling] = useState<number | ''>(report.dailyBudgetCeiling ?? '');
  const campaigns = useQuery({
    queryKey: ['meta-manager-campaigns', organizationId, '7'],
    queryFn: () => api.get<{ campaigns: Array<{ id: string; name: string }> }>(`/organizations/${organizationId}/meta-ads/manager/campaigns?days=7`),
    retry: false,
  });
  const options = useMemo(() => {
    const known = (campaigns.data?.campaigns ?? []).map((c) => ({ value: c.id, label: c.name || c.id }));
    const extra = form.handsOffCampaignIds.filter((id) => !known.some((k) => k.value === id)).map((id) => ({ value: id, label: id }));
    return [...known, ...extra];
  }, [campaigns.data, form.handsOffCampaignIds]);
  const save = useMutation({
    mutationFn: () => api.patch(`/organizations/${organizationId}/meta-ads/engine/settings`, { ...form, dailyBudgetCeiling: ceiling === '' ? null : ceiling }),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webMetaEngine.settingsSaved') });
      onSaved();
    },
    onError: (e: any) => notifications.show({ color: 'danger', title: t('webMetaEngine.failed'), message: e?.message || t('app.unknown') }),
  });
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setForm((f) => ({ ...f, [k]: v }));
  const n = (v: string | number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

  return (
    <Modal opened onClose={onClose} title={t('webMetaEngine.settingsTitle')} size="lg">
      <Stack gap="md">
        <div>
          <Text size="sm" fw={500} mb={4}>
            {t('webMetaEngine.modeLabel')}
          </Text>
          <SegmentedControl
            fullWidth
            value={form.mode}
            onChange={(v) => set('mode', v as Mode)}
            data={[
              { value: 'off', label: t('webMetaEngine.mode.off') },
              { value: 'propose', label: t('webMetaEngine.mode.propose') },
              { value: 'apply', label: t('webMetaEngine.mode.apply') },
            ]}
          />
          <Text size="xs" c="dimmed" mt={4}>
            {t(`webMetaEngine.modeHelp.${form.mode}` as AppKey)}
          </Text>
        </div>
        <Switch
          color="danger"
          checked={form.killSwitch}
          onChange={(e) => set('killSwitch', e.currentTarget.checked)}
          label={t('webMetaEngine.killSwitch')}
          description={t('webMetaEngine.killSwitchHelp')}
        />
        <NumberInput
          label={t('webMetaEngine.ceiling')}
          description={t('webMetaEngine.ceilingHelp')}
          value={ceiling}
          onChange={(v) => setCeiling(typeof v === 'number' ? v : '')}
          min={100}
          thousandSeparator=","
        />
        <MultiSelect
          label={t('webMetaEngine.handsOff')}
          description={t('webMetaEngine.handsOffHelp')}
          data={options}
          value={form.handsOffCampaignIds}
          onChange={(v) => set('handsOffCampaignIds', v)}
          searchable
          clearable
          nothingFoundMessage={campaigns.isLoading ? t('webMetaEngine.loading') : t('webMetaEngine.noCampaigns')}
        />
        <Text size="sm" fw={500}>
          {t('webMetaEngine.pauseRules')}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <NumberInput label={t('webMetaEngine.minSpend')} value={form.minSpendForPause} min={100} thousandSeparator="," onChange={(v) => set('minSpendForPause', n(v, 1000))} />
          <NumberInput label={t('webMetaEngine.minLeads')} value={form.minLeadsForPause} min={3} max={1000} onChange={(v) => set('minLeadsForPause', n(v, 10))} />
          <NumberInput label={t('webMetaEngine.cpqMultiple')} value={form.pauseCpqMultiple} min={1.5} max={10} step={0.5} decimalScale={1} onChange={(v) => set('pauseCpqMultiple', n(v, 2.5))} />
          <NumberInput label={t('webMetaEngine.learningDays')} value={form.learningDays} min={3} max={30} onChange={(v) => set('learningDays', n(v, 7))} />
          <Select
            label={t('webMetaEngine.window')}
            value={String(form.windowDays)}
            onChange={(v) => set('windowDays', Number(v || 7))}
            data={[3, 7, 14, 30].map((d) => ({ value: String(d), label: t('webMetaEngine.lastDays', { n: d }) }))}
          />
          <NumberInput label={t('webMetaEngine.runHour')} value={form.runHour} min={0} max={23} onChange={(v) => set('runHour', n(v, 9))} />
        </SimpleGrid>
        <Switch checked={form.notifyOwner} onChange={(e) => set('notifyOwner', e.currentTarget.checked)} label={t('webMetaEngine.notify')} />
        <Text size="xs" c="dimmed">
          {t('webMetaEngine.hardCapsNote', { pct: report.hardCaps.maxChangePct, perRun: report.hardCaps.maxAutoChangesPerRun })}
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('webMetaEngine.cancel')}
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('webMetaEngine.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
