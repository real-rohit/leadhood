'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  NumberInput,
  Pagination,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconSearch } from '@tabler/icons-react';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';
import { AutopilotCard } from '@/components/web-capture/AutopilotCard';
import { ResultsCard } from '@/components/web-capture/ResultsCard';
import { CaptureHealthCard } from '@/components/web-capture/CaptureHealthCard';
import { CaptureSourcesCard } from '@/components/web-capture/CaptureSourcesCard';
import { CaptureDatasetsCard } from '@/components/web-capture/CaptureDatasetsCard';
import { CaptureSchedulesCard } from '@/components/web-capture/CaptureSchedulesCard';

type Mode = 'approve' | 'auto';

interface BuyLeadSettings {
  enabled: boolean;
  mode: Mode;
  dailyLimit: number;
  rules: string;
  states: string[];
  excludeStates: string[];
  includeWords: string[];
  excludeWords: string[];
  minOrderValue: number;
  gstOnly: boolean;
  skipCatalogViews: boolean;
  maxAgeHours: number;
  usedToday: number;
  leftToday: number;
}

interface Decision {
  id: string;
  title: string;
  city: string | null;
  state: string | null;
  card: { postedAgo?: string; details?: Record<string, string> };
  verdict: 'buy' | 'skip';
  reason: string | null;
  decidedBy: string;
  status: 'decided' | 'buying' | 'bought' | 'failed';
  buyMode: Mode | null;
  boughtAt: string | null;
  failReason: string | null;
  leadId: string | null;
  createdAt: string;
  boughtBy: string | null;
}

interface DecisionPage {
  items: Decision[];
  total: number;
  page: number;
  limit: number;
  summary: { checked: number; picked: number; bought: number; failed: number; inCrm: number };
}

