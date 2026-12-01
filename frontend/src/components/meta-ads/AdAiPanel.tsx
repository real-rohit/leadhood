'use client';

/**
 * Meta 360 C7 — the "Ad leads: speed, score and AI" block of the Meta Ads page:
 * speed to lead, the hot / warm / cold ad lead score, per-ad playbooks and the Ad AI settings.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconBolt,
  IconClockHour4,
  IconFlame,
  IconHourglassHigh,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react';
import Link from 'next/link';
import api from '@/utils/api';
import { useT, type AppKey, type AppT } from '@/i18n/app';

export type SpeedStats = {
  leads: number;
  replied: number;
  waiting: number;
  aiFirst: number;
  humanFirst: number;
  medianFirstReplySeconds: number | null;
  avgFirstReplySeconds: number | null;
  within5MinPct: number | null;
  qualified: number;
  avgHoursToQualified: number | null;
  visited: number;
  avgDaysToVisit: number | null;
  orders: number;
  avgDaysToOrder: number | null;
  hot: number;
  warm: number;
  cold: number;
};
export type SpeedRow = SpeedStats & { objectId: string; objectName: string | null };
export type SpeedReport = {
  summary: SpeedStats;
  byCampaign: SpeedRow[];
  byAdset: SpeedRow[];
  byAd: SpeedRow[];
};

type Band = 'hot' | 'warm' | 'cold';
type Level = 'campaign' | 'adset' | 'ad';
type Settings = {
  adContextInReplies: boolean;
  usePlaybooks: boolean;
  scoring: boolean;
  hotThreshold: number;
  warmThreshold: number;
};
type ScoreReason = { key: string; points: number; text: string };
type ScoredLead = {
  leadId: string;
  name: string | null;
  phone: string | null;
  ownerName: string | null;
  stageName: string | null;
  score: number;
  band: Band;
  reasons: ScoreReason[];
  campaignName: string | null;
  adName: string | null;
};
type ScoresResponse = {
  settings: Settings;
  counts: Record<Band, number>;
  total: number;
  leads: ScoredLead[];
};
type Playbook = {
  id: string;
  level: Level;
  objectId: string;
  objectName: string | null;
  product: string | null;
  offer: string | null;
  priceRange: string | null;
  playbook: string | null;
  enabled: boolean;
};
type PlaybookTarget = { level: Level; objectId: string; objectName: string | null; leads: number };
type PlaybooksResponse = { playbooks: Playbook[]; targets: PlaybookTarget[] };

const BAND_COLOR: Record<Band, string> = { hot: 'danger', warm: 'warning', cold: 'neutral' };
const BAND_KEY: Record<Band, AppKey> = {
  hot: 'webAdAi.score.hot',
  warm: 'webAdAi.score.warm',
  cold: 'webAdAi.score.cold',
};
const LEVEL_KEY: Record<Level, AppKey> = {
  campaign: 'webAdAi.pb.levelCampaign',
  adset: 'webAdAi.pb.levelAdset',
  ad: 'webAdAi.pb.levelAd',
};

/** "45 sec", "12 min", "3.5 h", "2 days" — the shortest unit that reads well. */
export function durationText(t: AppT, seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds)) return '—';
  const r = (n: number) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);
  if (seconds < 90) return t('webAdAi.dur.sec', { n: Math.round(seconds) });
  if (seconds < 90 * 60) return t('webAdAi.dur.min', { n: r(seconds / 60) });
  if (seconds < 48 * 3600) return t('webAdAi.dur.hours', { n: r(seconds / 3600) });
  return t('webAdAi.dur.days', { n: r(seconds / 86400) });
}

const hoursText = (t: AppT, h: number | null | undefined) => (h == null ? '—' : durationText(t, h * 3600));
const daysText = (t: AppT, d: number | null | undefined) => (d == null ? '—' : durationText(t, d * 86400));

/** Slow first replies lose ad leads: green within 5 minutes, amber within an hour, red after. */
function replyColor(seconds: number | null | undefined) {
  if (seconds == null) return undefined;
  return seconds <= 300 ? 'success' : seconds <= 3600 ? 'warning' : 'danger';
}

