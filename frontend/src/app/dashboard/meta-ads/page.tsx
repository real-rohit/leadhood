'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Title,
  Text,
  Card,
  Group,
  Stack,
  SimpleGrid,
  Table,
  Loader,
  Center,
  Badge,
  Button,
  Alert,
  Drawer,
  Pagination,
  Anchor,
  UnstyledButton,
  Select,
  SegmentedControl,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { DatePickerInput } from '@mantine/dates';
import {
  IconAd2,
  IconCoins,
  IconUsers,
  IconClick,
  IconChartBar,
  IconSettings,
  IconInfoCircle,
  IconExternalLink,
} from '@tabler/icons-react';
import Link from 'next/link';
import dayjs from 'dayjs';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import '@mantine/dates/styles.css';
import { useT } from '@/i18n/app';
import { AdsManagerSections } from '@/components/meta-ads/AdsManagerSections';
import { AdAiPanel, durationText, type SpeedReport, type SpeedRow } from '@/components/meta-ads/AdAiPanel';
import { CreativeLearningSection } from '@/components/meta-ads/CreativeLearningSection';
import { MetaEngineSection } from '@/components/meta-ads/MetaEngineSection';

const STAGE_UNMATCHED = '__unmatched__';
const STAGE_NO_STAGE = '__no_stage__';

type StageCount = {
  stageId: string;
  stageName: string;
  color: string | null;
  kind: string | null;
  count: number;
};

type BuyingScore = {
  none: number;
  low: number;
  mid: number;
  high: number;
};

/** §10bu: what the ad's leads went on to do, and what each step cost. */
type Funnel = {
  qualified: number;
  visited: number;
  visits: number;
  won: number;
  saleValue: number;
  costPerQualified: number | null;
  costPerVisit: number | null;
  costPerSale: number | null;
};

/** Meta 360 WS3: orders (accepted / paid proforma invoices) the ad's leads brought, and ROAS. */
type Revenue = {
  currency: string;
  orders: number;
  revenue: number;
  received: number;
  roas: number | null;
  paidRoas: number | null;
  avgDaysToOrder: number | null;
  otherCurrencies: Array<{ currency: string; orders: number; revenue: number; received: number }>;
};

type Level = 'ad' | 'adset' | 'campaign';

type DashboardRow = {
  objectId: string;
  objectName: string | null;
  leads: number;
  matchedLeads: number;
  spend: number;
  impressions: number;
  clicks: number;
  cpl: number | null;
  funnel?: Funnel;
  revenue?: Revenue;
  stages?: StageCount[];
  buyingScore?: BuyingScore;
};

type DashboardResponse = {
  summary: {
    leads: number;
    matchedLeads: number;
    spend: number;
    impressions: number;
    clicks: number;
    cpl: number | null;
    funnel?: Funnel;
    revenue?: Revenue;
    stages?: StageCount[];
    buyingScore?: BuyingScore;
  };
  byCampaign: DashboardRow[];
  byAdset?: DashboardRow[];
  byAd: DashboardRow[];
};

type AttributionItem = {
  attributionId: string;
  metaLeadId: string | null;
  createdTime: string | null;
  phone: string | null;
  matched: boolean;
  leadId: string | null;
  leadName: string | null;
  leadPhone: string | null;
  stageId: string | null;
  stageName: string | null;
  stageKind: 'open' | 'won' | 'lost' | 'future' | null;
  stageColor: string | null;
  buyingSignals: number | null;
  conversationId: string | null;
};

type AttributionsResponse = {
  objectId: string;
  objectName: string | null;
  level: Level;
  summary: {
    total: number;
    matched: number;
    unmatched: number;
    stages: StageCount[];
    buyingScore: BuyingScore;
  };
  items: AttributionItem[];
  page: number;
  limit: number;
  total: number;
};

type DrillTarget = {
  level: Level;
  objectId: string;
  objectName: string | null;
};

type ChipFilters = {
  stageId?: string | null;
  scoreBand?: string | null;
};

function inr(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(n);
}

