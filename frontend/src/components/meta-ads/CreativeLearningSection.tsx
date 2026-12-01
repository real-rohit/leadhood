'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Image,
  Loader,
  Modal,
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
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBulb, IconPhoto, IconRefresh, IconSettings } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

/** Package M3: "What your ads teach us" on the Meta ads page (report, creatives, proposals). */

type Verdict = 'not_enough_data' | 'clearly_better' | 'leaning_better' | 'about_the_same' | 'leaning_worse' | 'clearly_worse';
type Rate = { rate: number | null; low: number | null; high: number | null; n: number; k: number };
type Cmp = { verdict: Verdict; group: Rate; rest: Rate };
type Tag = { value: string | null; standing: 'source' | 'ai' | 'person'; detail: string };
type Tags = Partial<Record<string, Tag>>;
type Outcome = {
  spend: number;
  leads: number;
  qualified: number;
  visited: number;
  won: number;
  saleValue: number;
  junk: number;
  qualifiedRate: Rate;
  costPerQualified: { cost: number | null; low: number | null; high: number | null };
  smallSample: boolean;
};
type Fatigue = { state: string; frequency: number | null; ctrEarly: number | null; ctrLate: number | null; leadsPer1kEarly: number | null; leadsPer1kLate: number | null };
type CreativeRow = {
  adId: string;
  adName: string | null;
  adsetName: string | null;
  thumbnailUrl: string | null;
  headline: string | null;
  hook: string | null;
  tags: Tags;
  outcome: Outcome;
  vsRest: { qualified: Cmp; sale: Cmp; junk: Cmp };
  fatigue: Fatigue;
  junkWhy: Record<string, number>;
};
type Group_ = { key: string; value: string; ads: number; outcome: Outcome; qualified: Cmp; sale: Cmp; junk: Cmp };
type Variety = { adsetId: string; adsetName: string | null; creatives: number; pairs: number; duplicatePairs: unknown[]; flagged: boolean; suggestions: Array<{ kind: string; value: string }> };
type Overview = {
  currency: string;
  period: { days: number };
  totals: { ads: number; spend: number; leads: number; qualified: number; won: number; saleValue: number; junk: number; personLinkedLeads: number };
  creatives: CreativeRow[];
  attributes: Group_[];
  variety: Variety[];
};
type Proposal = {
  id: string;
  kind: 'new_creative' | 'refresh' | 'pause' | 'variety';
  status: string;
  adId: string | null;
  title: string;
  brief: Record<string, any>;
  evidence: Record<string, any>;
  claims: { removed?: Array<{ sentence: string; kind?: string | null }> };
  createdAt: string;
};
type Settings = Record<string, number | boolean>;

