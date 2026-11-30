'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  Card,
  Badge,
  Modal,
  TextInput,
  Textarea,
  Select,
  MultiSelect,
  SegmentedControl,
  SimpleGrid,
  Collapse,
  Paper,
  Loader,
  Anchor,
  Alert,
  UnstyledButton,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  IconAlertTriangle,
  IconArrowDownRight,
  IconArrowLeft,
  IconArrowRight,
  IconArrowUpRight,
  IconCheck,
  IconEdit,
  IconExternalLink,
  IconGitPullRequest,
  IconInfoCircle,
  IconPlus,
  IconX,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

type MistakeStatus = 'open' | 'needs_review' | 'proposed' | 'fixed' | 'wont_fix';
type MistakeKind = 'rule' | 'knowledge' | 'code' | 'setting' | 'segment' | 'guard';
type MistakeSource = 'galti_zero' | 'validate_block' | 'agent_takeover' | 'coach' | 'manual' | 'segment_correction';

interface AiMistake {
  id: string;
  conversationId: string | null;
  messageId: string | null;
  kind: MistakeKind | null;
  clusterKey: string | null;
  description: string;
  evidence: string | null;
  source: MistakeSource;
  status: MistakeStatus;
  reviewId: string | null;
  ruleId: string | null;
  createdAt: string;
}

interface MistakeCluster {
  clusterKey: string;
  kind: MistakeKind | null;
  recent: number;
  previous: number;
  open: number;
  sources: MistakeSource[];
  reviewIds: string[];
  ruleIds: string[];
  lastAt: string;
}

/** Mistakes without a cluster key are grouped under this key by the backend. */
export const NO_CLUSTER_KEY = '(none)';

const STATUS: Record<MistakeStatus, { key: AppKey; color: string }> = {
  open: { key: 'webAi.mistakes.statusOpen', color: 'danger' },
  needs_review: { key: 'webAi.mistakes.statusNeedsReview', color: 'warning' },
  proposed: { key: 'webAi.mistakes.statusProposed', color: 'info' },
  fixed: { key: 'webAi.mistakes.statusFixed', color: 'success' },
  wont_fix: { key: 'webAi.mistakes.statusWontFix', color: 'neutral' },
};

const KIND: Record<MistakeKind, { key: AppKey; color: string }> = {
  rule: { key: 'webAi.mistakes.kindRule', color: 'primary' },
  knowledge: { key: 'webAi.mistakes.kindKnowledge', color: 'info' },
  code: { key: 'webAi.mistakes.kindCode', color: 'danger' },
  setting: { key: 'webAi.mistakes.kindSetting', color: 'caution' },
  segment: { key: 'webAi.mistakes.kindSegment', color: 'info' },
  guard: { key: 'webAi.mistakes.kindGuard', color: 'caution' },
};

const SOURCE: Record<MistakeSource, AppKey> = {
  galti_zero: 'webAi.mistakes.srcGaltiZero',
  validate_block: 'webAi.mistakes.srcValidate',
  agent_takeover: 'webAi.mistakes.srcTakeover',
  coach: 'webAi.mistakes.srcCoach',
  manual: 'webAi.mistakes.srcManual',
  segment_correction: 'webAi.mistakes.srcSegmentCorrection',
};

const DEFAULT_STATUSES: MistakeStatus[] = ['open', 'needs_review'];

/** "rule:quoted-usd-to-domestic" → "Quoted usd to domestic" (the kind badge already shows the prefix). */
export function clusterDisplayName(key: string | null | undefined, noClusterLabel: string): string {
  if (!key || key === NO_CLUSTER_KEY) return noClusterLabel;
  const name = key.replace(/^[a-z_]+:/i, '').replace(/[-_]+/g, ' ').trim();
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : key;
}

const asList = <T,>(res: any): T[] => (Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : []);