/** Order value in its own currency (a PI can be in USD while spend is in INR). */
function money(n: number | null | undefined, currency?: string | null) {
  if (n == null || Number.isNaN(n)) return '—';
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currency || 'INR',
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n)} ${currency || ''}`.trim();
  }
}

/** "4.2x": order value for every 1 spent. */
function roasText(roas: number | null | undefined) {
  return roas != null ? `${roas}x` : '—';
}

function num(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return '—';
  return new Intl.NumberFormat('en-IN').format(n);
}

/** "12 · ₹1,450" — how many leads reached the step, and what each one cost. */
function funnelCell(count: number | undefined, cost: number | null | undefined) {
  if (!count) return '—';
  return cost != null ? `${num(count)} · ${inr(cost)}` : num(count);
}

// `color` is the stage color stored by the org (a hue name or hex); the result is a semantic theme color.
function mantineColorFromHex(color: string | null | undefined, kind?: string | null) {
  if (kind === 'won') return 'success';
  if (kind === 'lost') return 'danger';
  if (kind === 'future') return 'neutral';
  if (!color) return 'info';
  const c = color.toLowerCase();
  if (c.includes('green') || c.includes('emerald')) return 'success';
  if (c.includes('red')) return 'danger';
  if (c.includes('yellow')) return 'caution';
  if (c.includes('orange')) return 'warning';
  if (c.includes('violet') || c.includes('purple')) return 'primary';
  if (c.includes('gray') || c.includes('slate')) return 'neutral';
  if (c.includes('blue') || c.includes('3b82f6')) return 'info';
  return 'info';
}

function ClickableBadge({
  active,
  color,
  children,
  onClick,
}: {
  active?: boolean;
  color: string;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <UnstyledButton onClick={onClick} style={{ borderRadius: 999 }}>
      <Badge
        size="sm"
        variant={active ? 'filled' : 'light'}
        color={color}
        style={{ cursor: 'pointer' }}
      >
        {children}
      </Badge>
    </UnstyledButton>
  );
}

function QualityChips({
  stages,
  buyingScore,
  filters,
  onFilter,
}: {
  stages?: StageCount[];
  buyingScore?: BuyingScore;
  filters?: ChipFilters;
  onFilter?: (next: ChipFilters) => void;
}) {
  const { t } = useT();
  if (!stages || !buyingScore) return null;

  const toggle = (key: keyof ChipFilters, value: string) => {
    if (!onFilter) return;
    const current = filters?.[key];
    onFilter({
      ...filters,
      [key]: current === value ? null : value,
    });
  };

  return (
    <Stack gap={6}>
      <Group gap={4} wrap="wrap">
        <Text size="xs" c="dimmed" w={56}>
          {t('webSales.metaAds.stage')}
        </Text>
        {stages.map((s) => (
          <ClickableBadge
            key={s.stageId}
            active={filters?.stageId === s.stageId}
            color={mantineColorFromHex(s.color, s.kind)}
            onClick={() => toggle('stageId', s.stageId)}
          >
            {s.stageName} {s.count}
          </ClickableBadge>
        ))}
      </Group>
      <Group gap={4} wrap="wrap">
        <Text size="xs" c="dimmed" w={56}>
          {t('webSales.metaAds.score')}
        </Text>
        {(
          [
            ['none', buyingScore.none, 'neutral'],
            ['low', buyingScore.low, 'warning'],
            ['mid', buyingScore.mid, 'caution'],
            ['high', buyingScore.high, 'primary'],
          ] as const
        ).map(([key, count, color]) => (
          <ClickableBadge
            key={key}
            active={filters?.scoreBand === key}
            color={color}
            onClick={() => toggle('scoreBand', key)}
          >
            {key === 'none'
              ? t('webSales.metaAds.none')
              : key === 'low'
                ? '0–30'
                : key === 'mid'
                  ? '31–60'
                  : '61–100'}{' '}
            {count}
          </ClickableBadge>
        ))}
      </Group>
      {onFilter && (
        <Text size="xs" c="dimmed">
          {t('webSales.metaAds.chipHint')}
        </Text>
      )}
    </Stack>
  );
}

function formatStagesCell(stages?: StageCount[]) {
  if (!stages?.length) return '—';
  return stages
    .slice(0, 4)
    .map((s) => `${s.stageName.split(' ')[0]} ${s.count}`)
    .join(' · ');
}

function buildLeadsHref(opts: {
  from: string;
  to: string;
  drill?: DrillTarget | null;
  stageId?: string | null;
  label?: string | null;
}) {
  const params = new URLSearchParams();
  params.set('from', opts.from);
  params.set('to', opts.to);
  if (opts.drill && opts.drill.objectId !== '__all__') {
    if (opts.drill.level === 'ad') params.set('metaAdId', opts.drill.objectId);
    else if (opts.drill.level === 'campaign') params.set('metaCampaignId', opts.drill.objectId);
    if (opts.drill.objectName) params.set('metaLabel', opts.drill.objectName);
  } else if (opts.label) {
    params.set('metaLabel', opts.label);
  }
  if (
    opts.stageId &&
    opts.stageId !== STAGE_UNMATCHED &&
    opts.stageId !== STAGE_NO_STAGE
  ) {
    params.set('stageId', opts.stageId);
  }
  // When filtering Meta-matched leads overall (no specific ad), still hint meta source via dates
  if (!opts.drill || opts.drill.objectId === '__all__') {
    params.set('metaMatched', '1');
  }
  return `/dashboard/leads?${params.toString()}`;
}

/**
 * Ad ROI: which Operations Form counts as a customer visit. Only its slips linked to a lead (phone
 * question "Link to lead") count, so the list is the forms linked to leads.
 */
function VisitFormPicker({ onChanged }: { onChanged: () => void }) {
  const { t } = useT();
  const [forms, setForms] = useState<{ formId: string; name: string; leadCount: number }[]>([]);
  const [value, setValue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([
      api.get<{ formId: string; name: string; leadCount: number }[]>('/leads/linked-forms'),
      api.get<Record<string, any>>('organizations/settings'),
    ])
      .then(([list, settings]) => {
        setForms(Array.isArray(list) ? list : []);
        setValue(settings?.adRoiVisitFormId || null);
      })
      .catch(() => {});
  }, []);

  const save = async (next: string | null) => {
    const prev = value;
    setValue(next);
    setSaving(true);
    try {
      await api.patch('organizations/settings', { adRoiVisitFormId: next });
      onChanged();
    } catch (err: any) {
      setValue(prev);
      notifications.show({
        title: t('webSales.metaAds.visitFormFailed'),
        message: err?.message || t('webSales.metaAds.ownerOnly'),
        color: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Select
      label={t('webSales.metaAds.visitForm')}
      description={t('webSales.metaAds.visitFormHint')}
      placeholder={forms.length ? t('webSales.metaAds.pickForm') : t('webSales.metaAds.noLinkedForm')}
      data={forms.map((f) => ({ value: f.formId, label: t('webSales.metaAds.formWithLeads', { name: f.name, n: f.leadCount }) }))}
      value={value}
      onChange={save}
      clearable
      searchable
      disabled={saving}
      maw={420}
    />
  );
}

export default function MetaAdsDashboardPage() {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;

  const [dateRange, setDateRange] = useState<[Date | null, Date | null]>([
    dayjs().subtract(30, 'days').toDate(),
    dayjs().toDate(),
  ]);
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "Results" = the Ad ROI tables; "Ads manager" = make campaigns, recommendations, live campaigns.
  // "Meta engine" (M4) = the daily loop's money picture, proposals, changes and settings.
  const [view, setView] = useState<'results' | 'manager' | 'engine'>('results');
  const results = view === 'results';
  useEffect(() => {
    // Notifications link here with ?view=manager.
    const v = new URLSearchParams(window.location.search).get('view');
    if (v === 'manager' || v === 'engine') setView(v);
  }, []);
  // Speed to lead (Meta 360 C7): its own request, so a slow report never blocks the ROI numbers.
  const [speed, setSpeed] = useState<SpeedReport | null>(null);

  const [drill, setDrill] = useState<DrillTarget | null>(null);
  const [drawerPage, setDrawerPage] = useState(1);
  const [chipFilters, setChipFilters] = useState<ChipFilters>({});
  const [drawerData, setDrawerData] = useState<AttributionsResponse | null>(
    null,
  );
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const fromStr = dateRange[0]
    ? dayjs(dateRange[0]).format('YYYY-MM-DD')
    : null;
  const toStr = dateRange[1] ? dayjs(dateRange[1]).format('YYYY-MM-DD') : null;
  const tz = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    [],
  );

  const load = useCallback(async () => {
    if (!organizationId || !fromStr || !toStr) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<DashboardResponse>(
        `/organizations/${organizationId}/meta-ads/dashboard`,
        { from: fromStr, to: toStr, tz },
      );
      setData(res);
    } catch (err: any) {
      setError(err?.message || t('webSales.metaAds.loadFailed'));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [organizationId, fromStr, toStr, tz, t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!organizationId || !fromStr || !toStr) return;
    let live = true;
    api
      .get<SpeedReport>(`/organizations/${organizationId}/meta-ads/ad-ai/speed`, { from: fromStr, to: toStr, tz })
      .then((res) => live && setSpeed(res))
      .catch(() => live && setSpeed(null));
    return () => {
      live = false;
    };
  }, [organizationId, fromStr, toStr, tz]);

  const speedByLevel = useMemo(() => {
    const index = (rows?: SpeedRow[]) => new Map((rows || []).map((r) => [r.objectId, r]));
    return { campaign: index(speed?.byCampaign), adset: index(speed?.byAdset), ad: index(speed?.byAd) };
  }, [speed]);
  const canEditAdAi = ['owner', 'admin', 'super_admin'].includes(String(userProfile?.role || ''));

  const loadDrawer = useCallback(async () => {
    if (!organizationId || !drill || !fromStr || !toStr) return;
    setDrawerLoading(true);
    setDrawerError(null);
    try {
      const params: Record<string, any> = {
        level: drill.level,
        objectId: drill.objectId,
        from: fromStr,
        to: toStr,
        tz,
        page: drawerPage,
        limit: 25,
      };
      if (chipFilters.stageId) params.stageId = chipFilters.stageId;
      if (chipFilters.scoreBand) params.scoreBand = chipFilters.scoreBand;
      const res = await api.get<AttributionsResponse>(
        `/organizations/${organizationId}/meta-ads/attributions`,
        params,
      );
      setDrawerData(res);
    } catch (err: any) {
      setDrawerError(err?.message || t('webSales.metaAds.leadsLoadFailed'));
      setDrawerData(null);
    } finally {
      setDrawerLoading(false);
    }
  }, [organizationId, drill, fromStr, toStr, tz, drawerPage, chipFilters, t]);

  useEffect(() => {
    if (drill) loadDrawer();
  }, [drill, loadDrawer]);

  const openDrill = (
    level: Level,
    row: DashboardRow,
    initialFilters: ChipFilters = {},
  ) => {
    setDrawerPage(1);
    setChipFilters(initialFilters);
    setDrawerData(null);
    setDrill({
      level,
      objectId: row.objectId,
      objectName: row.objectName,
    });
  };

  const openOverall = (initialFilters: ChipFilters = {}) => {
    setDrawerPage(1);
    setChipFilters(initialFilters);
    setDrawerData(null);
    setDrill({
      level: 'ad',
      objectId: '__all__',
      objectName: t('webSales.metaAds.allAds'),
    });
  };

  const leadsListHref = useMemo(() => {
    if (!fromStr || !toStr) return '/dashboard/leads';
    return buildLeadsHref({
      from: fromStr,
      to: toStr,
      drill,
      stageId: chipFilters.stageId,
      label: drill?.objectName,
    });
  }, [drill, fromStr, toStr, chipFilters.stageId]);

  const canViewInLeads = chipFilters.stageId !== STAGE_UNMATCHED;

  const renderTable = (
    rows: DashboardRow[],
    level: Level,
    emptyLabel: string,
  ) => (
    <Table.ScrollContainer minWidth={1720}>
      <Table striped highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('app.name')}</Table.Th>
            <Table.Th>ID</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.leads')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.matched')}</Table.Th>
            <Table.Th>{t('webSales.metaAds.pipelineStages')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.spend')}</Table.Th>
            <Table.Th ta="right">CPL</Table.Th>
            <Table.Th ta="right">{t('webAdAi.speed.colFirstReply')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.qualified')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.visited')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.won')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.sales')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.orders')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.revenue')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.roas')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.daysToOrder')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.clicks')}</Table.Th>
            <Table.Th ta="right">{t('webSales.metaAds.impr')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.length === 0 ? (
            <Table.Tr>
              <Table.Td colSpan={18}>
                <Text c="dimmed" size="sm">
                  {emptyLabel}
                </Text>
              </Table.Td>
            </Table.Tr>
          ) : (
            rows.map((row) => (
              <Table.Tr
                key={row.objectId}
                style={{ cursor: 'pointer' }}
                onClick={() => openDrill(level, row)}
              >
                <Table.Td>
                  <Text fw={500} size="sm">
                    {row.objectName || t('webSales.metaAds.untitled')}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t('webSales.metaAds.clickToSeeLeads')}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed" ff="monospace">
                    {row.objectId}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">{num(row.leads)}</Table.Td>
                <Table.Td ta="right">{num(row.matchedLeads)}</Table.Td>
                <Table.Td>
                  <Text size="xs">{formatStagesCell(row.stages)}</Text>
                </Table.Td>
                <Table.Td ta="right">{inr(row.spend)}</Table.Td>
                <Table.Td ta="right">
                  {row.cpl != null ? inr(row.cpl) : '—'}
                </Table.Td>
                <Table.Td ta="right">
                  {(() => {
                    const sec = speedByLevel[level].get(row.objectId)?.medianFirstReplySeconds;
                    return (
                      <Text size="sm" c={sec == null ? undefined : sec <= 300 ? 'success' : sec <= 3600 ? 'warning' : 'danger'}>
                        {durationText(t, sec)}
                      </Text>
                    );
                  })()}
                </Table.Td>
                <Table.Td ta="right">{funnelCell(row.funnel?.qualified, row.funnel?.costPerQualified)}</Table.Td>
                <Table.Td ta="right">{funnelCell(row.funnel?.visited, row.funnel?.costPerVisit)}</Table.Td>
                <Table.Td ta="right">{funnelCell(row.funnel?.won, row.funnel?.costPerSale)}</Table.Td>
                <Table.Td ta="right">{row.funnel?.saleValue ? inr(row.funnel.saleValue) : '—'}</Table.Td>
                <Table.Td ta="right">{row.revenue?.orders ? num(row.revenue.orders) : '—'}</Table.Td>
                <Table.Td ta="right">
                  {row.revenue?.revenue ? money(row.revenue.revenue, row.revenue.currency) : '—'}
                  {(row.revenue?.otherCurrencies || []).map((o) => (
                    <Text key={o.currency} size="xs" c="dimmed">
                      + {money(o.revenue, o.currency)}
                    </Text>
                  ))}
                </Table.Td>
                <Table.Td ta="right">
                  <Text size="sm" fw={row.revenue?.roas != null ? 600 : 400} c={row.revenue?.roas != null ? (row.revenue.roas >= 1 ? 'success' : 'danger') : undefined}>
                    {roasText(row.revenue?.roas)}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">{row.revenue?.avgDaysToOrder != null ? row.revenue.avgDaysToOrder : '—'}</Table.Td>
                <Table.Td ta="right">{num(row.clicks)}</Table.Td>
                <Table.Td ta="right">{num(row.impressions)}</Table.Td>
              </Table.Tr>
            ))
          )}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start">
        <div>
          <Group gap="sm" mb={4}>
            <IconAd2 size={28} />
            <Title order={2}>{t('webSales.metaAds.title')}</Title>
          </Group>
          <Text c="dimmed" size="sm">
            {t('webSales.metaAds.intro')}
          </Text>
        </div>
        <Group>
          <Stack gap={4}>
            <DatePickerInput
              type="range"
              leftSection={<IconChartBar size={16} />}
              value={dateRange}
              onChange={(v) =>
                setDateRange(v as [Date | null, Date | null])
              }
              maxDate={new Date()}
              allowSingleDateInRange
              clearable={false}
              w={280}
            />
            <Text size="xs" c="dimmed">
              {t('webSales.metaAds.tzHint')}
            </Text>
          </Stack>
          <Button
            component={Link}
            href="/dashboard/settings/meta-ads"
            variant="light"
            leftSection={<IconSettings size={16} />}
          >
            {t('app.settings')}
          </Button>
        </Group>
      </Group>

      <SegmentedControl
        value={view}
        onChange={(v) => setView(v as 'results' | 'manager' | 'engine')}
        data={[
          { value: 'results', label: t('webAdsManager.tabResults') },
          { value: 'manager', label: t('webAdsManager.tabManager') },
          { value: 'engine', label: t('webMetaEngine.tab') },
        ]}
        w="fit-content"
      />

      {view === 'engine' && organizationId && <MetaEngineSection organizationId={organizationId} role={userProfile?.role ?? ''} />}

      {view === 'manager' && organizationId && (
        <AdsManagerSections organizationId={organizationId} role={userProfile?.role ?? ''} />
      )}

      {results && (
        <Alert icon={<IconInfoCircle size={16} />} color="neutral">
          {t('webSales.metaAds.stagesInfo')}
        </Alert>
      )}

      {results && loading && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {results && error && !loading && (
        <Alert color="danger" title={t('app.loadFailed')}>
          {error}. {t('webSales.metaAds.configureUnder')}{' '}
          <Text
            span
            component={Link}
            href="/dashboard/settings/meta-ads"
            c="info"
            inherit
          >
            {t('webSales.metaAds.settingsPath')}
          </Text>
          , {t('webSales.metaAds.thenSync')}
        </Alert>
      )}

      {results && !loading && data?.summary && (
        <>
          <SimpleGrid cols={{ base: 1, sm: 2, md: 5 }}>
            <Card withBorder padding="md" radius="md">
              <Group gap="xs" mb={4}>
                <IconUsers size={16} />
                <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                  {t('webSales.metaAds.attributedLeads')}
                </Text>
              </Group>
              <Text fw={700} size="xl">
                {num(data.summary.leads)}
              </Text>
              <Text size="xs" c="dimmed">
                {t('webSales.metaAds.matchedToCrm', { n: num(data.summary.matchedLeads) })}
              </Text>
            </Card>
            <Card withBorder padding="md" radius="md">
              <Group gap="xs" mb={4}>
                <IconCoins size={16} />
                <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                  {t('webSales.metaAds.spend')}
                </Text>
              </Group>
              <Text fw={700} size="xl">
                {inr(data.summary.spend)}
              </Text>
            </Card>
            <Card withBorder padding="md" radius="md">
              <Group gap="xs" mb={4}>
                <Badge size="sm" variant="light">
                  CPL
                </Badge>
                <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                  {t('webSales.metaAds.costPerLead')}
                </Text>
              </Group>
              <Text fw={700} size="xl">
                {data.summary.cpl != null ? inr(data.summary.cpl) : '—'}
              </Text>
            </Card>
            <Card withBorder padding="md" radius="md">
              <Group gap="xs" mb={4}>
                <IconClick size={16} />
                <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                  {t('webSales.metaAds.clicks')}
                </Text>
              </Group>
              <Text fw={700} size="xl">
                {num(data.summary.clicks)}
              </Text>
            </Card>
            <Card withBorder padding="md" radius="md">
              <Group gap="xs" mb={4}>
                <IconChartBar size={16} />
                <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                  {t('webSales.metaAds.impressions')}
                </Text>
              </Group>
              <Text fw={700} size="xl">
                {num(data.summary.impressions)}
              </Text>
            </Card>
          </SimpleGrid>

          <VisitFormPicker onChanged={load} />

          {data.summary.funnel && (
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              {[
                {
                  label: t('webSales.metaAds.costPerQualified'),
                  cost: data.summary.funnel.costPerQualified,
                  detail: t('webSales.metaAds.nQualified', { n: num(data.summary.funnel.qualified) }),
                },
                {
                  label: t('webSales.metaAds.costPerVisit'),
                  cost: data.summary.funnel.costPerVisit,
                  detail: t('webSales.metaAds.nVisited', { n: num(data.summary.funnel.visited), visits: num(data.summary.funnel.visits) }),
                },
                {
                  label: t('webSales.metaAds.costPerSale'),
                  cost: data.summary.funnel.costPerSale,
                  detail: `${t('webSales.metaAds.nWon', { n: num(data.summary.funnel.won) })}${data.summary.funnel.saleValue ? ` · ${t('webSales.metaAds.salesValue', { value: inr(data.summary.funnel.saleValue) })}` : ''}`,
                },
              ].map((c) => (
                <Card key={c.label} withBorder padding="md" radius="md">
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600} mb={4}>
                    {c.label}
                  </Text>
                  <Text fw={700} size="xl">
                    {c.cost != null ? inr(c.cost) : '—'}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {c.detail}
                  </Text>
                </Card>
              ))}
            </SimpleGrid>
          )}

          {data.summary.revenue && (
            <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }}>
              {[
                {
                  label: t('webSales.metaAds.roas'),
                  value: roasText(data.summary.revenue.roas),
                  detail: t('webSales.metaAds.roasHelp'),
                },
                {
                  label: t('webSales.metaAds.revenue'),
                  value: money(data.summary.revenue.revenue, data.summary.revenue.currency),
                  detail: `${t('webSales.metaAds.nOrders', { n: num(data.summary.revenue.orders) })}${data.summary.revenue.otherCurrencies
                    .map((o) => ` · + ${money(o.revenue, o.currency)}`)
                    .join('')}`,
                },
                {
                  label: t('webSales.metaAds.received'),
                  value: money(data.summary.revenue.received, data.summary.revenue.currency),
                  detail: t('webSales.metaAds.paidRoas', { roas: roasText(data.summary.revenue.paidRoas) }),
                },
                {
                  label: t('webSales.metaAds.daysToOrder'),
                  value: data.summary.revenue.avgDaysToOrder != null ? String(data.summary.revenue.avgDaysToOrder) : '—',
                  detail: t('webSales.metaAds.daysToOrderHelp'),
                },
              ].map((c) => (
                <Card key={c.label} withBorder padding="md" radius="md">
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600} mb={4}>
                    {c.label}
                  </Text>
                  <Text fw={700} size="xl">
                    {c.value}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {c.detail}
                  </Text>
                </Card>
              ))}
            </SimpleGrid>
          )}

          {organizationId && fromStr && toStr && (
            <AdAiPanel
              organizationId={organizationId}
              from={fromStr}
              to={toStr}
              tz={tz}
              speed={speed}
              canEdit={canEditAdAi}
            />
          )}

          {organizationId && <CreativeLearningSection organizationId={organizationId} canEdit={canEditAdAi} />}

          {data.summary.stages && (
            <Card withBorder padding="md" radius="md">
              <Group justify="space-between" mb="sm">
                <Title order={5}>{t('webSales.metaAds.overall')}</Title>
                <Button size="xs" variant="subtle" onClick={() => openOverall()}>
                  {t('webSales.metaAds.viewAllLeads')}
                </Button>
              </Group>
              <QualityChips
                stages={data.summary.stages}
                buyingScore={data.summary.buyingScore}
                onFilter={(next) => openOverall(next)}
              />
            </Card>
          )}

          <Card withBorder padding="md" radius="md">
            <Title order={4} mb="md">
              {t('webSales.metaAds.byCampaign')}
            </Title>
            {renderTable(
              data.byCampaign,
              'campaign',
              t('webSales.metaAds.noCampaignData'),
            )}
          </Card>

          <Card withBorder padding="md" radius="md">
            <Title order={4} mb="md">
              {t('webSales.metaAds.byAdset')}
            </Title>
            {renderTable(
              data.byAdset || [],
              'adset',
              t('webSales.metaAds.noAdsetData'),
            )}
          </Card>

          <Card withBorder padding="md" radius="md">
            <Title order={4} mb="md">
              {t('webSales.metaAds.byAd')}
            </Title>
            {renderTable(
              data.byAd,
              'ad',
              t('webSales.metaAds.noAdData'),
            )}
          </Card>
        </>
      )}

      <Drawer
        opened={!!drill}
        onClose={() => setDrill(null)}
        position="right"
        size="xl"
        title={
          <Stack gap={2}>
            <Text fw={600}>
              {drill?.objectName || drill?.objectId || t('webSales.metaAds.leads')}
            </Text>
            <Text size="xs" c="dimmed" tt="uppercase">
              {drill?.objectId === '__all__' ? t('webSales.metaAds.allAds') : drill?.level === 'ad' ? t('webSales.metaAds.levelAd') : drill?.level === 'adset' ? t('webSales.metaAds.levelAdset') : t('webSales.metaAds.levelCampaign')} ·{' '}
              {fromStr} → {toStr}
            </Text>
          </Stack>
        }
      >
        <Stack gap="md">
          <Group justify="space-between">
            <Text size="sm" c="dimmed">
              {t('webSales.metaAds.drawerHint')}
            </Text>
            <Button
              component={Link}
              href={leadsListHref}
              size="xs"
              variant="light"
              rightSection={<IconExternalLink size={14} />}
              disabled={
                !canViewInLeads ||
                (drill?.objectId === 'unknown')
              }
            >
              {t('webSales.metaAds.openInLeads')}
            </Button>
          </Group>

          {drawerData && (
            <QualityChips
              stages={drawerData.summary.stages}
              buyingScore={drawerData.summary.buyingScore}
              filters={chipFilters}
              onFilter={(next) => {
                setDrawerPage(1);
                setChipFilters(next);
              }}
            />
          )}

          {drawerLoading && (
            <Center py="md">
              <Loader size="sm" />
            </Center>
          )}

          {drawerError && (
            <Alert color="danger" title={t('webSales.metaAds.leadsLoadFailed')}>
              {drawerError}
            </Alert>
          )}

          {drawerData && (
            <>
              <Text size="sm">
                {t('webSales.metaAds.showingNLeads', { n: num(drawerData.total) })}
                {chipFilters.stageId || chipFilters.scoreBand
                  ? ` (${t('webSales.metaAds.filtered')})`
                  : ''}
              </Text>

              <Table.ScrollContainer minWidth={640}>
                <Table striped highlightOnHover withTableBorder>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webSales.metaAds.lead')}</Table.Th>
                      <Table.Th>{t('webSales.metaAds.stage')}</Table.Th>
                      <Table.Th ta="right">{t('webSales.metaAds.score')}</Table.Th>
                      <Table.Th>{t('webSales.metaAds.when')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {drawerData.items.length === 0 ? (
                      <Table.Tr>
                        <Table.Td colSpan={4}>
                          <Text size="sm" c="dimmed">
                            {t('webSales.metaAds.noAttributions')}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ) : (
                      drawerData.items.map((item) => (
                        <Table.Tr key={item.attributionId}>
                          <Table.Td>
                            {item.leadId ? (
                              <Anchor
                                component={Link}
                                href={`/dashboard/leads/${item.leadId}`}
                                size="sm"
                                fw={500}
                              >
                                {item.leadName || t('webSales.metaAds.lead')}
                              </Anchor>
                            ) : (
                              <Text size="sm" fw={500}>
                                {t('webSales.metaAds.notInCrm')}
                              </Text>
                            )}
                            <Text size="xs" c="dimmed">
                              {item.leadPhone || item.phone || '—'}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            {item.matched ? (
                              <Badge
                                size="sm"
                                variant="light"
                                color={mantineColorFromHex(
                                  item.stageColor,
                                  item.stageKind,
                                )}
                              >
                                {item.stageName || t('webSales.metaAds.noStage')}
                              </Badge>
                            ) : (
                              <Badge size="sm" variant="outline" color="neutral">
                                {t('webSales.metaAds.notInCrm')}
                              </Badge>
                            )}
                          </Table.Td>
                          <Table.Td ta="right">
                            {item.buyingSignals != null
                              ? num(item.buyingSignals)
                              : '—'}
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c="dimmed">
                              {item.createdTime
                                ? dayjs(item.createdTime).format(
                                    'DD MMM YYYY HH:mm',
                                  )
                                : '—'}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ))
                    )}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>

              {drawerData.total > drawerData.limit && (
                <Pagination
                  value={drawerPage}
                  onChange={setDrawerPage}
                  total={Math.ceil(drawerData.total / drawerData.limit)}
                  size="sm"
                />
              )}
            </>
          )}
        </Stack>
      </Drawer>
    </Stack>
  );
}