function reasonLabel(t: AppT, r: ScoreReason): string {
  const key = `webAdAi.reason.${r.key}` as AppKey;
  const text = t(key);
  // An unknown key comes back as the key itself: fall back to the server's English text.
  return text === key ? r.text : text;
}

function StatCard({ icon, label, value, detail, color }: { icon: React.ReactNode; label: string; value: string; detail?: string; color?: string }) {
  return (
    <Card withBorder padding="md" radius="md">
      <Group gap="xs" mb={4} wrap="nowrap">
        {icon}
        <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
          {label}
        </Text>
      </Group>
      <Text fw={700} size="xl" c={color}>
        {value}
      </Text>
      {detail && (
        <Text size="xs" c="dimmed">
          {detail}
        </Text>
      )}
    </Card>
  );
}

export function AdAiPanel({
  organizationId,
  from,
  to,
  tz,
  speed,
  canEdit,
}: {
  organizationId: string;
  from: string;
  to: string;
  tz: string;
  /** Loaded by the page (its tables show the first-reply column too). */
  speed: SpeedReport | null;
  /** Owner / admin: may change settings, playbooks and refresh scores. */
  canEdit: boolean;
}) {
  const { t } = useT();
  const base = `/organizations/${organizationId}/meta-ads/ad-ai`;
  const num = (n: number | null | undefined) => (n == null ? '—' : new Intl.NumberFormat('en-IN').format(n));

  const [level, setLevel] = useState<Level>('campaign');
  const [band, setBand] = useState<Band | 'all'>('hot');
  const [scores, setScores] = useState<ScoresResponse | null>(null);
  const [scoresLoading, setScoresLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [hot, setHot] = useState<number | string>(60);
  const [warm, setWarm] = useState<number | string>(30);
  const [savingSettings, setSavingSettings] = useState(false);
  const [books, setBooks] = useState<PlaybooksResponse | null>(null);
  const [editing, setEditing] = useState<Partial<Playbook> | null>(null);
  const [savingBook, setSavingBook] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Playbook | null>(null);

  const fail = useCallback(
    (title: string, err: any) =>
      notifications.show({ title, message: err?.message || t('webAdAi.ownerOnly'), color: 'danger' }),
    [t],
  );

  const loadScores = useCallback(async () => {
    setScoresLoading(true);
    try {
      const res = await api.get<ScoresResponse>(`${base}/scores`, {
        from,
        to,
        tz,
        limit: 25,
        ...(band === 'all' ? {} : { band }),
      });
      setScores(res);
    } catch {
      setScores(null);
    } finally {
      setScoresLoading(false);
    }
  }, [base, from, to, tz, band]);

  const loadBooks = useCallback(async () => {
    try {
      setBooks(await api.get<PlaybooksResponse>(`${base}/playbooks`));
    } catch {
      setBooks(null);
    }
  }, [base]);

  useEffect(() => {
    loadScores();
  }, [loadScores]);

  useEffect(() => {
    loadBooks();
    api
      .get<Settings>(`${base}/settings`)
      .then((s) => {
        setSettings(s);
        setHot(s.hotThreshold);
        setWarm(s.warmThreshold);
      })
      .catch(() => setSettings(null));
  }, [base, loadBooks]);

  const patchSettings = async (patch: Partial<Settings>) => {
    const prev = settings;
    if (prev) setSettings({ ...prev, ...patch });
    setSavingSettings(true);
    try {
      const next = await api.patch<Settings>(`${base}/settings`, patch);
      setSettings(next);
      setHot(next.hotThreshold);
      setWarm(next.warmThreshold);
      notifications.show({ message: t('webAdAi.saved'), color: 'success' });
      if ('scoring' in patch || 'hotThreshold' in patch || 'warmThreshold' in patch) loadScores();
    } catch (err: any) {
      setSettings(prev);
      fail(t('webAdAi.saveFailed'), err);
    } finally {
      setSavingSettings(false);
    }
  };

  const thresholdsValid =
    Number(hot) >= 1 && Number(hot) <= 100 && Number(warm) >= 1 && Number(warm) < Number(hot);
  const thresholdsChanged =
    !!settings && (Number(hot) !== settings.hotThreshold || Number(warm) !== settings.warmThreshold);

  const refreshScores = async () => {
    setRefreshing(true);
    try {
      const res = await api.post<{ scored: number; becameHot: number }>(`${base}/scores/refresh`, {});
      notifications.show({
        message: t('webAdAi.score.refreshed', { n: res.scored, hot: res.becameHot }),
        color: 'success',
      });
      await loadScores();
    } catch (err: any) {
      fail(t('webAdAi.saveFailed'), err);
    } finally {
      setRefreshing(false);
    }
  };

  const bookHasText = (b: Partial<Playbook> | null) =>
    !!b && [b.product, b.offer, b.priceRange, b.playbook].some((v) => (v || '').trim().length > 0);

  const saveBook = async () => {
    if (!editing) return;
    if (!editing.level || !editing.objectId) {
      notifications.show({ message: t('webAdAi.pb.pickTarget'), color: 'warning' });
      return;
    }
    if (!bookHasText(editing)) {
      notifications.show({ message: t('webAdAi.pb.needText'), color: 'warning' });
      return;
    }
    setSavingBook(true);
    try {
      await api.put(`${base}/playbooks`, {
        level: editing.level,
        objectId: editing.objectId,
        objectName: editing.objectName ?? undefined,
        product: editing.product ?? '',
        offer: editing.offer ?? '',
        priceRange: editing.priceRange ?? '',
        playbook: editing.playbook ?? '',
        enabled: editing.enabled !== false,
      });
      notifications.show({ message: t('webAdAi.saved'), color: 'success' });
      setEditing(null);
      await loadBooks();
    } catch (err: any) {
      fail(t('webAdAi.saveFailed'), err);
    } finally {
      setSavingBook(false);
    }
  };

  const deleteBook = async () => {
    if (!confirmDelete) return;
    setSavingBook(true);
    try {
      await api.delete(`${base}/playbooks/${confirmDelete.id}`);
      notifications.show({ message: t('webAdAi.pb.deleted'), color: 'success' });
      setConfirmDelete(null);
      await loadBooks();
    } catch (err: any) {
      fail(t('webAdAi.saveFailed'), err);
    } finally {
      setSavingBook(false);
    }
  };

  const targetOptions = useMemo(() => {
    const taken = new Set((books?.playbooks || []).map((p) => `${p.level}:${p.objectId}`));
    return (['campaign', 'adset', 'ad'] as Level[])
      .map((lv) => ({
        group: t(LEVEL_KEY[lv]),
        items: (books?.targets || [])
          .filter((x) => x.level === lv && !taken.has(`${x.level}:${x.objectId}`))
          .map((x) => ({
            value: `${x.level}:${x.objectId}`,
            label: `${x.objectName || x.objectId}${x.leads ? ` · ${t('webAdAi.pb.nLeads', { n: x.leads })}` : ''}`,
          })),
      }))
      .filter((g) => g.items.length > 0);
  }, [books, t]);

  const s = speed?.summary;
  const speedRows = speed ? (level === 'campaign' ? speed.byCampaign : level === 'adset' ? speed.byAdset : speed.byAd) : [];

  return (
    <Stack gap="md">
      <div>
        <Title order={4}>{t('webAdAi.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('webAdAi.intro')}
        </Text>
      </div>

      {/* ── Speed to lead ── */}
      <Card withBorder padding="md" radius="md">
        <Stack gap="sm">
          <div>
            <Title order={5}>{t('webAdAi.speed.title')}</Title>
            <Text size="xs" c="dimmed">
              {t('webAdAi.speed.help')}
            </Text>
          </div>
          {!s ? (
            <Text size="sm" c="dimmed">
              {t('webAdAi.speed.empty')}
            </Text>
          ) : (
            <>
              <SimpleGrid cols={{ base: 1, xs: 2, md: 3, lg: 6 }}>
                <StatCard
                  icon={<IconBolt size={16} />}
                  label={t('webAdAi.speed.medianReply')}
                  value={durationText(t, s.medianFirstReplySeconds)}
                  color={replyColor(s.medianFirstReplySeconds)}
                  detail={t('webAdAi.speed.repliedOf', { replied: num(s.replied), leads: num(s.leads) })}
                />
                <StatCard
                  icon={<IconClockHour4 size={16} />}
                  label={t('webAdAi.speed.within5')}
                  value={s.within5MinPct != null ? `${s.within5MinPct}%` : '—'}
                  detail={t('webAdAi.speed.firstBy', { ai: num(s.aiFirst), team: num(s.humanFirst) })}
                />
                <StatCard
                  icon={<IconHourglassHigh size={16} />}
                  label={t('webAdAi.speed.waiting')}
                  value={num(s.waiting)}
                  color={s.waiting > 0 ? 'danger' : undefined}
                  detail={t('webAdAi.speed.waitingHelp')}
                />
                <StatCard
                  icon={null}
                  label={t('webAdAi.speed.toQualified')}
                  value={hoursText(t, s.avgHoursToQualified)}
                  detail={t('webAdAi.speed.nReached', { n: num(s.qualified) })}
                />
                <StatCard
                  icon={null}
                  label={t('webAdAi.speed.toVisit')}
                  value={daysText(t, s.avgDaysToVisit)}
                  detail={t('webAdAi.speed.nReached', { n: num(s.visited) })}
                />
                <StatCard
                  icon={null}
                  label={t('webAdAi.speed.toOrder')}
                  value={daysText(t, s.avgDaysToOrder)}
                  detail={t('webAdAi.speed.nReached', { n: num(s.orders) })}
                />
              </SimpleGrid>

              <SegmentedControl
                size="xs"
                value={level}
                onChange={(v) => setLevel(v as Level)}
                data={[
                  { value: 'campaign', label: t('webAdAi.speed.byCampaign') },
                  { value: 'adset', label: t('webAdAi.speed.byAdset') },
                  { value: 'ad', label: t('webAdAi.speed.byAd') },
                ]}
                style={{ alignSelf: 'flex-start' }}
              />
              <Table.ScrollContainer minWidth={960}>
                <Table striped highlightOnHover>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webAdAi.speed.colName')}</Table.Th>
                      <Table.Th ta="right">{t('webAdAi.speed.colLeads')}</Table.Th>
                      <Table.Th ta="right">{t('webAdAi.speed.colFirstReply')}</Table.Th>
                      <Table.Th ta="right">{t('webAdAi.speed.colWithin5')}</Table.Th>
                      <Table.Th ta="right">{t('webAdAi.speed.colWaiting')}</Table.Th>
                      <Table.Th ta="right">{t('webAdAi.speed.colToQualified')}</Table.Th>
                      <Table.Th ta="right">{t('webAdAi.speed.colToVisit')}</Table.Th>
                      <Table.Th ta="right">{t('webAdAi.speed.colToOrder')}</Table.Th>
                      <Table.Th>{t('webAdAi.speed.colScore')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {speedRows.length === 0 ? (
                      <Table.Tr>
                        <Table.Td colSpan={9}>
                          <Text size="sm" c="dimmed">
                            {t('webAdAi.speed.empty')}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ) : (
                      speedRows.slice(0, 50).map((r) => (
                        <Table.Tr key={r.objectId}>
                          <Table.Td>
                            <Text size="sm" fw={500} lineClamp={1}>
                              {r.objectName || (r.objectId === 'unknown' ? t('webAdAi.speed.untitled') : r.objectId)}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">{num(r.leads)}</Table.Td>
                          <Table.Td ta="right">
                            <Text size="sm" fw={600} c={replyColor(r.medianFirstReplySeconds)}>
                              {durationText(t, r.medianFirstReplySeconds)}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">{r.within5MinPct != null ? `${r.within5MinPct}%` : '—'}</Table.Td>
                          <Table.Td ta="right">
                            <Text size="sm" c={r.waiting > 0 ? 'danger' : undefined}>
                              {num(r.waiting)}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">{hoursText(t, r.avgHoursToQualified)}</Table.Td>
                          <Table.Td ta="right">{daysText(t, r.avgDaysToVisit)}</Table.Td>
                          <Table.Td ta="right">{daysText(t, r.avgDaysToOrder)}</Table.Td>
                          <Table.Td>
                            <Group gap={4} wrap="nowrap">
                              {(['hot', 'warm', 'cold'] as Band[]).map((b) => (
                                // flexShrink 0: in a narrow window the counts were squeezed to "…".
                                <Tooltip key={b} label={t(BAND_KEY[b])}>
                                  <Badge size="sm" variant="light" color={BAND_COLOR[b]} style={{ flexShrink: 0, overflow: 'visible' }}>
                                    {r[b]}
                                  </Badge>
                                </Tooltip>
                              ))}
                            </Group>
                          </Table.Td>
                        </Table.Tr>
                      ))
                    )}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            </>
          )}
        </Stack>
      </Card>

      {/* ── Ad lead score ── */}
      <Card withBorder padding="md" radius="md">
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start">
            <div style={{ flex: 1, minWidth: 240 }}>
              <Group gap="xs">
                <IconFlame size={18} />
                <Title order={5}>{t('webAdAi.score.title')}</Title>
              </Group>
              <Text size="xs" c="dimmed">
                {t('webAdAi.score.help')}
              </Text>
            </div>
            {canEdit && (
              <Button
                size="xs"
                variant="light"
                leftSection={<IconRefresh size={14} />}
                loading={refreshing}
                disabled={settings?.scoring === false}
                onClick={refreshScores}
              >
                {t('webAdAi.score.refresh')}
              </Button>
            )}
          </Group>

          {settings?.scoring === false ? (
            <Alert color="neutral">{t('webAdAi.score.off')}</Alert>
          ) : (
            <>
              <SegmentedControl
                size="xs"
                value={band}
                onChange={(v) => setBand(v as Band | 'all')}
                data={[
                  ...(['hot', 'warm', 'cold'] as Band[]).map((b) => ({
                    value: b,
                    label: `${t(BAND_KEY[b])}${scores ? ` ${scores.counts[b]}` : ''}`,
                  })),
                  { value: 'all', label: t('webAdAi.score.all') },
                ]}
                style={{ alignSelf: 'flex-start' }}
              />
              {scoresLoading && !scores ? (
                <Center py="md">
                  <Loader size="sm" />
                </Center>
              ) : !scores || scores.leads.length === 0 ? (
                <Text size="sm" c="dimmed">
                  {t('webAdAi.score.empty')}
                </Text>
              ) : (
                <>
                  <Table.ScrollContainer minWidth={760}>
                    <Table striped highlightOnHover>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>{t('webAdAi.score.colLead')}</Table.Th>
                          <Table.Th>{t('webAdAi.score.colScore')}</Table.Th>
                          <Table.Th>{t('webAdAi.score.colWhy')}</Table.Th>
                          <Table.Th>{t('webAdAi.score.colAd')}</Table.Th>
                          <Table.Th>{t('webAdAi.score.colOwner')}</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {scores.leads.map((l) => (
                          <Table.Tr key={l.leadId}>
                            <Table.Td>
                              <Anchor component={Link} href={`/dashboard/leads/${l.leadId}`} size="sm" fw={500}>
                                {l.name || l.phone || l.leadId.slice(0, 8)}
                              </Anchor>
                              <Text size="xs" c="dimmed">
                                {[l.phone, l.stageName].filter(Boolean).join(' · ') || '—'}
                              </Text>
                            </Table.Td>
                            <Table.Td style={{ whiteSpace: 'nowrap' }}>
                              <Badge color={BAND_COLOR[l.band]} variant="light" style={{ maxWidth: 'none' }}>
                                {t(BAND_KEY[l.band])} {l.score}
                              </Badge>
                            </Table.Td>
                            <Table.Td>
                              <Group gap={4}>
                                {l.reasons.slice(0, 5).map((r) => (
                                  <Badge
                                    key={r.key}
                                    size="sm"
                                    variant="outline"
                                    color={r.points < 0 ? 'danger' : 'neutral'}
                                    tt="none"
                                  >
                                    {reasonLabel(t, r)}
                                    {r.points ? ` ${r.points > 0 ? '+' : ''}${r.points}` : ''}
                                  </Badge>
                                ))}
                              </Group>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" lineClamp={2}>
                                {[l.campaignName, l.adName].filter(Boolean).join(' / ') || '—'}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" c={l.ownerName ? undefined : 'dimmed'}>
                                {l.ownerName || t('webAdAi.score.noOwner')}
                              </Text>
                            </Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Table.ScrollContainer>
                  {scores.total > scores.leads.length && (
                    <Text size="xs" c="dimmed">
                      {t('webAdAi.score.showing', { n: scores.leads.length, total: scores.total })}
                    </Text>
                  )}
                </>
              )}
            </>
          )}
          <Text size="xs" c="dimmed">
            {t('webAdAi.score.routeHint')}{' '}
            <Anchor component={Link} href="/dashboard/settings/lead-routing" size="xs">
              {t('webAdAi.score.routeLink')}
            </Anchor>
            {' · '}
            {t('webAdAi.score.capiHint')}{' '}
            <Anchor component={Link} href="/dashboard/settings/meta-ads" size="xs">
              {t('webAdAi.score.capiLink')}
            </Anchor>
          </Text>
        </Stack>
      </Card>

      {/* ── Playbooks ── */}
      <Card withBorder padding="md" radius="md">
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start">
            <div style={{ flex: 1, minWidth: 240 }}>
              <Title order={5}>{t('webAdAi.pb.title')}</Title>
              <Text size="xs" c="dimmed">
                {t('webAdAi.pb.help')}
              </Text>
            </div>
            {canEdit && (
              <Button
                size="xs"
                leftSection={<IconPlus size={14} />}
                onClick={() => setEditing({ enabled: true })}
              >
                {t('webAdAi.pb.add')}
              </Button>
            )}
          </Group>
          {!books?.playbooks.length ? (
            <Text size="sm" c="dimmed">
              {t('webAdAi.pb.empty')}
            </Text>
          ) : (
            <Stack gap="xs">
              {books.playbooks.map((p) => (
                <Card key={p.id} withBorder padding="sm" radius="md">
                  <Group justify="space-between" align="flex-start" wrap="nowrap">
                    <div style={{ minWidth: 0 }}>
                      <Group gap="xs">
                        <Badge size="sm" variant="light">
                          {t(LEVEL_KEY[p.level])}
                        </Badge>
                        <Text size="sm" fw={600} lineClamp={1}>
                          {p.objectName || p.objectId}
                        </Text>
                        {!p.enabled && (
                          <Badge size="sm" color="neutral" variant="outline">
                            {t('webAdAi.pb.off')}
                          </Badge>
                        )}
                      </Group>
                      <Text size="xs" c="dimmed" lineClamp={3} mt={4}>
                        {[p.product, p.offer, p.priceRange, p.playbook].filter(Boolean).join(' · ')}
                      </Text>
                    </div>
                    {canEdit && (
                      <Group gap={4} wrap="nowrap">
                        <ActionIcon variant="subtle" aria-label={t('webAdAi.pb.edit')} onClick={() => setEditing(p)}>
                          <IconPencil size={16} />
                        </ActionIcon>
                        <ActionIcon
                          variant="subtle"
                          color="danger"
                          aria-label={t('webAdAi.pb.delete')}
                          onClick={() => setConfirmDelete(p)}
                        >
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Group>
                    )}
                  </Group>
                </Card>
              ))}
            </Stack>
          )}
        </Stack>
      </Card>

      {/* ── Settings ── */}
      {settings && (
        <Card withBorder padding="md" radius="md">
          <Stack gap="sm">
            <Title order={5}>{t('webAdAi.set.title')}</Title>
            <Switch
              label={t('webAdAi.set.adContext')}
              description={t('webAdAi.set.adContextHelp')}
              checked={settings.adContextInReplies}
              disabled={!canEdit || savingSettings}
              onChange={(e) => patchSettings({ adContextInReplies: e.currentTarget.checked })}
            />
            <Switch
              label={t('webAdAi.set.usePlaybooks')}
              description={t('webAdAi.set.usePlaybooksHelp')}
              checked={settings.usePlaybooks}
              disabled={!canEdit || savingSettings || !settings.adContextInReplies}
              onChange={(e) => patchSettings({ usePlaybooks: e.currentTarget.checked })}
            />
            <Switch
              label={t('webAdAi.set.scoring')}
              description={t('webAdAi.set.scoringHelp')}
              checked={settings.scoring}
              disabled={!canEdit || savingSettings}
              onChange={(e) => patchSettings({ scoring: e.currentTarget.checked })}
            />
            <Group align="flex-end">
              <NumberInput
                label={t('webAdAi.set.hot')}
                value={hot}
                onChange={setHot}
                min={2}
                max={100}
                allowDecimal={false}
                w={150}
                disabled={!canEdit || !settings.scoring}
              />
              <NumberInput
                label={t('webAdAi.set.warm')}
                value={warm}
                onChange={setWarm}
                min={1}
                max={99}
                allowDecimal={false}
                w={150}
                disabled={!canEdit || !settings.scoring}
              />
              {canEdit && (
                <Button
                  variant="light"
                  loading={savingSettings}
                  disabled={!thresholdsChanged || !thresholdsValid}
                  onClick={() => patchSettings({ hotThreshold: Number(hot), warmThreshold: Number(warm) })}
                >
                  {t('webAdAi.set.save')}
                </Button>
              )}
            </Group>
            {!thresholdsValid && (
              <Text size="xs" c="danger">
                {t('webAdAi.set.thresholdError')}
              </Text>
            )}
          </Stack>
        </Card>
      )}

      <Modal
        opened={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? t('webAdAi.pb.edit') : t('webAdAi.pb.add')}
        size="lg"
      >
        {editing && (
          <Stack gap="sm">
            {editing.id ? (
              <Group gap="xs">
                <Badge size="sm" variant="light">
                  {t(LEVEL_KEY[editing.level as Level])}
                </Badge>
                <Text size="sm" fw={600}>
                  {editing.objectName || editing.objectId}
                </Text>
              </Group>
            ) : (
              <Select
                label={t('webAdAi.pb.target')}
                placeholder={targetOptions.length ? t('webAdAi.pb.targetPlaceholder') : t('webAdAi.pb.noTargets')}
                data={targetOptions}
                value={editing.level && editing.objectId ? `${editing.level}:${editing.objectId}` : null}
                onChange={(v) => {
                  if (!v) return setEditing({ ...editing, level: undefined, objectId: undefined, objectName: undefined });
                  const i = v.indexOf(':');
                  const lv = v.slice(0, i) as Level;
                  const id = v.slice(i + 1);
                  const target = books?.targets.find((x) => x.level === lv && x.objectId === id);
                  setEditing({ ...editing, level: lv, objectId: id, objectName: target?.objectName || null });
                }}
                searchable
                required
              />
            )}
            <TextInput
              label={t('webAdAi.pb.product')}
              placeholder={t('webAdAi.pb.productPlaceholder')}
              maxLength={300}
              value={editing.product || ''}
              onChange={(e) => setEditing({ ...editing, product: e.currentTarget.value })}
            />
            <Textarea
              label={t('webAdAi.pb.offer')}
              placeholder={t('webAdAi.pb.offerPlaceholder')}
              maxLength={1000}
              autosize
              minRows={2}
              value={editing.offer || ''}
              onChange={(e) => setEditing({ ...editing, offer: e.currentTarget.value })}
            />
            <TextInput
              label={t('webAdAi.pb.priceRange')}
              placeholder={t('webAdAi.pb.priceRangePlaceholder')}
              maxLength={300}
              value={editing.priceRange || ''}
              onChange={(e) => setEditing({ ...editing, priceRange: e.currentTarget.value })}
            />
            <Textarea
              label={t('webAdAi.pb.playbook')}
              description={t('webAdAi.pb.playbookHint')}
              placeholder={t('webAdAi.pb.playbookPlaceholder')}
              maxLength={3000}
              autosize
              minRows={4}
              maxRows={12}
              value={editing.playbook || ''}
              onChange={(e) => setEditing({ ...editing, playbook: e.currentTarget.value })}
            />
            <Switch
              label={t('webAdAi.pb.enabled')}
              checked={editing.enabled !== false}
              onChange={(e) => setEditing({ ...editing, enabled: e.currentTarget.checked })}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(null)}>
                {t('app.cancel')}
              </Button>
              <Button loading={savingBook} onClick={saveBook}>
                {t('app.save')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal opened={!!confirmDelete} onClose={() => setConfirmDelete(null)} title={t('webAdAi.pb.delete')} size="sm">
        <Stack gap="md">
          <Text size="sm">{t('webAdAi.pb.deleteConfirm')}</Text>
          <Text size="sm" fw={600}>
            {confirmDelete?.objectName || confirmDelete?.objectId}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmDelete(null)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" loading={savingBook} onClick={deleteBook}>
              {t('webAdAi.pb.delete')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
