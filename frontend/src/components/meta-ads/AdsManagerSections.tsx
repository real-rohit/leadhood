'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { Fragment, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Accordion,
  ActionIcon,
  Alert,
  Badge,
  Button,
  Center,
  Divider,
  Group,
  Loader,
  Modal,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowBackUp,
  IconChevronDown,
  IconChevronRight,
  IconExternalLink,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlus,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { CampaignWizard, moneyText, type DraftView, type ManagerOptions } from './CampaignWizard';
import { GoalMigrationSection } from './MetaGoalPanels';

type OptionsView = ManagerOptions | { connected: false; reason: string };

type Metrics = {
  spend: number;
  leads: number;
  costPerLead: number | null;
  qualified: number;
  costPerQualified: number | null;
  orders: number;
  costPerOrder: number | null;
  revenue: number;
  roas: number | null;
};

type LiveRow = {
  id: string;
  name: string;
  status: string;
  effectiveStatus: string;
  dailyBudget: number | null;
  metrics: Metrics | null;
};
type LiveCampaign = LiveRow & { draftId: string | null; adsManagerUrl: string; adsets: LiveRow[] };
type CampaignsView = { connected: boolean; currency?: string; windowDays?: number; campaigns: LiveCampaign[] };

type OptimizerSettings = {
  enabled: boolean;
  autoApply: boolean;
  windowDays: number;
  minSpend: number;
  maxCostPerLead: number | null;
  maxCostPerQualified: number | null;
  maxCostPerOrder: number | null;
  minRoas: number | null;
  budgetRaisePct: number;
  maxDailyBudget: number | null;
  fatigueFrequency: number;
  /** M1 owner caps. */
  accountDailyBudgetCeiling: number | null;
  maxChangePct: number;
  maxBudgetChangesPerDay: number;
};
type Recommendation = {
  id: string;
  level: string;
  objectId: string;
  objectName: string | null;
  kind: 'pause' | 'raise_budget' | 'refresh_creative';
  detail: string;
  metrics: Partial<Metrics>;
  status: 'open' | 'applied' | 'dismissed';
  auto: boolean;
  canApply: boolean;
};
type RecommendationsView = {
  connected: boolean;
  settings: OptimizerSettings;
  currency: string;
  lastRunAt: string | null;
  lastError: string | null;
  recommendations: Recommendation[];
};
type Change = {
  id: string;
  level: string;
  objectId: string;
  objectName: string | null;
  action: 'pause' | 'resume' | 'set_budget' | 'publish' | 'goal_copy' | 'boost';
  before: { status?: string; dailyBudget?: number };
  after: { status?: string; dailyBudget?: number };
  source: 'web' | 'mcp' | 'auto';
  undoneAt: string | null;
  createdAt: string;
  canUndo: boolean;
};

const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '—';
const KIND_COLOR = { pause: 'danger', raise_budget: 'success', refresh_creative: 'warning' } as const;
const DRAFT_COLOR = { draft: 'neutral', created: 'info', published: 'success', failed: 'danger' } as const;