const PAGE_SIZE = 25;
const EDITABLE: Array<keyof BuyLeadSettings> = [
  'dailyLimit',
  'rules',
  'states',
  'excludeStates',
  'includeWords',
  'excludeWords',
  'minOrderValue',
  'gstOnly',
  'skipCatalogViews',
  'maxAgeHours',
];

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export default function WebCapturePage() {
  const { t } = useT();
  const qc = useQueryClient();
  const { userRole, isSuperAdmin } = usePermissions();
  const canEdit = isSuperAdmin || userRole === 'owner' || userRole === 'admin';

  const settingsQ = useQuery({
    queryKey: ['buylead-settings'],
    queryFn: () => api.get<BuyLeadSettings>('/indiamart/buyleads/settings'),
  });
  const [form, setForm] = useState<BuyLeadSettings | null>(null);
  useEffect(() => {
    if (settingsQ.data) setForm(settingsQ.data);
  }, [settingsQ.data]);
  const set = <K extends keyof BuyLeadSettings>(k: K, v: BuyLeadSettings[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const save = useMutation({
    mutationFn: () => {
      // Only fields that changed (saved settings are never overwritten with stale values).
      const body: Partial<BuyLeadSettings> = {};
      for (const k of EDITABLE) {
        if (JSON.stringify(form?.[k]) !== JSON.stringify(settingsQ.data?.[k])) (body as any)[k] = form?.[k];
      }
      return api.patch<BuyLeadSettings>('/indiamart/buyleads/settings', body);
    },
    onSuccess: (data) => {
      qc.setQueryData(['buylead-settings'], data);
      notifications.show({ color: 'primary', message: t('webMore.webCapture.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const [period, setPeriod] = useState<string>('7d');
  const [verdict, setVerdict] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [period, verdict, status, search]);
  const logQ = useQuery({
    queryKey: ['buylead-decisions', period, verdict, status, search, page],
    queryFn: () =>
      api.get<DecisionPage>('/indiamart/buyleads/decisions', {
        period,
        ...(verdict ? { verdict } : {}),
        ...(status ? { status } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
        page,
        limit: PAGE_SIZE,
      }),
  });

  const dirty = !!form && !!settingsQ.data && EDITABLE.some((k) => JSON.stringify(form[k]) !== JSON.stringify(settingsQ.data![k]));
  const summary = logQ.data?.summary;

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={2}>{t('webMore.webCapture.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webMore.webCapture.subtitle')}
          </Text>
        </div>
        <Button component="a" href="/downloads/ventaiq-capture.zip" download leftSection={<IconDownload size={16} />}>
          {t('webMore.vendors.capture.download')}
        </Button>
      </Group>

      <CaptureHealthCard />

      {canEdit && <CaptureSourcesCard />}

      {canEdit && <CaptureDatasetsCard />}

      {canEdit && <CaptureSchedulesCard canChangeSettings={canEdit} />}

      <AutopilotCard canEdit={canEdit} />

      <ResultsCard canEdit={canEdit} />

      <Card withBorder padding="md">
        <Title order={4} mb="xs">
          {t('webMore.webCapture.installTitle')}
        </Title>
        <Stack gap={6} component="ol" style={{ paddingLeft: 18, margin: 0 }}>
          {(['step1', 'step2', 'step3'] as const).map((k) => (
            <Text key={k} size="sm" component="li">
              {t(`webMore.vendors.capture.${k}`)}
            </Text>
          ))}
          <Text size="sm" component="li">
            {t('webMore.webCapture.stepUse')}
          </Text>
        </Stack>
      </Card>

      <Card withBorder padding="md">
        <Group justify="space-between" mb="xs">
          <Title order={4}>{t('webMore.webCapture.buyTitle')}</Title>
          {settingsQ.data && (
            <Badge variant="light" color={settingsQ.data.leftToday > 0 ? 'primary' : 'neutral'}>
              {t('webMore.webCapture.usedToday', { used: settingsQ.data.usedToday, limit: settingsQ.data.dailyLimit })}
            </Badge>
          )}
        </Group>
        <Text size="sm" c="dimmed" mb="md">
          {t('webMore.webCapture.buyIntro')}
        </Text>
        {!form ? (
          <Loader size="sm" />
        ) : (
          <Stack gap="sm">
            {!canEdit && (
              <Text size="sm" c="dimmed">
                {t('webMore.webCapture.ownerOnly')}
              </Text>
            )}
            <Textarea
              disabled={!canEdit}
              label={t('webMore.webCapture.rules')}
              description={t('webMore.webCapture.rulesHelp')}
              placeholder={t('webMore.webCapture.rulesPlaceholder')}
              autosize
              minRows={3}
              maxLength={4000}
              value={form.rules}
              onChange={(e) => set('rules', e.currentTarget.value)}
            />
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <NumberInput
                disabled={!canEdit}
                label={t('webMore.webCapture.dailyLimit')}
                min={0}
                max={500}
                value={form.dailyLimit}
                onChange={(v) => set('dailyLimit', Number(v) || 0)}
              />
              <NumberInput
                disabled={!canEdit}
                label={t('webMore.webCapture.minOrderValue')}
                description={t('webMore.webCapture.zeroOff')}
                min={0}
                thousandSeparator=","
                prefix="₹"
                value={form.minOrderValue}
                onChange={(v) => set('minOrderValue', Number(v) || 0)}
              />
              <NumberInput
                disabled={!canEdit}
                label={t('webMore.webCapture.maxAgeHours')}
                description={t('webMore.webCapture.zeroOff')}
                min={0}
                max={1440}
                value={form.maxAgeHours}
                onChange={(v) => set('maxAgeHours', Number(v) || 0)}
              />
            </SimpleGrid>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <TagsInput
                disabled={!canEdit}
                label={t('webMore.webCapture.includeWords')}
                description={t('webMore.webCapture.includeWordsHelp')}
                value={form.includeWords}
                onChange={(v) => set('includeWords', v)}
              />
              <TagsInput
                disabled={!canEdit}
                label={t('webMore.webCapture.excludeWords')}
                value={form.excludeWords}
                onChange={(v) => set('excludeWords', v)}
              />
              <TagsInput
                disabled={!canEdit}
                label={t('webMore.webCapture.states')}
                description={t('webMore.webCapture.statesHelp')}
                value={form.states}
                onChange={(v) => set('states', v)}
              />
              <TagsInput
                disabled={!canEdit}
                label={t('webMore.webCapture.excludeStates')}
                value={form.excludeStates}
                onChange={(v) => set('excludeStates', v)}
              />
            </SimpleGrid>
            <Group>
              <Switch
                disabled={!canEdit}
                checked={form.skipCatalogViews}
                onChange={(e) => set('skipCatalogViews', e.currentTarget.checked)}
                label={t('webMore.webCapture.skipCatalogViews')}
              />
              <Switch
                disabled={!canEdit}
                checked={form.gstOnly}
                onChange={(e) => set('gstOnly', e.currentTarget.checked)}
                label={t('webMore.webCapture.gstOnly')}
              />
            </Group>
            <Text size="xs" c="dimmed">
              {t('webMore.webCapture.aiModelNote')}{' '}
              <Anchor component={Link} href="/dashboard/settings/organization/ai" size="xs">
                {t('webMore.webCapture.aiModelLink')}
              </Anchor>
            </Text>
            {canEdit && (
              <Group>
                <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty}>
                  {t('app.save')}
                </Button>
              </Group>
            )}
          </Stack>
        )}
      </Card>

      <Card withBorder padding="md">
        <Title order={4} mb="sm">
          {t('webMore.webCapture.logTitle')}
        </Title>
        <SimpleGrid cols={{ base: 2, sm: 5 }} mb="md">
          {(
            [
              ['checked', 'webMore.webCapture.sumChecked'],
              ['picked', 'webMore.webCapture.sumPicked'],
              ['bought', 'webMore.webCapture.sumBought'],
              ['failed', 'webMore.webCapture.sumFailed'],
              ['inCrm', 'webMore.webCapture.sumInCrm'],
            ] as const
          ).map(([k, label]) => (
            <Card key={k} withBorder padding="xs">
              <Text size="xs" c="dimmed">
                {t(label)}
              </Text>
              <Text fw={700} size="lg">
                {summary?.[k] ?? '—'}
              </Text>
            </Card>
          ))}
        </SimpleGrid>
        <Group mb="sm" grow>
          <Select
            value={period}
            onChange={(v) => setPeriod(v || '7d')}
            allowDeselect={false}
            data={[
              { value: 'today', label: t('webMore.webCapture.periodToday') },
              { value: '7d', label: t('webMore.webCapture.period7d') },
              { value: '30d', label: t('webMore.webCapture.period30d') },
              { value: 'all', label: t('webMore.webCapture.periodAll') },
            ]}
          />
          <Select
            clearable
            placeholder={t('webMore.webCapture.verdict')}
            value={verdict}
            onChange={setVerdict}
            data={[
              { value: 'buy', label: t('webMore.webCapture.verdictBuy') },
              { value: 'skip', label: t('webMore.webCapture.verdictSkip') },
            ]}
          />
          <Select
            clearable
            placeholder={t('webMore.webCapture.status')}
            value={status}
            onChange={setStatus}
            data={[
              { value: 'decided', label: t('webMore.webCapture.stDecided') },
              { value: 'bought', label: t('webMore.webCapture.stBought') },
              { value: 'failed', label: t('webMore.webCapture.stFailed') },
            ]}
          />
          <TextInput
            leftSection={<IconSearch size={14} />}
            placeholder={t('webMore.webCapture.search')}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
        </Group>
        {logQ.isLoading ? (
          <Loader size="sm" />
        ) : !logQ.data?.items.length ? (
          <Text size="sm" c="dimmed">
            {t('webMore.webCapture.empty')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="xs" striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webMore.webCapture.colWhen')}</Table.Th>
                  <Table.Th>{t('webMore.webCapture.colLead')}</Table.Th>
                  <Table.Th>{t('webMore.webCapture.colVerdict')}</Table.Th>
                  <Table.Th>{t('webMore.webCapture.colStatus')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {logQ.data.items.map((d) => (
                  <Table.Tr key={d.id}>
                    <Table.Td>
                      <Text size="sm">{when(d.createdAt)}</Text>
                      {d.card?.postedAgo && (
                        <Text size="xs" c="dimmed">
                          {t('webMore.webCapture.posted', { ago: d.card.postedAgo })}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" fw={500}>
                        {d.title}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {[d.city, d.state].filter(Boolean).join(', ')}
                        {d.card?.details?.['Order Value'] ? ` · ${d.card.details['Order Value']}` : ''}
                        {d.card?.details?.Quantity ? ` · ${d.card.details.Quantity}` : ''}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge variant="light" color={d.verdict === 'buy' ? 'primary' : 'neutral'}>
                        {d.verdict === 'buy' ? t('webMore.webCapture.verdictBuy') : t('webMore.webCapture.verdictSkip')}
                      </Badge>
                      <Text size="xs" c="dimmed" mt={2}>
                        {d.decidedBy === 'filter' ? t('webMore.webCapture.byFilter') : t('webMore.webCapture.byAi')}: {d.reason ?? '—'}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">
                        {d.status === 'bought'
                          ? t('webMore.webCapture.stBought')
                          : d.status === 'failed'
                            ? t('webMore.webCapture.stFailed')
                            : d.status === 'buying'
                              ? t('webMore.webCapture.stBuying')
                              : t('webMore.webCapture.stDecided')}
                      </Text>
                      {d.status === 'bought' && (
                        <Text size="xs" c="dimmed">
                          {d.buyMode === 'auto' ? t('webMore.webCapture.boughtAuto') : t('webMore.webCapture.boughtBy', { name: d.boughtBy ?? '—' })}
                        </Text>
                      )}
                      {d.status === 'failed' && d.failReason && (
                        <Text size="xs" c="dimmed">
                          {d.failReason}
                        </Text>
                      )}
                      {d.leadId && (
                        <Anchor component={Link} href={`/dashboard/leads/${d.leadId}`} size="xs">
                          {t('webMore.webCapture.openLead')}
                        </Anchor>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        {(logQ.data?.total ?? 0) > PAGE_SIZE && (
          <Group justify="center" mt="sm">
            <Pagination total={Math.ceil((logQ.data?.total ?? 0) / PAGE_SIZE)} value={page} onChange={setPage} />
          </Group>
        )}
      </Card>
    </Stack>
  );
}