const VERDICT_KEY: Record<Verdict, AppKey> = {
  not_enough_data: 'webCreativeLearning.v.notEnough',
  clearly_better: 'webCreativeLearning.v.clearlyBetter',
  leaning_better: 'webCreativeLearning.v.leaningBetter',
  about_the_same: 'webCreativeLearning.v.same',
  leaning_worse: 'webCreativeLearning.v.leaningWorse',
  clearly_worse: 'webCreativeLearning.v.clearlyWorse',
};
const VERDICT_COLOR: Record<Verdict, string> = {
  not_enough_data: 'gray',
  clearly_better: 'success',
  leaning_better: 'teal',
  about_the_same: 'gray',
  leaning_worse: 'orange',
  clearly_worse: 'danger',
};
const ATTR_KEY: Record<string, AppKey> = {
  family: 'webCreativeLearning.attr.family',
  product: 'webCreativeLearning.attr.product',
  format: 'webCreativeLearning.attr.format',
  hookType: 'webCreativeLearning.attr.hookType',
  offerType: 'webCreativeLearning.attr.offerType',
  language: 'webCreativeLearning.attr.language',
  destination: 'webCreativeLearning.attr.destination',
};
/** Fixed tag values (product and family names are the org's own data and shown as written). */
const VALUE_KEY: Record<string, AppKey> = {
  image: 'webCreativeLearning.val.image',
  video: 'webCreativeLearning.val.video',
  carousel: 'webCreativeLearning.val.carousel',
  catalog: 'webCreativeLearning.val.catalog',
  whatsapp: 'webCreativeLearning.val.whatsapp',
  form: 'webCreativeLearning.val.form',
  site: 'webCreativeLearning.val.site',
  messenger: 'webCreativeLearning.val.messenger',
  instagram: 'webCreativeLearning.val.instagram',
  price: 'webCreativeLearning.val.price',
  stock: 'webCreativeLearning.val.stock',
  factory_direct: 'webCreativeLearning.val.factoryDirect',
  problem: 'webCreativeLearning.val.problem',
  quality: 'webCreativeLearning.val.quality',
  question: 'webCreativeLearning.val.question',
  other: 'webCreativeLearning.val.other',
  price_from: 'webCreativeLearning.val.priceFrom',
  free_sample: 'webCreativeLearning.val.freeSample',
  free_delivery: 'webCreativeLearning.val.freeDelivery',
  discount: 'webCreativeLearning.val.discount',
  visit: 'webCreativeLearning.val.visit',
  none: 'webCreativeLearning.val.none',
  english: 'webCreativeLearning.val.english',
  hindi: 'webCreativeLearning.val.hindi',
  hinglish: 'webCreativeLearning.val.hinglish',
  mixed: 'webCreativeLearning.val.mixed',
  '(not known)': 'webCreativeLearning.val.unknown',
};
const STANDING_KEY: Record<string, AppKey> = {
  source: 'webCreativeLearning.standing.source',
  ai: 'webCreativeLearning.standing.ai',
  person: 'webCreativeLearning.standing.person',
};
const FATIGUE_KEY: Record<string, AppKey> = {
  tired: 'webCreativeLearning.fatigue.tired',
  tiring: 'webCreativeLearning.fatigue.tiring',
  fresh: 'webCreativeLearning.fatigue.fresh',
  stopped: 'webCreativeLearning.fatigue.stopped',
  not_enough_data: 'webCreativeLearning.fatigue.notEnough',
};
const CLAIM_KEY: Record<string, AppKey> = {
  scarcity: 'webCreativeLearning.claim.scarcity',
  rating_or_review: 'webCreativeLearning.claim.rating',
  superlative_or_guarantee: 'webCreativeLearning.claim.superlative',
  price: 'webCreativeLearning.claim.price',
  stock: 'webCreativeLearning.claim.stock',
  proof_count: 'webCreativeLearning.claim.proof',
  business_fact: 'webCreativeLearning.claim.businessFact',
};
const KIND_KEY: Record<string, AppKey> = {
  new_creative: 'webCreativeLearning.kind.new',
  refresh: 'webCreativeLearning.kind.refresh',
  pause: 'webCreativeLearning.kind.pause',
  variety: 'webCreativeLearning.kind.variety',
};
const FIXED_VALUES: Record<string, string[]> = {
  format: ['image', 'video', 'carousel', 'catalog'],
  destination: ['whatsapp', 'form', 'site', 'messenger', 'instagram'],
  hookType: ['price', 'stock', 'factory_direct', 'problem', 'quality', 'question', 'other'],
  offerType: ['price_from', 'price', 'free_sample', 'free_delivery', 'discount', 'visit', 'none'],
  language: ['english', 'hindi', 'hinglish', 'mixed'],
};

const pct = (r: number | null | undefined) => (r === null || r === undefined ? '–' : `${Math.round(r * 1000) / 10}%`);