/** Ads → Ads manager: make campaigns, act on recommendations, watch and steer live campaigns. */
export function AdsManagerSections({ organizationId, role }: { organizationId: string; role: string }) {
  const { t } = useT();
  const base = `/organizations/${organizationId}/meta-ads/manager`;
  const canManage = ['owner', 'admin', 'super_admin'].includes(role);
  const options = useQuery({ queryKey: ['meta-manager-options', organizationId], queryFn: () => api.get<OptionsView>(`${base}/options`), retry: false });
  const [wizard, setWizard] = useState<{ draft: DraftView | null } | null>(null);

  if (options.isLoading) return <Center py="xl"><Loader /></Center>;
  if (options.isError) {
    return (
      <Alert color="danger" title={t('app.loadFailed')}>
        {(options.error as Error).message}
        <Button size="xs" variant="light" ml="sm" onClick={() => options.refetch()}>{t('app.retry')}</Button>
      </Alert>
    );
  }
  if (!options.data?.connected) {
    return (
      <Paper withBorder p="xl" radius="md">
        <Stack align="center" gap="sm">
          <Text ta="center">{t('webAdsManager.notConnected')}</Text>
          <Button component={Link} href="/dashboard/settings/meta-ads">{t('webAdsManager.openSettings')}</Button>
        </Stack>
      </Paper>
    );
  }
  const opts = options.data;
  return (
    <Stack gap="lg">
      {!canManage && <Alert color="neutral">{t('webAdsManager.ownerOnly')}</Alert>}
      {opts.adAccount.error && <Alert color="danger">{opts.adAccount.error}</Alert>}
      <DraftsSection base={base} organizationId={organizationId} canManage={canManage} onOpen={(draft) => setWizard({ draft })} />
      <RecommendationsSection base={base} organizationId={organizationId} canManage={canManage} onNewAd={() => setWizard({ draft: null })} />
      <GoalMigrationSection base={base} organizationId={organizationId} canManage={canManage} />
      <LiveCampaignsSection base={base} organizationId={organizationId} canManage={canManage} />
      <ChangeLogSection base={base} organizationId={organizationId} canManage={canManage} currency={opts.adAccount.currency} />
      {wizard && <CampaignWizard organizationId={organizationId} options={opts} draft={wizard.draft} canManage={canManage} onClose={() => setWizard(null)} />}
    </Stack>
  );
}

type SectionProps = { base: string; organizationId: string; canManage: boolean };

// ------------------------------------------------------------------------------ create campaign