export function AiMistakesComponent({
  initialCluster,
  onInitialClusterUsed,
}: {
  /** Open this cluster right away (link from an AI Brain proposal). */
  initialCluster?: string | null;
  onInitialClusterUsed?: () => void;
}) {
  const { t, locale } = useT();
  const queryClient = useQueryClient();

  const [days, setDays] = useState('7');
  const [statuses, setStatuses] = useState<string[]>(DEFAULT_STATUSES);
  const [source, setSource] = useState<string | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const [selectedCluster, setSelectedCluster] = useState<string | null>(null);
  const [openEvidence, setOpenEvidence] = useState<Record<string, boolean>>({});
  const [editingClusterId, setEditingClusterId] = useState<string | null>(null);
  const [editClusterValue, setEditClusterValue] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const [logOpened, { open: openLog, close: closeLog }] = useDisclosure(false);
  const [logDescription, setLogDescription] = useState('');
  const [logKind, setLogKind] = useState<string | null>('rule');
  const [logCluster, setLogCluster] = useState('');
  const [logEvidence, setLogEvidence] = useState('');

  // A proposal link opens its cluster with every status (its mistakes are "Fix proposed").
  useEffect(() => {
    if (!initialCluster) return;
    setSelectedCluster(initialCluster);
    setStatuses([]);
    setSource(null);
    setKind(null);
    onInitialClusterUsed?.();
  }, [initialCluster, onInitialClusterUsed]);

  const statusParam = statuses.join(',');
  const filterParams = (extra: Record<string, string>) => {
    const p = new URLSearchParams(extra);
    if (statusParam) p.set('status', statusParam);
    if (source) p.set('source', source);
    if (kind) p.set('kind', kind);
    return p.toString();
  };

  const clustersQuery = useQuery({
    queryKey: ['aiMistakeClusters', days, statusParam, source, kind],
    queryFn: async () => {
      const res: any = await api.get(`/ai/mistakes/clusters?${filterParams({ days })}`);
      return asList<MistakeCluster>(res?.clusters ?? res?.data?.clusters);
    },
  });

  const mistakesQuery = useQuery({
    queryKey: ['aiMistakes', selectedCluster, statusParam, source, kind],
    enabled: !!selectedCluster,
    queryFn: async () =>
      asList<AiMistake>(
        await api.get(`/ai/mistakes?${filterParams({ clusterKey: selectedCluster!, limit: '200' })}`),
      ),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['aiMistakeClusters'] });
    queryClient.invalidateQueries({ queryKey: ['aiMistakes'] });
  };

  const updateMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Pick<AiMistake, 'kind' | 'status' | 'clusterKey'>> }) =>
      api.patch(`/ai/mistakes/${id}`, patch),
    onSuccess: () => {
      notifications.show({ message: t('webAi.mistakes.updated'), color: 'success' });
      setEditingClusterId(null);
      refresh();
    },
    onError: () => notifications.show({ message: t('webAi.mistakes.updateFailed'), color: 'danger' }),
  });

  const logMutation = useMutation({
    mutationFn: () =>
      api.post('/ai/mistakes', {
        description: logDescription.trim(),
        kind: logKind || undefined,
        clusterKey: logCluster.trim() || undefined,
        evidence: logEvidence.trim() || undefined,
      }),
    onSuccess: () => {
      notifications.show({ message: t('webAi.mistakes.logged'), color: 'success' });
      closeLog();
      setLogDescription('');
      setLogCluster('');
      setLogEvidence('');
      setLogKind('rule');
      refresh();
    },
    onError: () => notifications.show({ message: t('webAi.mistakes.logFailed'), color: 'danger' }),
  });

  const statusOptions = (Object.keys(STATUS) as MistakeStatus[]).map((s) => ({ value: s, label: t(STATUS[s].key) }));
  const kindOptions = (Object.keys(KIND) as MistakeKind[]).map((k) => ({ value: k, label: t(KIND[k].key) }));
  const sourceOptions = (Object.keys(SOURCE) as MistakeSource[]).map((s) => ({ value: s, label: t(SOURCE[s]) }));
  const noClusterLabel = t('webAi.mistakes.noCluster');
  const fmtDate = (d: string) => new Date(d).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });

  const kindBadge = (k: MistakeKind | null) =>
    k && KIND[k] ? (
      <Badge variant="light" color={KIND[k].color}>{t(KIND[k].key)}</Badge>
    ) : (
      <Badge variant="outline" color="neutral">{t('webAi.mistakes.kindUnset')}</Badge>
    );

  const clusters = clustersQuery.data ?? [];
  const mistakes = mistakesQuery.data ?? [];
  const needsReview = mistakes.filter((m) => m.status === 'needs_review');
  const filtersAreDefault =
    !source && !kind && statuses.length === DEFAULT_STATUSES.length && DEFAULT_STATUSES.every((s) => statuses.includes(s));

  const bulkNotMistake = async () => {
    setBulkBusy(true);
    try {
      await Promise.all(needsReview.map((m) => api.patch(`/ai/mistakes/${m.id}`, { status: 'wont_fix' })));
      notifications.show({ message: t('webAi.mistakes.bulkDone', { n: needsReview.length }), color: 'success' });
    } catch {
      notifications.show({ message: t('webAi.mistakes.updateFailed'), color: 'danger' });
    } finally {
      setBulkBusy(false);
      refresh();
    }
  };

  const filters = (
    <Group gap="sm" align="flex-end" wrap="wrap">
      <MultiSelect
        label={t('webAi.mistakes.filterStatus')}
        placeholder={statuses.length ? undefined : t('webAi.mistakes.anyStatus')}
        data={statusOptions}
        value={statuses}
        onChange={setStatuses}
        clearable
        w={{ base: '100%', sm: 300 }}
      />
      <Select
        label={t('webAi.mistakes.filterSource')}
        placeholder={t('webAi.mistakes.allSources')}
        data={sourceOptions}
        value={source}
        onChange={setSource}
        clearable
        w={{ base: '100%', sm: 200 }}
      />
      <Select
        label={t('webAi.mistakes.filterKind')}
        placeholder={t('webAi.mistakes.allKinds')}
        data={kindOptions}
        value={kind}
        onChange={setKind}
        clearable
        w={{ base: '100%', sm: 180 }}
      />
    </Group>
  );

  const trend = (c: MistakeCluster) => {
    if (c.recent > c.previous)
      return (
        <Group gap={2} wrap="nowrap">
          <IconArrowUpRight size={14} color="var(--mantine-color-danger-6)" />
          <Text size="xs" c="danger">{t('webAi.mistakes.trendUp', { n: c.previous })}</Text>
        </Group>
      );
    if (c.recent < c.previous)
      return (
        <Group gap={2} wrap="nowrap">
          <IconArrowDownRight size={14} color="var(--mantine-color-success-6)" />
          <Text size="xs" c="success">{t('webAi.mistakes.trendDown', { n: c.previous })}</Text>
        </Group>
      );
    return <Text size="xs" c="dimmed">{t('webAi.mistakes.trendSame', { n: c.previous })}</Text>;
  };

  const clusterList = () => {
    if (clustersQuery.isLoading) return <Loader mt="md" />;
    if (clustersQuery.isError)
      return (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {t('webAi.mistakes.loadFailed')}
        </Alert>
      );
    if (clusters.length === 0)
      return filtersAreDefault ? (
        <Alert color="info" variant="light" icon={<IconInfoCircle size={16} />} title={t('webAi.mistakes.emptyTitle')}>
          {t('webAi.mistakes.emptyBody')}
        </Alert>
      ) : (
        <Text c="dimmed" ta="center" py="lg">{t('webAi.mistakes.noMatch')}</Text>
      );
    return (
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        {clusters.map((c) => (
          <UnstyledButton key={c.clusterKey} onClick={() => setSelectedCluster(c.clusterKey)} style={{ display: 'block' }}>
            <Card withBorder radius="md" p="md" h="100%">
              <Group justify="space-between" align="flex-start" wrap="nowrap" mb={6}>
                <Text fw={600} lineClamp={2}>{clusterDisplayName(c.clusterKey, noClusterLabel)}</Text>
                <IconArrowRight size={16} style={{ flexShrink: 0 }} />
              </Group>
              <Group gap={6} mb="xs" wrap="wrap">
                {kindBadge(c.kind)}
                {c.open > 0 && (
                  <Badge variant="light" color="warning">{t('webAi.mistakes.openCount', { n: c.open })}</Badge>
                )}
                {c.reviewIds?.length > 0 && (
                  <Badge variant="light" color="info" leftSection={<IconGitPullRequest size={12} />}>
                    {t('webAi.mistakes.hasProposal')}
                  </Badge>
                )}
                {c.ruleIds?.length > 0 && (
                  <Badge variant="light" color="success" leftSection={<IconCheck size={12} />}>
                    {t('webAi.mistakes.hasRule')}
                  </Badge>
                )}
              </Group>
              <Group gap="sm" wrap="wrap" align="center">
                <Text size="sm" fw={600}>{t('webAi.mistakes.lastDays', { n: days })}: {c.recent}</Text>
                {trend(c)}
              </Group>
              <Text size="xs" c="dimmed" mt={6} lineClamp={2}>
                {(c.sources || []).map((s) => (SOURCE[s] ? t(SOURCE[s]) : s)).join(' · ')}
              </Text>
            </Card>
          </UnstyledButton>
        ))}
      </SimpleGrid>
    );
  };

  const mistakeCard = (m: AiMistake) => {
    const evidenceOpen = !!openEvidence[m.id];
    const busy = updateMutation.isPending && updateMutation.variables?.id === m.id;
    return (
      <Card key={m.id} withBorder radius="md" p="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
          <Group gap={6} wrap="wrap">
            <Badge color={STATUS[m.status]?.color ?? 'neutral'}>{STATUS[m.status] ? t(STATUS[m.status].key) : m.status}</Badge>
            <Badge variant="outline" color="neutral">{SOURCE[m.source] ? t(SOURCE[m.source]) : m.source}</Badge>
            {kindBadge(m.kind)}
          </Group>
          <Text size="xs" c="dimmed">{fmtDate(m.createdAt)}</Text>
        </Group>

        <Text size="sm" mt="sm" style={{ whiteSpace: 'pre-wrap' }}>{m.description}</Text>

        <Group gap="md" mt="xs" wrap="wrap">
          {m.evidence && (
            <Anchor component="button" type="button" size="xs" onClick={() => setOpenEvidence((s) => ({ ...s, [m.id]: !s[m.id] }))}>
              {evidenceOpen ? t('webAi.mistakes.hideEvidence') : t('webAi.mistakes.showEvidence')}
            </Anchor>
          )}
          {m.conversationId && (
            <Anchor component={Link} href={`/dashboard/inbox?conversationId=${m.conversationId}`} size="xs">
              <Group gap={4} wrap="nowrap">
                <IconExternalLink size={12} />
                {t('webAi.mistakes.openChat')}
              </Group>
            </Anchor>
          )}
        </Group>
        {m.evidence && (
          <Collapse expanded={evidenceOpen}>
            <Paper withBorder p="sm" mt="xs" radius="sm">
              <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>{m.evidence}</Text>
            </Paper>
          </Collapse>
        )}

        {editingClusterId === m.id ? (
          <Group mt="sm" gap="xs" align="flex-end" wrap="wrap">
            <TextInput
              label={t('webAi.mistakes.clusterKey')}
              description={t('webAi.mistakes.clusterKeyHelp')}
              value={editClusterValue}
              onChange={(e) => setEditClusterValue(e.currentTarget.value)}
              style={{ flex: 1, minWidth: 200 }}
            />
            <Button size="xs" color="success" loading={busy} onClick={() => updateMutation.mutate({ id: m.id, patch: { clusterKey: editClusterValue } })}>
              {t('app.save')}
            </Button>
            <Button size="xs" variant="default" onClick={() => setEditingClusterId(null)}>{t('app.cancel')}</Button>
          </Group>
        ) : (
          <Group mt="md" gap="xs" wrap="wrap">
            <Select
              size="xs"
              w={150}
              aria-label={t('webAi.mistakes.filterKind')}
              placeholder={t('webAi.mistakes.kindUnset')}
              data={kindOptions}
              value={m.kind}
              allowDeselect={false}
              onChange={(v) => v && v !== m.kind && updateMutation.mutate({ id: m.id, patch: { kind: v as MistakeKind } })}
            />
            {m.status !== 'open' && (
              <Button size="xs" variant="light" color="danger" leftSection={<IconCheck size={14} />} disabled={busy}
                onClick={() => updateMutation.mutate({ id: m.id, patch: { status: 'open' } })}>
                {t('webAi.mistakes.confirm')}
              </Button>
            )}
            {m.status !== 'wont_fix' && (
              <Button size="xs" variant="light" color="neutral" leftSection={<IconX size={14} />} disabled={busy}
                onClick={() => updateMutation.mutate({ id: m.id, patch: { status: 'wont_fix' } })}>
                {t('webAi.mistakes.notMistake')}
              </Button>
            )}
            {m.status !== 'fixed' && (
              <Button size="xs" variant="light" color="success" leftSection={<IconCheck size={14} />} disabled={busy}
                onClick={() => updateMutation.mutate({ id: m.id, patch: { status: 'fixed' } })}>
                {t('webAi.mistakes.markFixed')}
              </Button>
            )}
            <Button size="xs" variant="subtle" color="neutral" leftSection={<IconEdit size={14} />}
              onClick={() => { setEditingClusterId(m.id); setEditClusterValue(m.clusterKey ?? ''); }}>
              {t('webAi.mistakes.editCluster')}
            </Button>
          </Group>
        )}
      </Card>
    );
  };

  const clusterDetail = () => {
    const cluster = clusters.find((c) => c.clusterKey === selectedCluster);
    return (
      <Stack gap="md">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Button variant="subtle" color="neutral" leftSection={<IconArrowLeft size={16} />} onClick={() => setSelectedCluster(null)} px={0}>
            {t('webAi.mistakes.back')}
          </Button>
          {needsReview.length > 0 && (
            <Button size="xs" variant="light" color="neutral" loading={bulkBusy} onClick={bulkNotMistake}>
              {t('webAi.mistakes.bulkNotMistake', { n: needsReview.length })}
            </Button>
          )}
        </Group>
        <div>
          <Title order={4}>{clusterDisplayName(selectedCluster, noClusterLabel)}</Title>
          <Group gap={6} mt={4} wrap="wrap">
            {cluster && kindBadge(cluster.kind)}
            {selectedCluster && selectedCluster !== NO_CLUSTER_KEY && (
              <Text size="xs" c="dimmed" ff="monospace">{selectedCluster}</Text>
            )}
          </Group>
        </div>
        {mistakesQuery.isLoading ? (
          <Loader />
        ) : mistakesQuery.isError ? (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>{t('webAi.mistakes.loadFailed')}</Alert>
        ) : mistakes.length === 0 ? (
          <Text c="dimmed" ta="center" py="lg">{t('webAi.mistakes.noMatch')}</Text>
        ) : (
          <Stack gap="sm">{mistakes.map(mistakeCard)}</Stack>
        )}
      </Stack>
    );
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <div style={{ flex: 1, minWidth: 240 }}>
          <Title order={2} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconAlertTriangle size={28} /> {t('webAi.mistakes.title')}
          </Title>
          <Text c="dimmed">{t('webAi.mistakes.intro')}</Text>
          <Anchor component={Link} href="/dashboard/ai-tuneup" size="sm">
            {t('webTuneup.mistakes.labelInTuneup')}
          </Anchor>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={openLog}>{t('webAi.mistakes.logMistake')}</Button>
      </Group>

      <Card withBorder radius="md">
        <Stack gap="sm">
          {filters}
          {!selectedCluster && (
            <Group gap="xs" align="center" wrap="wrap">
              <Text size="sm" fw={500}>{t('webAi.mistakes.window')}</Text>
              <SegmentedControl
                size="xs"
                value={days}
                onChange={setDays}
                data={['7', '14', '30'].map((d) => ({ value: d, label: t('webAi.mistakes.days', { n: d }) }))}
              />
            </Group>
          )}
        </Stack>
      </Card>

      {selectedCluster ? clusterDetail() : clusterList()}

      <Modal opened={logOpened} onClose={closeLog} title={t('webAi.mistakes.logTitle')} size="lg">
        <Stack>
          <Textarea
            label={t('webAi.mistakes.description')}
            placeholder={t('webAi.mistakes.descriptionPlaceholder')}
            minRows={3}
            autosize
            required
            value={logDescription}
            onChange={(e) => setLogDescription(e.currentTarget.value)}
          />
          <Select
            label={t('webAi.mistakes.filterKind')}
            data={kindOptions}
            value={logKind}
            onChange={setLogKind}
            clearable
          />
          <TextInput
            label={t('webAi.mistakes.clusterKey')}
            description={t('webAi.mistakes.clusterKeyHelp')}
            value={logCluster}
            onChange={(e) => setLogCluster(e.currentTarget.value)}
          />
          <Textarea
            label={t('webAi.mistakes.evidence')}
            placeholder={t('webAi.mistakes.evidencePlaceholder')}
            minRows={2}
            autosize
            value={logEvidence}
            onChange={(e) => setLogEvidence(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="sm">
            <Button variant="default" onClick={closeLog}>{t('app.cancel')}</Button>
            <Button onClick={() => logMutation.mutate()} loading={logMutation.isPending} disabled={!logDescription.trim()}>
              {t('webAi.mistakes.logMistake')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

export default function AiMistakesPage(props: { initialCluster?: string | null; onInitialClusterUsed?: () => void }) {
  return <AiMistakesComponent {...props} />;
}