export function CreativeLearningSection({ organizationId, canEdit }: { organizationId: string; canEdit: boolean }) {
  const { t } = useT();
  const base = `/organizations/${organizationId}/meta-ads/creative-learning`;
  const [days, setDays] = useState('90');
  const [data, setData] = useState<Overview | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<'report' | 'creatives' | 'proposals'>('report');
  const [accepting, setAccepting] = useState<Proposal | null>(null);
  const [edit, setEdit] = useState<{ headline: string; primaryText: string }>({ headline: '', primaryText: '' });
  const [tagEdit, setTagEdit] = useState<{ row: CreativeRow; key: string; value: string } | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const money = useCallback((v: number | null | undefined) => (v === null || v === undefined ? '–' : `${data?.currency === 'INR' ? '₹' : `${data?.currency ?? ''} `}${Math.round(v).toLocaleString('en-IN')}`), [data?.currency]);
  const valueText = useCallback((v: string | null | undefined) => (v ? (VALUE_KEY[v] ? t(VALUE_KEY[v]) : v) : '–'), [t]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([api.get<Overview>(`${base}?days=${days}`), api.get<{ proposals: Proposal[] }>(`${base}/proposals?status=open`)])
      .then(([o, p]) => {
        setData(o);
        setProposals(p.proposals);
      })
      .catch((e: any) => setError(e?.message || t('app.unknown')))
      .finally(() => setLoading(false));
  }, [base, days, t]);

  useEffect(() => load(), [load]);

  const run = async () => {
    setBusy('run');
    try {
      const r = await api.post<{ proposals: { made: number; created: number }; costUsd: number }>(`${base}/report/run`, { sync: true });
      notifications.show({ title: t('webCreativeLearning.runDone'), message: t('webCreativeLearning.runDoneBody', { n: r.proposals.made }), color: 'success' });
      load();
    } catch (e: any) {
      notifications.show({ title: t('webCreativeLearning.runFailed'), message: e?.message || t('app.unknown'), color: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const decide = async (p: Proposal, action: 'accept' | 'dismiss') => {
    setBusy(p.id);
    try {
      const body = action === 'accept' && (p.kind === 'new_creative' || p.kind === 'refresh') ? edit : {};
      const r = await api.post<{ draftId: string | null }>(`${base}/proposals/${p.id}/${action}`, body);
      notifications.show({
        title: action === 'accept' ? t('webCreativeLearning.accepted') : t('webCreativeLearning.dismissed'),
        message: action === 'accept' ? (r.draftId ? t('webCreativeLearning.acceptedDraft') : p.kind === 'pause' ? t('webCreativeLearning.acceptedPause') : t('webCreativeLearning.acceptedRecorded')) : '',
        color: 'success',
      });
      setAccepting(null);
      load();
    } catch (e: any) {
      notifications.show({ title: t('webCreativeLearning.decideFailed'), message: e?.message || t('app.unknown'), color: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const saveTag = async () => {
    if (!tagEdit) return;
    setBusy('tag');
    try {
      await api.patch(`${base}/creatives/${tagEdit.row.adId}/tags`, { key: tagEdit.key, value: tagEdit.value || null });
      setTagEdit(null);
      load();
    } catch (e: any) {
      notifications.show({ title: t('webCreativeLearning.tagFailed'), message: e?.message || t('app.unknown'), color: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const openSettings = async () => {
    try {
      const r = await api.get<{ settings: Settings }>(`${base}/settings`);
      setSettings(r.settings);
    } catch (e: any) {
      notifications.show({ title: t('webCreativeLearning.settingsFailed'), message: e?.message || t('app.unknown'), color: 'danger' });
    }
  };
  const saveSettings = async () => {
    if (!settings) return;
    setBusy('settings');
    try {
      await api.patch(`${base}/settings`, settings);
      setSettings(null);
      notifications.show({ title: t('webCreativeLearning.settingsSaved'), message: '', color: 'success' });
      load();
    } catch (e: any) {
      notifications.show({ title: t('webCreativeLearning.settingsFailed'), message: e?.message || t('app.unknown'), color: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const findings = useMemo(() => {
    const all = (data?.attributes ?? []).filter((g) => g.value !== '(not known)');
    const shown = (cmp: 'qualified' | 'sale') =>
      all
        .filter((g) => g[cmp].verdict !== 'not_enough_data' && g[cmp].verdict !== 'about_the_same')
        .sort((a, b) => (b[cmp].group.rate ?? 0) - (a[cmp].group.rate ?? 0))
        .slice(0, 6);
    return { qualified: shown('qualified'), sale: shown('sale'), thin: all.filter((g) => g.qualified.verdict === 'not_enough_data').length };
  }, [data]);

  const tired = (data?.creatives ?? []).filter((r) => r.fatigue.state === 'tired' || r.fatigue.state === 'tiring');
  const junky = (data?.creatives ?? []).filter((r) => r.outcome.junk > 0).sort((a, b) => b.outcome.junk - a.outcome.junk).slice(0, 6);
  const variety = (data?.variety ?? []).filter((v) => v.flagged);

  const attrLine = (g: Group_, cmp: 'qualified' | 'sale') =>
    t(cmp === 'qualified' ? 'webCreativeLearning.lineQualified' : 'webCreativeLearning.lineSale', {
      attr: t(ATTR_KEY[g.key] ?? 'webCreativeLearning.attr.family'),
      value: valueText(g.value),
      rate: pct(g[cmp].group.rate),
      k: g[cmp].group.k,
      n: g[cmp].group.n,
      rest: pct(g[cmp].rest.rate),
    });

  const tagBadge = (r: CreativeRow, key: string) => {
    const tag = r.tags[key];
    const label = key === 'family' || key === 'product' ? tag?.value ?? '–' : valueText(tag?.value ?? null);
    return (
      <Tooltip label={tag ? `${t(ATTR_KEY[key] ?? 'webCreativeLearning.attr.family')}: ${t(STANDING_KEY[tag.standing])}` : t('webCreativeLearning.noTag')}>
        <Badge
          size="xs"
          variant={tag?.standing === 'person' ? 'filled' : tag?.standing === 'source' ? 'light' : 'outline'}
          color="gray"
          style={{ cursor: canEdit ? 'pointer' : 'default', maxWidth: 160 }}
          onClick={() => canEdit && setTagEdit({ row: r, key, value: tag?.value ?? '' })}
        >
          {label}
        </Badge>
      </Tooltip>
    );
  };

  return (
    <Paper p="lg" radius="md" withBorder>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <div style={{ flex: 1, minWidth: 220 }}>
            <Group gap={6}>
              <IconBulb size={18} color="var(--mantine-color-primary-6)" />
              <Title order={4}>{t('webCreativeLearning.title')}</Title>
            </Group>
            <Text size="sm" c="dimmed">
              {t('webCreativeLearning.help')}
            </Text>
          </div>
          <Group gap="xs">
            <SegmentedControl
              size="xs"
              value={days}
              onChange={setDays}
              data={[
                { value: '30', label: t('webCreativeLearning.days', { n: 30 }) },
                { value: '90', label: t('webCreativeLearning.days', { n: 90 }) },
                { value: '180', label: t('webCreativeLearning.days', { n: 180 }) },
              ]}
            />
            {canEdit && (
              <>
                <Button size="xs" variant="light" leftSection={<IconRefresh size={14} />} loading={busy === 'run'} onClick={run}>
                  {t('webCreativeLearning.run')}
                </Button>
                <Button size="xs" variant="subtle" leftSection={<IconSettings size={14} />} onClick={openSettings}>
                  {t('webCreativeLearning.settings')}
                </Button>
              </>
            )}
          </Group>
        </Group>

        {loading && !data && (
          <Group justify="center" py="lg">
            <Loader size="sm" />
          </Group>
        )}
        {error && (
          <Alert color="danger" title={t('webCreativeLearning.loadFailed')}>
            <Group justify="space-between">
              <Text size="sm">{error}</Text>
              <Button size="xs" variant="light" onClick={load}>
                {t('webCreativeLearning.retry')}
              </Button>
            </Group>
          </Alert>
        )}

        {data && data.creatives.length === 0 && !error && (
          <Text size="sm" c="dimmed">
            {t('webCreativeLearning.empty')}
          </Text>
        )}

        {data && data.creatives.length > 0 && (
          <>
            <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="xs">
              {[
                [t('webCreativeLearning.kAds'), String(data.totals.ads)],
                [t('webCreativeLearning.kSpend'), money(data.totals.spend)],
                [t('webCreativeLearning.kLeads'), String(data.totals.leads)],
                [t('webCreativeLearning.kQualified'), String(data.totals.qualified)],
                [t('webCreativeLearning.kSales'), `${data.totals.won} · ${money(data.totals.saleValue)}`],
                [t('webCreativeLearning.kJunk'), String(data.totals.junk)],
              ].map(([label, value]) => (
                <Card key={label} withBorder padding="xs" radius="md">
                  <Text size="xs" c="dimmed">
                    {label}
                  </Text>
                  <Text fw={600}>{value}</Text>
                </Card>
              ))}
            </SimpleGrid>

            <SegmentedControl
              value={tab}
              onChange={(v) => setTab(v as typeof tab)}
              data={[
                { value: 'report', label: t('webCreativeLearning.tabReport') },
                { value: 'creatives', label: t('webCreativeLearning.tabCreatives', { n: data.creatives.length }) },
                { value: 'proposals', label: t('webCreativeLearning.tabProposals', { n: proposals.length }) },
              ]}
            />

            {tab === 'report' && (
              <Stack gap="sm">
                <Alert color="gray" variant="light">
                  <Text size="xs">{t('webCreativeLearning.caveat')}</Text>
                </Alert>
                <FindingCard title={t('webCreativeLearning.withQualified')} empty={t('webCreativeLearning.noneYet', { n: findings.thin })}>
                  {findings.qualified.map((g) => (
                    <Finding key={`q:${g.key}:${g.value}`} text={attrLine(g, 'qualified')} verdict={g.qualified.verdict} t={t} />
                  ))}
                </FindingCard>
                <FindingCard title={t('webCreativeLearning.withSales')} empty={t('webCreativeLearning.noSalesYet')}>
                  {findings.sale.map((g) => (
                    <Finding key={`s:${g.key}:${g.value}`} text={attrLine(g, 'sale')} verdict={g.sale.verdict} t={t} />
                  ))}
                </FindingCard>
                <FindingCard title={t('webCreativeLearning.tired')} empty={t('webCreativeLearning.noTired')}>
                  {tired.map((r) => (
                    <Group key={r.adId} justify="space-between" wrap="nowrap">
                      <Text size="sm" lineClamp={2}>
                        {r.adName ?? r.adId}
                        {' · '}
                        {r.fatigue.frequency !== null ? t('webCreativeLearning.seenTimes', { n: r.fatigue.frequency }) : ''}{' '}
                        {r.fatigue.ctrEarly !== null && r.fatigue.ctrLate !== null ? t('webCreativeLearning.ctrFell', { from: pct(r.fatigue.ctrEarly), to: pct(r.fatigue.ctrLate) }) : ''}
                      </Text>
                      <Badge color={r.fatigue.state === 'tired' ? 'orange' : 'yellow'} variant="light">
                        {t(FATIGUE_KEY[r.fatigue.state])}
                      </Badge>
                    </Group>
                  ))}
                </FindingCard>
                <FindingCard title={t('webCreativeLearning.junk')} empty={t('webCreativeLearning.noJunk')}>
                  {junky.map((r) => (
                    <Finding key={r.adId} text={t('webCreativeLearning.junkLine', { ad: r.adName ?? r.adId, k: r.outcome.junk, n: r.outcome.leads })} verdict={r.vsRest.junk.verdict} t={t} />
                  ))}
                </FindingCard>
                <FindingCard title={t('webCreativeLearning.variety')} empty={t('webCreativeLearning.noVariety')}>
                  {variety.map((v) => (
                    <Stack key={v.adsetId} gap={2}>
                      <Text size="sm" fw={500}>
                        {t('webCreativeLearning.varietyLine', { adset: v.adsetName ?? v.adsetId, d: v.duplicatePairs.length, p: v.pairs })}
                      </Text>
                      <Group gap={4}>
                        <Text size="xs" c="dimmed">
                          {t('webCreativeLearning.missing')}
                        </Text>
                        {v.suggestions.map((s) => (
                          <Badge key={`${s.kind}:${s.value}`} size="xs" variant="outline">
                            {s.kind === 'family' ? s.value : valueText(s.value)}
                          </Badge>
                        ))}
                      </Group>
                    </Stack>
                  ))}
                </FindingCard>
              </Stack>
            )}

            {tab === 'creatives' && (
              <ScrollArea>
                <Table striped highlightOnHover verticalSpacing="xs" fz="xs" miw={980}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webCreativeLearning.colAd')}</Table.Th>
                      <Table.Th>{t('webCreativeLearning.colTags')}</Table.Th>
                      <Table.Th ta="right">{t('webCreativeLearning.kSpend')}</Table.Th>
                      <Table.Th ta="right">{t('webCreativeLearning.kLeads')}</Table.Th>
                      <Table.Th ta="right">{t('webCreativeLearning.colQualRate')}</Table.Th>
                      <Table.Th ta="right">{t('webCreativeLearning.colCostQual')}</Table.Th>
                      <Table.Th ta="right">{t('webCreativeLearning.kSales')}</Table.Th>
                      <Table.Th ta="right">{t('webCreativeLearning.kJunk')}</Table.Th>
                      <Table.Th>{t('webCreativeLearning.colVerdict')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {data.creatives.map((r) => (
                      <Table.Tr key={r.adId}>
                        <Table.Td>
                          <Group gap="xs" wrap="nowrap">
                            {r.thumbnailUrl ? (
                              <Image src={r.thumbnailUrl} w={44} h={44} radius="sm" fit="cover" alt="" />
                            ) : (
                              <Paper w={44} h={44} radius="sm" withBorder style={{ display: 'grid', placeItems: 'center' }}>
                                <IconPhoto size={16} color="var(--mantine-color-gray-5)" />
                              </Paper>
                            )}
                            <div style={{ minWidth: 0 }}>
                              <Text size="xs" fw={500} lineClamp={1}>
                                {r.adName ?? r.adId}
                              </Text>
                              <Text size="xs" c="dimmed" lineClamp={1}>
                                {r.hook ?? r.headline ?? r.adsetName ?? ''}
                              </Text>
                            </div>
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Group gap={4} maw={260}>
                            {tagBadge(r, 'format')}
                            {tagBadge(r, 'family')}
                            {tagBadge(r, 'hookType')}
                            {tagBadge(r, 'destination')}
                          </Group>
                        </Table.Td>
                        <Table.Td ta="right">{money(r.outcome.spend)}</Table.Td>
                        <Table.Td ta="right">{r.outcome.leads}</Table.Td>
                        <Table.Td ta="right">
                          <Tooltip label={t('webCreativeLearning.interval', { low: pct(r.outcome.qualifiedRate.low), high: pct(r.outcome.qualifiedRate.high) })}>
                            <span>{pct(r.outcome.qualifiedRate.rate)}</span>
                          </Tooltip>
                        </Table.Td>
                        <Table.Td ta="right">{money(r.outcome.costPerQualified.cost)}</Table.Td>
                        <Table.Td ta="right">{r.outcome.won ? `${r.outcome.won} · ${money(r.outcome.saleValue)}` : '0'}</Table.Td>
                        <Table.Td ta="right">{r.outcome.junk}</Table.Td>
                        <Table.Td>
                          <Group gap={4} wrap="nowrap">
                            <Badge size="xs" color={VERDICT_COLOR[r.vsRest.qualified.verdict]} variant="light">
                              {t(VERDICT_KEY[r.vsRest.qualified.verdict])}
                            </Badge>
                            {(r.fatigue.state === 'tired' || r.fatigue.state === 'tiring') && (
                              <Badge size="xs" color="orange" variant="outline">
                                {t(FATIGUE_KEY[r.fatigue.state])}
                              </Badge>
                            )}
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
                <Text size="xs" c="dimmed" mt="xs">
                  {t('webCreativeLearning.standingHelp')}
                </Text>
              </ScrollArea>
            )}

            {tab === 'proposals' && (
              <Stack gap="sm">
                {proposals.length === 0 && (
                  <Text size="sm" c="dimmed">
                    {t('webCreativeLearning.noProposals')}
                  </Text>
                )}
                {proposals.map((p) => (
                  <Card key={p.id} withBorder radius="md" padding="sm">
                    <Group justify="space-between" align="flex-start" wrap="nowrap">
                      <Group gap="sm" align="flex-start" wrap="nowrap" style={{ minWidth: 0 }}>
                        {p.brief.mediaUrl && <Image src={p.brief.mediaUrl} w={56} h={56} radius="sm" fit="cover" alt="" />}
                        <Stack gap={4} style={{ minWidth: 0 }}>
                          <Group gap={6}>
                            <Badge size="xs" variant="light">
                              {t(KIND_KEY[p.kind])}
                            </Badge>
                            <Text size="sm" fw={600} lineClamp={1}>
                              {p.brief.productName ?? data.creatives.find((c) => c.adId === p.adId)?.adName ?? p.adId ?? ''}
                            </Text>
                          </Group>
                          <Text size="xs" c="dimmed">
                            {proposalWhy(p, t, money, valueText)}
                          </Text>
                          {p.brief.headline && (
                            <Text size="xs" style={{ whiteSpace: 'pre-line' }}>
                              <b>{p.brief.headline}</b>
                              {'\n'}
                              {p.brief.primaryText}
                            </Text>
                          )}
                          {!!p.claims.removed?.length && (
                            <Text size="xs" c="orange">
                              {t('webCreativeLearning.removedClaims', { n: p.claims.removed.length })}
                            </Text>
                          )}
                        </Stack>
                      </Group>
                      {canEdit && (
                        <Stack gap={4}>
                          <Button
                            size="xs"
                            onClick={() => {
                              setEdit({ headline: p.brief.headline ?? '', primaryText: p.brief.primaryText ?? '' });
                              setAccepting(p);
                            }}
                          >
                            {t('webCreativeLearning.accept')}
                          </Button>
                          <Button size="xs" variant="subtle" color="gray" loading={busy === p.id} onClick={() => decide(p, 'dismiss')}>
                            {t('webCreativeLearning.dismiss')}
                          </Button>
                        </Stack>
                      )}
                    </Group>
                  </Card>
                ))}
              </Stack>
            )}
          </>
        )}
      </Stack>

      <Modal opened={!!accepting} onClose={() => setAccepting(null)} title={t('webCreativeLearning.acceptTitle')} size="lg">
        {accepting && (
          <Stack gap="sm">
            <Text size="sm">{accepting.kind === 'pause' ? t('webCreativeLearning.acceptPauseHelp') : accepting.kind === 'variety' ? t('webCreativeLearning.acceptVarietyHelp') : t('webCreativeLearning.acceptHelp')}</Text>
            {(accepting.kind === 'new_creative' || accepting.kind === 'refresh') && accepting.brief.headline !== undefined && (
              <>
                <TextInput label={t('webCreativeLearning.headline')} value={edit.headline} onChange={(e) => setEdit({ ...edit, headline: e.currentTarget.value })} />
                <Textarea label={t('webCreativeLearning.text')} autosize minRows={3} value={edit.primaryText} onChange={(e) => setEdit({ ...edit, primaryText: e.currentTarget.value })} />
                <Text size="xs" c="dimmed">
                  {t('webCreativeLearning.recheck')}
                </Text>
              </>
            )}
            {!!accepting.claims.removed?.length && (
              <Alert color="orange" variant="light" title={t('webCreativeLearning.removedTitle')}>
                <Stack gap={2}>
                  {accepting.claims.removed.map((r, i) => (
                    <Text key={i} size="xs">
                      “{r.sentence}”: {r.kind && CLAIM_KEY[r.kind] ? t(CLAIM_KEY[r.kind]) : t('webCreativeLearning.claim.other')}
                    </Text>
                  ))}
                </Stack>
              </Alert>
            )}
            {Array.isArray(accepting.brief.todo) && accepting.brief.todo.some((x: string) => !/^Stock/.test(x)) && <Text size="xs">{t('webCreativeLearning.todoVideo')}</Text>}
            {Array.isArray(accepting.brief.todo) && accepting.brief.todo.some((x: string) => /^Stock/.test(x)) && (
              <Text size="xs" c="orange">
                {t('webCreativeLearning.todoStock')}
              </Text>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setAccepting(null)}>
                {t('webCreativeLearning.cancel')}
              </Button>
              <Button loading={busy === accepting.id} onClick={() => decide(accepting, 'accept')}>
                {accepting.kind === 'new_creative' || accepting.kind === 'refresh' ? t('webCreativeLearning.makeDraft') : t('webCreativeLearning.accept')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal opened={!!tagEdit} onClose={() => setTagEdit(null)} title={t('webCreativeLearning.tagTitle')}>
        {tagEdit && (
          <Stack gap="sm">
            <Text size="sm">{tagEdit.row.adName ?? tagEdit.row.adId}</Text>
            {FIXED_VALUES[tagEdit.key] ? (
              <Select
                label={t(ATTR_KEY[tagEdit.key] ?? 'webCreativeLearning.attr.family')}
                data={FIXED_VALUES[tagEdit.key].map((v) => ({ value: v, label: valueText(v) }))}
                value={tagEdit.value || null}
                onChange={(v) => setTagEdit({ ...tagEdit, value: v ?? '' })}
                clearable
              />
            ) : (
              <TextInput label={t(ATTR_KEY[tagEdit.key] ?? 'webCreativeLearning.attr.family')} value={tagEdit.value} onChange={(e) => setTagEdit({ ...tagEdit, value: e.currentTarget.value })} />
            )}
            <Text size="xs" c="dimmed">
              {t('webCreativeLearning.tagHelp')}
            </Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setTagEdit(null)}>
                {t('webCreativeLearning.cancel')}
              </Button>
              <Button loading={busy === 'tag'} onClick={saveTag}>
                {t('webCreativeLearning.confirmTag')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal opened={!!settings} onClose={() => setSettings(null)} title={t('webCreativeLearning.settingsTitle')}>
        {settings && (
          <Stack gap="sm">
            <Switch label={t('webCreativeLearning.s.weeklyReport')} checked={settings.weeklyReport === true} onChange={(e) => setSettings({ ...settings, weeklyReport: e.currentTarget.checked })} />
            <Group grow>
              <Select
                label={t('webCreativeLearning.s.weeklyDay')}
                value={String(settings.weeklyDay)}
                onChange={(v) => setSettings({ ...settings, weeklyDay: Number(v) })}
                data={(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const).map((d, i) => ({ value: String(i + 1), label: t(`webCreativeLearning.d.${d}` as AppKey) }))}
              />
              <NumberInput label={t('webCreativeLearning.s.weeklyHour')} min={0} max={23} value={Number(settings.weeklyHour)} onChange={(v) => setSettings({ ...settings, weeklyHour: Number(v) })} />
            </Group>
            <Switch label={t('webCreativeLearning.s.aiTextTagging')} description={t('webCreativeLearning.s.costsAi')} checked={settings.aiTextTagging === true} onChange={(e) => setSettings({ ...settings, aiTextTagging: e.currentTarget.checked })} />
            <Switch label={t('webCreativeLearning.s.visionTagging')} description={t('webCreativeLearning.s.costsAi')} checked={settings.visionTagging === true} onChange={(e) => setSettings({ ...settings, visionTagging: e.currentTarget.checked })} />
            <Switch label={t('webCreativeLearning.s.aiProposalCopy')} description={t('webCreativeLearning.s.costsAi')} checked={settings.aiProposalCopy === true} onChange={(e) => setSettings({ ...settings, aiProposalCopy: e.currentTarget.checked })} />
            <SimpleGrid cols={2}>
              {(
                [
                  ['lookbackDays', 30, 365],
                  ['minLeads', 5, 500],
                  ['minEvents', 1, 100],
                  ['fatigueFrequency', 1.5, 10],
                  ['maxNewBriefs', 0, 10],
                  ['maxVisionReads', 0, 200],
                ] as const
              ).map(([k, min, max]) => (
                <NumberInput key={k} label={t(`webCreativeLearning.s.${k}` as AppKey)} min={min} max={max} decimalScale={k === 'fatigueFrequency' ? 1 : 0} value={Number(settings[k])} onChange={(v) => setSettings({ ...settings, [k]: Number(v) })} />
              ))}
            </SimpleGrid>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setSettings(null)}>
                {t('webCreativeLearning.cancel')}
              </Button>
              <Button loading={busy === 'settings'} onClick={saveSettings}>
                {t('webCreativeLearning.save')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Paper>
  );
}

type TFn = ReturnType<typeof useT>['t'];

function FindingCard({ title, empty, children }: { title: string; empty: string; children: React.ReactNode }) {
  const items = Array.isArray(children) ? children.filter(Boolean) : children ? [children] : [];
  return (
    <Card withBorder radius="md" padding="sm">
      <Text size="sm" fw={600} mb={6}>
        {title}
      </Text>
      <Stack gap={6}>
        {items.length ? (
          items
        ) : (
          <Text size="xs" c="dimmed">
            {empty}
          </Text>
        )}
      </Stack>
    </Card>
  );
}

function Finding({ text, verdict, t }: { text: string; verdict: Verdict; t: TFn }) {
  return (
    <Group justify="space-between" wrap="nowrap" gap="xs">
      <Text size="sm">{text}</Text>
      <Badge size="xs" color={VERDICT_COLOR[verdict]} variant="light" style={{ flexShrink: 0 }}>
        {t(VERDICT_KEY[verdict])}
      </Badge>
    </Group>
  );
}

function proposalWhy(p: Proposal, t: TFn, money: (v: number | null) => string, valueText: (v: string | null) => string): string {
  const e = p.evidence ?? {};
  if (p.kind === 'new_creative')
    return t('webCreativeLearning.whyNew', {
      family: p.brief.family ?? '',
      n: e.familySales ?? 0,
      value: money(e.familySaleValue ?? 0),
      hook: valueText(p.brief.hookType ?? null),
      format: valueText(p.brief.format ?? null),
    });
  if (p.kind === 'pause')
    return e.junk > 0 ? t('webCreativeLearning.whyPauseJunk', { k: e.junk, n: e.leads }) : t('webCreativeLearning.whyPauseQual', { n: e.leads });
  if (p.kind === 'refresh')
    return t('webCreativeLearning.whyRefresh', {
      freq: e.fatigue?.frequency ?? '–',
      from: pct(e.fatigue?.ctrEarly),
      to: pct(e.fatigue?.ctrLate),
    });
  return t('webCreativeLearning.whyVariety', { d: Array.isArray(e.duplicatePairs) ? e.duplicatePairs.length : 0, p: e.pairs ?? 0 });
}