function DraftsSection({ base, organizationId, canManage, onOpen }: SectionProps & { onOpen: (draft: DraftView | null) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const key = ['meta-manager-drafts', organizationId];
  const drafts = useQuery({ queryKey: key, queryFn: () => api.get<{ drafts: DraftView[] }>(`${base}/drafts`) });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`${base}/drafts/${id}`),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webAdsManager.deleted') });
      void qc.invalidateQueries({ queryKey: key });
    },
    onError,
  });
  const rows = drafts.data?.drafts ?? [];
  return (
    <Paper withBorder p="lg" radius="md">
      <Group justify="space-between" align="flex-start" mb="xs">
        <div>
          <Title order={4}>{t('webAdsManager.draftsTitle')}</Title>
          <Text size="sm" c="dimmed">{t('webAdsManager.draftsHelp')}</Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} disabled={!canManage} onClick={() => onOpen(null)}>{t('webAdsManager.createCampaign')}</Button>
      </Group>
      {drafts.isLoading ? (
        <Center py="md"><Loader size="sm" /></Center>
      ) : drafts.isError ? (
        <Alert color="danger" title={t('app.loadFailed')}>{(drafts.error as Error).message}</Alert>
      ) : rows.length === 0 ? (
        <Stack gap={2} py="md" align="center">
          <Text size="sm" fw={500}>{t('webAdsManager.noDrafts')}</Text>
          <Text size="sm" c="dimmed">{t('webAdsManager.noDraftsHelp')}</Text>
        </Stack>
      ) : (
        <Table.ScrollContainer minWidth={640}>
          <Table verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webAdsManager.colName')}</Table.Th>
                <Table.Th>{t('webAdsManager.colGoal')}</Table.Th>
                <Table.Th>{t('webAdsManager.colStatus')}</Table.Th>
                <Table.Th>{t('webAdsManager.colBudget')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((d) => {
                const editable = d.status === 'draft' || d.status === 'failed';
                return (
                  <Table.Tr key={d.id}>
                    <Table.Td>
                      <Text size="sm" fw={500}>{d.name}</Text>
                      {d.error && d.status === 'failed' && <Text size="xs" c="danger" lineClamp={2}>{d.error}</Text>}
                    </Table.Td>
                    <Table.Td><Text size="sm">{t(`webAdsManager.goal.${d.objective}`)}</Text></Table.Td>
                    <Table.Td>
                      <Group gap={6}>
                        <Badge variant="light" color={DRAFT_COLOR[d.status]}>{t(`webAdsManager.status.${d.status}`)}</Badge>
                        {editable && d.issues.length > 0 && <Badge variant="outline" color="warning">{t('webAdsManager.missing', { n: d.issues.length })}</Badge>}
                      </Group>
                    </Table.Td>
                    <Table.Td><Text size="sm">{t('webAdsManager.perDay', { amount: moneyText(d.budget.dailyBudget, d.currency) })}</Text></Table.Td>
                    <Table.Td>
                      <Group gap="xs" justify="flex-end" wrap="nowrap">
                        <Button size="xs" variant="light" onClick={() => onOpen(d)}>
                          {editable ? t('webAdsManager.continueDraft') : t('webAdsManager.review')}
                        </Button>
                        {d.meta.adsManagerUrl && (
                          <Tooltip label={t('webAdsManager.openInAdsManager')}>
                            <ActionIcon variant="subtle" component="a" href={d.meta.adsManagerUrl} target="_blank" rel="noreferrer" aria-label={t('webAdsManager.openInAdsManager')}>
                              <IconExternalLink size={16} />
                            </ActionIcon>
                          </Tooltip>
                        )}
                        {canManage && d.status !== 'published' && (
                          <Tooltip label={t('app.delete')}>
                            <ActionIcon
                              variant="subtle"
                              color="danger"
                              aria-label={t('app.delete')}
                              loading={remove.isPending && remove.variables === d.id}
                              onClick={() => void askConfirm(t('webAdsManager.deleteDraftConfirm', { name: d.name }), { danger: true }).then((ok) => ok && remove.mutate(d.id))}
                            >
                              <IconTrash size={16} />
                            </ActionIcon>
                          </Tooltip>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Paper>
  );
}

// ------------------------------------------------------------------------------ recommendations

function RecommendationsSection({ base, organizationId, canManage, onNewAd }: SectionProps & { onNewAd: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const key = ['meta-manager-recommendations', organizationId];
  const recs = useQuery({ queryKey: key, queryFn: () => api.get<RecommendationsView>(`${base}/recommendations`) });
  const set = (v: RecommendationsView) => qc.setQueryData(key, v);
  const after = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['meta-manager-changes', organizationId] });
    void qc.invalidateQueries({ queryKey: ['meta-manager-campaigns', organizationId] });
  };
  const refresh = useMutation({ mutationFn: () => api.post<RecommendationsView>(`${base}/recommendations/refresh`, {}), onSuccess: set, onError });
  const apply = useMutation({
    mutationFn: (id: string) => api.post(`${base}/recommendations/${id}/apply`, {}),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webAdsManager.applied') });
      after();
    },
    onError,
  });
  const dismiss = useMutation({
    mutationFn: (id: string) => api.post(`${base}/recommendations/${id}/dismiss`, {}),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webAdsManager.dismissedMsg') });
      after();
    },
    onError,
  });
  const save = useMutation({
    mutationFn: (patch: Partial<OptimizerSettings>) => api.patch<OptimizerSettings>(`${base}/optimizer`, patch),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webAdsManager.optSaved') });
      void qc.invalidateQueries({ queryKey: key });
    },
    onError,
  });

  const data = recs.data;
  const s = data?.settings;
  const cur = data?.currency ?? 'INR';
  const open = (data?.recommendations ?? []).filter((r) => r.status === 'open');
  const closed = (data?.recommendations ?? []).filter((r) => r.status !== 'open').slice(0, 5);
  const numOrNull = (v: string) => Number(v.replace(/[^\d.]/g, '')) || null;
  const limit = (
    label: string,
    field: 'maxCostPerLead' | 'maxCostPerQualified' | 'maxCostPerOrder' | 'maxDailyBudget' | 'minRoas' | 'accountDailyBudgetCeiling',
    value: number | null,
    description?: string,
  ) => (
    <NumberInput
      key={`${field}-${value ?? ''}`}
      label={label}
      description={description}
      min={0}
      disabled={!canManage}
      defaultValue={value ?? undefined}
      onBlur={(e) => {
        const next = numOrNull(e.currentTarget.value);
        if (next !== value) save.mutate({ [field]: next });
      }}
    />
  );
  const card = (r: Recommendation) => (
    <Paper key={r.id} withBorder p="sm" radius="md">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div style={{ minWidth: 0 }}>
          <Group gap={6} mb={2}>
            <Badge variant="light" color={KIND_COLOR[r.kind]}>{t(`webAdsManager.kind.${r.kind}`)}</Badge>
            {r.status === 'applied' && <Badge variant="outline" color="success">{t('webAdsManager.recApplied')}</Badge>}
            {r.status === 'dismissed' && <Badge variant="outline" color="neutral">{t('webAdsManager.recDismissed')}</Badge>}
            {r.auto && <Badge variant="outline" color="info">{t('webAdsManager.recAuto')}</Badge>}
            <Text size="sm" fw={600} lineClamp={1}>{r.objectName || r.objectId}</Text>
          </Group>
          <Text size="sm">{r.detail}</Text>
          <Text size="xs" c="dimmed">
            {t('webAdsManager.metrics', { spend: moneyText(r.metrics.spend ?? 0, cur), leads: r.metrics.leads ?? 0, qualified: r.metrics.qualified ?? 0, orders: r.metrics.orders ?? 0 })}
          </Text>
        </div>
        {r.status === 'open' && canManage && (
          <Group gap="xs" wrap="nowrap">
            {r.canApply ? (
              <Button size="xs" loading={apply.isPending && apply.variables === r.id} onClick={() => void askConfirm(t('webAdsManager.applyConfirm', { detail: r.detail })).then((ok) => ok && apply.mutate(r.id))}>
                {t('webAdsManager.apply')}
              </Button>
            ) : (
              <Button size="xs" variant="light" onClick={onNewAd}>{t('webAdsManager.makeNewAd')}</Button>
            )}
            <Button size="xs" variant="default" loading={dismiss.isPending && dismiss.variables === r.id} onClick={() => dismiss.mutate(r.id)}>
              {t('webAdsManager.dismiss')}
            </Button>
          </Group>
        )}
      </Group>
    </Paper>
  );

  return (
    <Paper withBorder p="lg" radius="md">
      <Group justify="space-between" align="flex-start" mb="xs">
        <div>
          <Title order={4}>{t('webAdsManager.recTitle')}</Title>
          <Text size="sm" c="dimmed">{t('webAdsManager.recHelp')}</Text>
        </div>
        <Stack gap={2} align="flex-end">
          <Button variant="light" leftSection={<IconRefresh size={16} />} loading={refresh.isPending} onClick={() => refresh.mutate()}>{t('webAdsManager.recRefresh')}</Button>
          <Text size="xs" c="dimmed">{data?.lastRunAt ? t('webAdsManager.recLastRun', { when: when(data.lastRunAt) }) : t('webAdsManager.recNever')}</Text>
        </Stack>
      </Group>
      {recs.isLoading ? (
        <Center py="md"><Loader size="sm" /></Center>
      ) : recs.isError ? (
        <Alert color="danger" title={t('app.loadFailed')}>{(recs.error as Error).message}</Alert>
      ) : (
        <Stack gap="sm">
          {data?.lastError && <Alert color="danger">{data.lastError}</Alert>}
          {open.length === 0 ? (
            <Stack gap={2} py="sm" align="center">
              <Text size="sm" fw={500}>{t('webAdsManager.recNone')}</Text>
              <Text size="sm" c="dimmed">{t('webAdsManager.recNoneHelp')}</Text>
            </Stack>
          ) : (
            open.map(card)
          )}
          {closed.map(card)}
          {s && (
            <Accordion variant="separated" radius="md">
              <Accordion.Item value="settings">
                <Accordion.Control>
                  <Group gap="xs">
                    <Text size="sm" fw={500}>{t('webAdsManager.optTitle')}</Text>
                    {s.autoApply && <Badge size="sm" variant="light" color="info">{t('webAdsManager.recAuto')}</Badge>}
                  </Group>
                </Accordion.Control>
                <Accordion.Panel>
                  <Stack gap="sm">
                    <Switch label={t('webAdsManager.optDaily')} disabled={!canManage} checked={s.enabled} onChange={(e) => save.mutate({ enabled: e.currentTarget.checked })} />
                    <Switch
                      label={t('webAdsManager.optAuto')}
                      description={t('webAdsManager.optAutoHelp')}
                      disabled={!canManage}
                      checked={s.autoApply}
                      onChange={async (e) => {
                        const on = e.currentTarget.checked;
                        if (!on || (await askConfirm(t('webAdsManager.optAutoConfirm')))) save.mutate(on ? { autoApply: true, enabled: true } : { autoApply: false });
                      }}
                    />
                    <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }}>
                      <Select
                        label={t('webAdsManager.optWindow')}
                        disabled={!canManage}
                        data={['3', '7', '14', '30'].map((v) => ({ value: v, label: t('webAdsManager.days', { n: v }) }))}
                        value={String(s.windowDays)}
                        onChange={(v) => v && save.mutate({ windowDays: Number(v) })}
                        allowDeselect={false}
                      />
                      <NumberInput
                        key={`minSpend-${s.minSpend}`}
                        label={t('webAdsManager.optMinSpend')}
                        min={0}
                        disabled={!canManage}
                        defaultValue={s.minSpend}
                        onBlur={(e) => {
                          const next = numOrNull(e.currentTarget.value) ?? 500;
                          if (next !== s.minSpend) save.mutate({ minSpend: next });
                        }}
                      />
                      {limit(t('webAdsManager.optMaxCpl'), 'maxCostPerLead', s.maxCostPerLead)}
                      {limit(t('webAdsManager.optMaxCpq'), 'maxCostPerQualified', s.maxCostPerQualified)}
                      {limit(t('webAdsManager.optMaxCpo'), 'maxCostPerOrder', s.maxCostPerOrder)}
                      {limit(t('webAdsManager.optMinRoas'), 'minRoas', s.minRoas)}
                      <NumberInput
                        key={`raise-${s.budgetRaisePct}`}
                        label={t('webAdsManager.optRaisePct')}
                        min={5}
                        max={100}
                        disabled={!canManage}
                        defaultValue={s.budgetRaisePct}
                        onBlur={(e) => {
                          const next = numOrNull(e.currentTarget.value) ?? 20;
                          if (next !== s.budgetRaisePct) save.mutate({ budgetRaisePct: next });
                        }}
                      />
                      {limit(t('webAdsManager.optMaxBudget'), 'maxDailyBudget', s.maxDailyBudget)}
                    </SimpleGrid>
                    <Text size="xs" c="dimmed">{t('webAdsManager.optLimitsHelp')}</Text>
                    <Divider label={t('webMetaGoals.capsTitle')} labelPosition="left" />
                    {s.accountDailyBudgetCeiling == null && <Alert color="warning" variant="light">{t('webMetaGoals.ceilingMissing')}</Alert>}
                    <SimpleGrid cols={{ base: 1, sm: 3 }}>
                      {limit(t('webMetaGoals.ceiling'), 'accountDailyBudgetCeiling', s.accountDailyBudgetCeiling, t('webMetaGoals.ceilingHelp'))}
                      <NumberInput
                        key={`maxChangePct-${s.maxChangePct}`}
                        label={t('webMetaGoals.maxChange')}
                        description={t('webMetaGoals.maxChangeHelp')}
                        min={1}
                        max={100}
                        disabled={!canManage}
                        defaultValue={s.maxChangePct}
                        onBlur={(e) => {
                          const next = numOrNull(e.currentTarget.value) ?? 20;
                          if (next !== s.maxChangePct) save.mutate({ maxChangePct: next });
                        }}
                      />
                      <NumberInput
                        key={`perDay-${s.maxBudgetChangesPerDay}`}
                        label={t('webMetaGoals.perDay')}
                        description={t('webMetaGoals.perDayHelp')}
                        min={1}
                        max={10}
                        disabled={!canManage}
                        defaultValue={s.maxBudgetChangesPerDay}
                        onBlur={(e) => {
                          const next = numOrNull(e.currentTarget.value) ?? 1;
                          if (next !== s.maxBudgetChangesPerDay) save.mutate({ maxBudgetChangesPerDay: next });
                        }}
                      />
                    </SimpleGrid>
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            </Accordion>
          )}
        </Stack>
      )}
    </Paper>
  );
}

// ------------------------------------------------------------------------------ live campaigns

function LiveCampaignsSection({ base, organizationId, canManage }: SectionProps) {
  const { t } = useT();
  const qc = useQueryClient();
  const [days, setDays] = useState('30');
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [budgetOf, setBudgetOf] = useState<{ level: 'campaign' | 'adset'; row: LiveRow; value: number } | null>(null);
  const key = ['meta-manager-campaigns', organizationId, days];
  const live = useQuery({ queryKey: key, queryFn: () => api.get<CampaignsView>(`${base}/campaigns?days=${days}`), retry: false });
  const after = () => {
    notifications.show({ color: 'success', message: t('webAdsManager.statusChanged') });
    void qc.invalidateQueries({ queryKey: ['meta-manager-campaigns', organizationId] });
    void qc.invalidateQueries({ queryKey: ['meta-manager-changes', organizationId] });
  };
  const setStatus = useMutation({
    mutationFn: (v: { level: 'campaign' | 'adset'; objectId: string; status: 'PAUSED' | 'ACTIVE' }) => api.post(`${base}/status`, v),
    onSuccess: after,
    onError,
  });
  const setBudget = useMutation({
    mutationFn: (v: { level: 'campaign' | 'adset'; objectId: string; dailyBudget: number }) => api.post(`${base}/budget`, v),
    onSuccess: () => {
      setBudgetOf(null);
      after();
    },
    onError,
  });
  const cur = live.data?.currency ?? 'INR';
  const statusBadge = (st: string) => {
    const [color, label] =
      st === 'ACTIVE'
        ? (['success', t('webAdsManager.stActive')] as const)
        : st.includes('PAUSED')
          ? (['neutral', t('webAdsManager.stPaused')] as const)
          : st === 'PENDING_REVIEW' || st === 'IN_PROCESS'
            ? (['info', t('webAdsManager.stReview')] as const)
            : (['warning', t('webAdsManager.stIssues')] as const);
    return <Badge variant="light" color={color}>{label}</Badge>;
  };
  const cells = (m: Metrics | null) => (
    <>
      <Table.Td ta="right">{moneyText(m?.spend ?? 0, cur)}</Table.Td>
      <Table.Td ta="right">{m?.leads ?? 0}</Table.Td>
      <Table.Td ta="right">{moneyText(m?.costPerLead, cur)}</Table.Td>
      <Table.Td ta="right">{m?.qualified ?? 0}</Table.Td>
      <Table.Td ta="right">{moneyText(m?.costPerQualified, cur)}</Table.Td>
      <Table.Td ta="right">{m?.orders ?? 0}</Table.Td>
      <Table.Td ta="right">{m?.roas != null ? `${m.roas}x` : '—'}</Table.Td>
    </>
  );
  const actions = (level: 'campaign' | 'adset', row: LiveRow) => {
    if (!canManage) return null;
    const running = row.status === 'ACTIVE';
    const busy = setStatus.isPending && setStatus.variables?.objectId === row.id;
    return (
      <Group gap={4} justify="flex-end" wrap="nowrap">
        {row.dailyBudget != null && (
          <Button size="compact-xs" variant="subtle" onClick={() => setBudgetOf({ level, row, value: row.dailyBudget! })}>{t('webAdsManager.editBudget')}</Button>
        )}
        <Tooltip label={running ? t('webAdsManager.pause') : t('webAdsManager.resume')}>
          <ActionIcon
            variant="light"
            color={running ? 'danger' : 'success'}
            loading={busy}
            aria-label={running ? t('webAdsManager.pause') : t('webAdsManager.resume')}
            onClick={() =>
              void askConfirm(t(running ? 'webAdsManager.pauseConfirm' : 'webAdsManager.resumeConfirm', { name: row.name })).then((ok) => ok && setStatus.mutate({ level, objectId: row.id, status: running ? 'PAUSED' : 'ACTIVE' }))
            }
          >
            {running ? <IconPlayerPause size={16} /> : <IconPlayerPlay size={16} />}
          </ActionIcon>
        </Tooltip>
      </Group>
    );
  };
  const toggle = (id: string) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const rows = live.data?.campaigns ?? [];

  return (
    <Paper withBorder p="lg" radius="md">
      <Group justify="space-between" align="flex-start" mb="xs">
        <div>
          <Title order={4}>{t('webAdsManager.liveTitle')}</Title>
          <Text size="sm" c="dimmed">{t('webAdsManager.liveHelp')}</Text>
        </div>
        <Select
          w={130}
          data={['7', '14', '30', '90'].map((v) => ({ value: v, label: t('webAdsManager.days', { n: v }) }))}
          value={days}
          onChange={(v) => v && setDays(v)}
          allowDeselect={false}
        />
      </Group>
      {live.isLoading ? (
        <Center py="md"><Loader size="sm" /></Center>
      ) : live.isError ? (
        <Alert color="danger" title={t('app.loadFailed')}>
          {(live.error as Error).message}
          <Button size="xs" variant="light" ml="sm" onClick={() => live.refetch()}>{t('app.retry')}</Button>
        </Alert>
      ) : rows.length === 0 ? (
        <Text size="sm" c="dimmed" ta="center" py="md">{t('webAdsManager.liveNone')}</Text>
      ) : (
        <Table.ScrollContainer minWidth={980}>
          <Table verticalSpacing="xs" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webAdsManager.colName')}</Table.Th>
                <Table.Th>{t('webAdsManager.colStatus')}</Table.Th>
                <Table.Th ta="right">{t('webAdsManager.colBudget')}</Table.Th>
                <Table.Th ta="right">{t('webAdsManager.colSpend')}</Table.Th>
                <Table.Th ta="right">{t('webAdsManager.colLeads')}</Table.Th>
                <Table.Th ta="right">{t('webAdsManager.colCpl')}</Table.Th>
                <Table.Th ta="right">{t('webAdsManager.colQualified')}</Table.Th>
                <Table.Th ta="right">{t('webAdsManager.colCpq')}</Table.Th>
                <Table.Th ta="right">{t('webAdsManager.colOrders')}</Table.Th>
                <Table.Th ta="right">{t('webAdsManager.colRoas')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((c) => (
                <Fragment key={c.id}>
                  <Table.Tr>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <ActionIcon variant="subtle" size="sm" onClick={() => toggle(c.id)} aria-label={t('webAdsManager.adSets', { n: c.adsets.length })} disabled={!c.adsets.length}>
                          {openIds.has(c.id) ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                        </ActionIcon>
                        <div style={{ minWidth: 0 }}>
                          <Text size="sm" fw={500} lineClamp={1} component="a" href={c.adsManagerUrl} target="_blank" rel="noreferrer">{c.name}</Text>
                          <Group gap={6}>
                            <Text size="xs" c="dimmed">{t('webAdsManager.adSets', { n: c.adsets.length })}</Text>
                            {c.draftId && <Badge size="xs" variant="outline" color="info">{t('webAdsManager.madeHere')}</Badge>}
                          </Group>
                        </div>
                      </Group>
                    </Table.Td>
                    <Table.Td>{statusBadge(c.effectiveStatus)}</Table.Td>
                    <Table.Td ta="right">{c.dailyBudget != null ? moneyText(c.dailyBudget, cur) : '—'}</Table.Td>
                    {cells(c.metrics)}
                    <Table.Td>{actions('campaign', c)}</Table.Td>
                  </Table.Tr>
                  {openIds.has(c.id) &&
                    c.adsets.map((a) => (
                      <Table.Tr key={a.id}>
                        <Table.Td pl={44}>
                          <Text size="sm" lineClamp={1}>{a.name}</Text>
                          <Text size="xs" c="dimmed">{t('webAdsManager.adSet')}</Text>
                        </Table.Td>
                        <Table.Td>{statusBadge(a.effectiveStatus)}</Table.Td>
                        <Table.Td ta="right">{a.dailyBudget != null ? moneyText(a.dailyBudget, cur) : '—'}</Table.Td>
                        {cells(a.metrics)}
                        <Table.Td>{actions('adset', a)}</Table.Td>
                      </Table.Tr>
                    ))}
                </Fragment>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <Modal opened={!!budgetOf} onClose={() => setBudgetOf(null)} title={budgetOf ? t('webAdsManager.budgetFor', { name: budgetOf.row.name }) : ''} centered>
        {budgetOf && (
          <Stack>
            <NumberInput
              label={t('webAdsManager.dailyBudget', { currency: cur })}
              min={100}
              max={500000}
              step={100}
              thousandSeparator=","
              value={budgetOf.value}
              onChange={(v) => setBudgetOf({ ...budgetOf, value: Number(v) || 0 })}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setBudgetOf(null)}>{t('app.cancel')}</Button>
              <Button
                loading={setBudget.isPending}
                disabled={budgetOf.value < 100 || budgetOf.value === budgetOf.row.dailyBudget}
                onClick={() => setBudget.mutate({ level: budgetOf.level, objectId: budgetOf.row.id, dailyBudget: budgetOf.value })}
              >
                {t('app.save')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Paper>
  );
}

// ------------------------------------------------------------------------------ change log

function ChangeLogSection({ base, organizationId, canManage, currency }: SectionProps & { currency: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const key = ['meta-manager-changes', organizationId];
  const log = useQuery({ queryKey: key, queryFn: () => api.get<{ changes: Change[] }>(`${base}/changes`) });
  const undo = useMutation({
    mutationFn: (id: string) => api.post(`${base}/changes/${id}/undo`, {}),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webAdsManager.undone') });
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ['meta-manager-campaigns', organizationId] });
      void qc.invalidateQueries({ queryKey: ['meta-manager-recommendations', organizationId] });
    },
    onError,
  });
  const rows = log.data?.changes ?? [];
  const what = (c: Change) =>
    c.action === 'set_budget'
      ? t('webAdsManager.change.set_budget', { before: moneyText(c.before.dailyBudget, currency), after: moneyText(c.after.dailyBudget, currency) })
      : t(`webAdsManager.change.${c.action}`);
  return (
    <Paper withBorder p="lg" radius="md">
      <Title order={4} mb="xs">{t('webAdsManager.changesTitle')}</Title>
      {log.isLoading ? (
        <Center py="md"><Loader size="sm" /></Center>
      ) : log.isError ? (
        <Alert color="danger" title={t('app.loadFailed')}>{(log.error as Error).message}</Alert>
      ) : rows.length === 0 ? (
        <Text size="sm" c="dimmed">{t('webAdsManager.changesNone')}</Text>
      ) : (
        <Table verticalSpacing="xs">
          <Table.Tbody>
            {rows.slice(0, 20).map((c) => (
              <Table.Tr key={c.id}>
                <Table.Td>
                  <Text size="sm" fw={500} lineClamp={1}>{c.objectName || c.objectId}</Text>
                  <Text size="xs" c="dimmed">{what(c)} · {t(`webAdsManager.by.${c.source}`)} · {when(c.createdAt)}</Text>
                </Table.Td>
                <Table.Td w={130} ta="right">
                  {c.undoneAt ? (
                    <Badge variant="outline" color="neutral">{t('webAdsManager.undoneBadge')}</Badge>
                  ) : (
                    canManage && (
                      <Button
                        size="xs"
                        variant="default"
                        leftSection={<IconArrowBackUp size={14} />}
                        loading={undo.isPending && undo.variables === c.id}
                        onClick={() => void askConfirm(t('webAdsManager.undoConfirm', { name: c.objectName || c.objectId })).then((ok) => ok && undo.mutate(c.id))}
                      >
                        {t('webAdsManager.undo')}
                      </Button>
                    )
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Paper>
  );
}
