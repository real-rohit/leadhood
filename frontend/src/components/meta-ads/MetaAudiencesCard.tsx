'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Accordion,
  Alert,
  Badge,
  Button,
  Group,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Table,
  TagsInput,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { IconUsersGroup } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { askConfirm } from '@/components/common/ConfirmHost';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

/**
 * Meta audiences (package M2): every audience Leadhood keeps on the ad account with its rule, state, size,
 * Meta's estimate, last sync and the ad sets using it; the explicit daily switch; dry run, sync now and
 * "exclude in my active ad sets"; all settings. Rules and states are worded here (i18n), not by the server.
 */

type Settings = {
  enabled: boolean;
  seedBuyers: boolean;
  seedBuyersValue: boolean;
  seedQualified: boolean;
  seedVisitors: boolean;
  seedProductFamilies: boolean;
  seedCustomerTypes: boolean;
  buyerDays: number;
  qualifiedDays: number;
  wonLeadsAreBuyers: boolean;
  valueIncludesEstimated: boolean;
  lookalikeBuyersValue: boolean;
  lookalikeBuyers: boolean;
  lookalikeQualified: boolean;
  lookalikeRatio: number;
  lookalikeCountries: string[];
  recreateChangePct: number;
  excludeCustomers: boolean;
  excludeLostDays: number;
  excludeJunk: boolean;
  excludeChattedDays: number;
  syncMethod: 'auto' | 'incremental' | 'replace';
};

type Audience = {
  key: string;
  kind: 'seed' | 'exclusion' | 'lookalike';
  name: string | null;
  valueBased: boolean;
  state: 'off' | 'too_small' | 'ready' | 'active' | 'error';
  people: number;
  uploaded: number;
  metaAudienceId: string | null;
  approxLower: number | null;
  matchRate: number | null;
  lastInvalid: number | null;
  usedIn: { id: string; name: string; status: string | null }[];
  spec: { ratio?: number; countries?: string[] } & Record<string, unknown>;
  lastError: string | null;
  lastSyncedAt: string | null;
};

type Status = {
  connected: boolean;
  settings: Settings;
  switchState: 'on' | 'off' | 'never_set';
  switchedAt: string | null;
  minimums: { seed: number; lookalikeSource: number };
  lookalikeCountriesOnAdSet: boolean;
  audiences: Audience[];
  runs: { id: string; trigger: string; dryRun: boolean; status: string; startedAt: string; error: string | null }[];
};

type DryRun = {
  people: number;
  keptOut: { reason: string; people: number }[];
  junkDroppedFromSeeds: number;
  exclusionParts: { part: string; people: number }[];
  countries: { chosen: string[]; byCountry: Record<string, number>; source: 'settings' | 'data'; onAdSet: boolean };
  audiences: { key: string; people: number; minimum: number; state: string; wouldAdd: number; wouldRemove: number; identifiers: Record<string, number>; lookalike?: { action: string } }[];
};

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '—';
const STATE_COLOR: Record<Audience['state'], string> = { off: 'gray', too_small: 'warning', ready: 'primary', active: 'success', error: 'danger' };
const KEPT_OUT: Record<string, AppKey> = {
  opted_out: 'webMetaAudiences.kept.opted_out',
  blocked: 'webMetaAudiences.kept.blocked',
  vendor: 'webMetaAudiences.kept.vendor',
  staff: 'webMetaAudiences.kept.staff',
  test: 'webMetaAudiences.kept.test',
  no_identifier: 'webMetaAudiences.kept.no_identifier',
};
const PARTS: Record<string, AppKey> = {
  customers: 'webMetaAudiences.part.customers',
  lost: 'webMetaAudiences.part.lost',
  junk: 'webMetaAudiences.part.junk',
  chatting: 'webMetaAudiences.part.chatting',
};
const STATE_KEY: Record<Audience['state'], AppKey> = {
  off: 'webMetaAudiences.state.off',
  too_small: 'webMetaAudiences.state.too_small',
  ready: 'webMetaAudiences.state.ready',
  active: 'webMetaAudiences.state.active',
  error: 'webMetaAudiences.state.error',
};

export function MetaAudiencesCard({ organizationId }: { organizationId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const base = `/organizations/${organizationId}/meta-ads/audiences`;
  const qk = ['meta-audiences', organizationId];
  const status = useQuery({ queryKey: qk, queryFn: () => api.get<Status>(base) });
  const [dry, setDry] = useState<DryRun | null>(null);
  const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });
  const set = (d: Status) => qc.setQueryData(qk, d);
  const save = useMutation({ mutationFn: (patch: Partial<Settings>) => api.patch<Status>(base, patch), onSuccess: set, onError });
  const dryRun = useMutation({
    mutationFn: () => api.post<DryRun>(`${base}/dry-run`, {}),
    onSuccess: (d) => {
      setDry(d);
      void qc.invalidateQueries({ queryKey: qk });
    },
    onError,
  });
  const sync = useMutation({
    mutationFn: () => api.post<Status>(`${base}/sync`, {}),
    onSuccess: (d) => {
      set(d);
      notifications.show({ color: 'success', message: t('webMetaAudiences.synced') });
    },
    onError,
  });
  const exclude = useMutation({
    mutationFn: () => api.post<{ added: string[]; alreadyThere: string[]; failed: { name: string; error: string }[] }>(`${base}/exclude-in-ad-sets`, {}),
    onSuccess: (r) =>
      notifications.show({
        color: r.failed.length ? 'warning' : 'success',
        message: t('webMetaAudiences.excludeDone', { added: r.added.length, already: r.alreadyThere.length, failed: r.failed.length }),
      }),
    onError,
  });

  if (status.isLoading)
    return (
      <Paper withBorder p="lg" radius="md">
        <Skeleton h={22} w={220} mb="sm" />
        <Skeleton h={14} mb="xs" />
        <Skeleton h={160} />
      </Paper>
    );
  if (status.isError)
    return (
      <Alert color="danger" title={t('webMetaAudiences.loadFailed')}>
        <Group justify="space-between">
          <Text size="sm">{(status.error as Error).message}</Text>
          <Button size="xs" variant="light" onClick={() => void status.refetch()}>
            {t('webMetaAudiences.retry')}
          </Button>
        </Group>
      </Alert>
    );
  const data = status.data;
  if (!data?.connected) return null;
  const s = data.settings;
  const busy = save.isPending;
  const sw = (key: keyof Settings, label: AppKey, help?: AppKey) => (
    <Switch
      checked={Boolean(s[key])}
      disabled={busy}
      onChange={(e) => save.mutate({ [key]: e.currentTarget.checked } as Partial<Settings>)}
      label={t(label)}
      description={help ? t(help) : undefined}
    />
  );
  const num = (key: keyof Settings, label: AppKey, min: number, max: number, help?: AppKey) => (
    <NumberInput
      label={t(label)}
      description={help ? t(help) : undefined}
      min={min}
      max={max}
      key={`${key}-${String(s[key])}`}
      defaultValue={Number(s[key])}
      onBlur={(e) => {
        const v = Number(e.currentTarget.value.replace(/[^\d]/g, ''));
        if (Number.isFinite(v) && v !== s[key]) save.mutate({ [key]: v } as Partial<Settings>);
      }}
      maw={260}
    />
  );

  const nameOf = (a: Audience): string => {
    const tail = a.name?.split(' · ').slice(-1)[0] ?? a.key;
    if (a.key === 'exclusion') return t('webMetaAudiences.kind.exclusion');
    if (a.key.startsWith('lal:')) {
      const src = data.audiences.find((x) => x.key === a.key.slice(4));
      return t('webMetaAudiences.kind.lookalike', { pct: Math.round((a.spec.ratio ?? s.lookalikeRatio) * 100), source: src ? nameOf(src) : a.key.slice(4) });
    }
    if (a.key.startsWith('family:')) return t('webMetaAudiences.kind.family', { name: tail });
    if (a.key.startsWith('type:')) return t('webMetaAudiences.kind.customerType', { name: tail });
    const k = `webMetaAudiences.kind.${a.key}` as AppKey;
    return t(k);
  };
  const ruleOf = (a: Audience) => {
    if (a.key === 'exclusion') return t('webMetaAudiences.rule.exclusion');
    if (a.key.startsWith('lal:')) {
      const countries = (a.spec.countries ?? []).join(', ');
      if (!countries) return t(a.valueBased ? 'webMetaAudiences.rule.lookalikeValueAny' : 'webMetaAudiences.rule.lookalikeAny');
      return t(a.valueBased ? 'webMetaAudiences.rule.lookalikeValue' : 'webMetaAudiences.rule.lookalike', { countries });
    }
    if (a.key.startsWith('family:')) return t('webMetaAudiences.rule.family');
    if (a.key.startsWith('type:')) return t('webMetaAudiences.rule.customerType');
    if (a.key === 'buyers') return t(s.wonLeadsAreBuyers ? 'webMetaAudiences.rule.buyersWon' : 'webMetaAudiences.rule.buyers', { days: s.buyerDays });
    if (a.key === 'buyers_value') return t('webMetaAudiences.rule.buyers_value', { days: s.buyerDays });
    if (a.key === 'qualified') return t('webMetaAudiences.rule.qualified', { days: s.qualifiedDays });
    if (a.key === 'visitors') return t('webMetaAudiences.rule.visitors', { days: s.qualifiedDays });
    return '';
  };
  const stateLine = (a: Audience) => {
    if (a.state === 'too_small')
      return a.kind === 'lookalike'
        ? t('webMetaAudiences.tooSmallLookalike', { needed: data.minimums.lookalikeSource })
        : t('webMetaAudiences.tooSmall', { people: a.people, needed: a.kind === 'exclusion' ? 1 : data.minimums.seed });
    return null;
  };

  const switchText =
    data.switchState === 'on'
      ? t('webMetaAudiences.switch.on', { when: when(data.switchedAt) })
      : data.switchState === 'off'
        ? t('webMetaAudiences.switch.off', { when: when(data.switchedAt) })
        : t('webMetaAudiences.switch.never');

  return (
    <Paper withBorder p="lg" radius="md">
      <Group justify="space-between" align="flex-start" mb={4} wrap="wrap" gap="sm">
        <Group gap="xs">
          <IconUsersGroup size={18} color="var(--mantine-color-primary-6)" />
          <Title order={4}>{t('webMetaAudiences.title')}</Title>
          <Badge variant="dot" color={data.switchState === 'on' ? 'success' : 'gray'}>
            {t(data.switchState === 'on' ? 'webMetaAudiences.badge.on' : 'webMetaAudiences.badge.off')}
          </Badge>
        </Group>
        <Switch
          checked={s.enabled}
          disabled={busy}
          onChange={(e) => {
            const on = e.currentTarget.checked;
            if (!on) return save.mutate({ enabled: false });
            void askConfirm(t('webMetaAudiences.switchOnConfirm')).then((ok) => ok && save.mutate({ enabled: true }));
          }}
          label={t('webMetaAudiences.switchLabel')}
        />
      </Group>
      <Text size="sm" c="dimmed">{t('webMetaAudiences.help')}</Text>
      <Text size="xs" c="dimmed" mb="md">{switchText}</Text>
      {data.switchState === 'never_set' && (
        <Alert color="primary" variant="light" mb="md">
          {t('webMetaAudiences.neverSetHelp')}
        </Alert>
      )}

      <Group mb="md" gap="xs" wrap="wrap">
        <Button variant="light" loading={dryRun.isPending} onClick={() => dryRun.mutate()}>
          {t('webMetaAudiences.dryRun')}
        </Button>
        <Tooltip label={t('webMetaAudiences.syncOffHint')} disabled={s.enabled}>
          <Button
            loading={sync.isPending}
            disabled={!s.enabled}
            onClick={() => void askConfirm(t('webMetaAudiences.syncConfirm')).then((ok) => ok && sync.mutate())}
          >
            {t('webMetaAudiences.syncNow')}
          </Button>
        </Tooltip>
        <Button
          variant="default"
          loading={exclude.isPending}
          disabled={!s.enabled || !data.audiences.some((a) => a.key === 'exclusion' && a.uploaded > 0)}
          onClick={() => void askConfirm(t('webMetaAudiences.excludeConfirm')).then((ok) => ok && exclude.mutate())}
        >
          {t('webMetaAudiences.excludeInAdSets')}
        </Button>
      </Group>

      {dry && (
        <Paper withBorder p="md" radius="md" mb="md" bg="var(--color-bg-subtle, transparent)">
          <Text fw={600} size="sm" mb={6}>{t('webMetaAudiences.dryTitle', { people: dry.people })}</Text>
          <SimpleGrid type="container" cols={{ base: 1, '560px': 3 }} spacing="md">
            <div>
              <Text size="xs" c="dimmed" mb={4}>{t('webMetaAudiences.keptOutTitle')}</Text>
              {dry.keptOut.filter((k) => k.people > 0).map((k) => (
                <Text key={k.reason} size="sm">{t(KEPT_OUT[k.reason] ?? 'webMetaAudiences.kept.no_identifier')}: {k.people.toLocaleString()}</Text>
              ))}
              {dry.junkDroppedFromSeeds > 0 && <Text size="sm">{t('webMetaAudiences.junkDropped', { n: dry.junkDroppedFromSeeds })}</Text>}
            </div>
            <div>
              <Text size="xs" c="dimmed" mb={4}>{t('webMetaAudiences.partsTitle')}</Text>
              {dry.exclusionParts.map((p) => (
                <Text key={p.part} size="sm">{t(PARTS[p.part])}: {p.people.toLocaleString()}</Text>
              ))}
            </div>
            <div>
              <Text size="xs" c="dimmed" mb={4}>{t('webMetaAudiences.countriesTitle')}</Text>
              <Text size="sm">
                {dry.countries.chosen.length ? dry.countries.chosen.join(', ') : t('webMetaAudiences.noCountry')}
              </Text>
              <Text size="xs" c="dimmed">
                {Object.entries(dry.countries.byCountry)
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, 5)
                  .map(([c, n]) => `${c} ${n}`)
                  .join(' · ')}
              </Text>
            </div>
          </SimpleGrid>
          <Table mt="sm" fz="sm" withRowBorders={false} verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webMetaAudiences.col.audience')}</Table.Th>
                <Table.Th ta="right">{t('webMetaAudiences.col.people')}</Table.Th>
                <Table.Th ta="right">{t('webMetaAudiences.col.add')}</Table.Th>
                <Table.Th ta="right">{t('webMetaAudiences.col.remove')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {dry.audiences.map((a) => {
                const row = data.audiences.find((x) => x.key === a.key);
                return (
                  <Table.Tr key={a.key}>
                    <Table.Td>{row ? nameOf(row) : a.key}</Table.Td>
                    <Table.Td ta="right">{a.people.toLocaleString()}</Table.Td>
                    <Table.Td ta="right">{a.key.startsWith('lal:') ? t(`webMetaAudiences.lal.${a.lookalike?.action ?? 'none'}` as AppKey) : a.wouldAdd.toLocaleString()}</Table.Td>
                    <Table.Td ta="right">{a.key.startsWith('lal:') ? '' : a.wouldRemove.toLocaleString()}</Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Paper>
      )}

      {data.audiences.length === 0 ? (
        <Text size="sm" c="dimmed" mb="md">{t('webMetaAudiences.empty')}</Text>
      ) : (
        <Table.ScrollContainer minWidth={720} mb="md">
          <Table withTableBorder verticalSpacing="xs" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webMetaAudiences.col.audience')}</Table.Th>
                <Table.Th>{t('webMetaAudiences.col.state')}</Table.Th>
                <Table.Th ta="right">{t('webMetaAudiences.col.people')}</Table.Th>
                <Table.Th ta="right">{t('webMetaAudiences.col.onMeta')}</Table.Th>
                <Table.Th ta="right">{t('webMetaAudiences.col.match')}</Table.Th>
                <Table.Th>{t('webMetaAudiences.col.lastSync')}</Table.Th>
                <Table.Th>{t('webMetaAudiences.col.usedIn')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.audiences.map((a) => (
                <Table.Tr key={a.key}>
                  <Table.Td maw={320}>
                    <Group gap={6}>
                      <Text size="sm" fw={500}>{nameOf(a)}</Text>
                      {a.valueBased && <Badge size="xs" variant="light">{t('webMetaAudiences.valueBadge')}</Badge>}
                    </Group>
                    <Text size="xs" c="dimmed">{ruleOf(a)}</Text>
                    {stateLine(a) && <Text size="xs" c="var(--mantine-color-warning-7)">{stateLine(a)}</Text>}
                    {a.lastError && <Text size="xs" c="var(--mantine-color-danger-7)">{a.lastError}</Text>}
                  </Table.Td>
                  <Table.Td>
                    <Badge variant="light" color={STATE_COLOR[a.state]}>{t(STATE_KEY[a.state])}</Badge>
                  </Table.Td>
                  <Table.Td ta="right">{a.kind === 'lookalike' ? '—' : a.people.toLocaleString()}</Table.Td>
                  <Table.Td ta="right">
                    {a.kind === 'lookalike'
                      ? a.approxLower != null
                        ? `${a.approxLower.toLocaleString()}+`
                        : '—'
                      : a.uploaded.toLocaleString()}
                  </Table.Td>
                  <Table.Td ta="right">
                    {a.kind !== 'lookalike' && a.matchRate != null ? (
                      <Tooltip label={t('webMetaAudiences.matchHelp', { est: (a.approxLower ?? 0).toLocaleString(), invalid: a.lastInvalid ?? 0 })} multiline w={260}>
                        <span>{Math.round(a.matchRate * 100)}%</span>
                      </Tooltip>
                    ) : (
                      '—'
                    )}
                  </Table.Td>
                  <Table.Td>{when(a.lastSyncedAt)}</Table.Td>
                  <Table.Td>
                    {a.usedIn.length ? (
                      <Tooltip label={a.usedIn.map((x) => `${x.name} (${x.status ?? ''})`).join(', ')} multiline w={280}>
                        <span>{t('webMetaAudiences.adSets', { n: a.usedIn.length })}</span>
                      </Tooltip>
                    ) : (
                      <Text size="sm" c="dimmed">{a.metaAudienceId ? t('webMetaAudiences.notUsed') : '—'}</Text>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      <Accordion variant="separated" radius="md">
        <Accordion.Item value="seeds">
          <Accordion.Control>{t('webMetaAudiences.sec.seeds')}</Accordion.Control>
          <Accordion.Panel>
            <Stack gap="sm">
              {sw('seedBuyers', 'webMetaAudiences.set.seedBuyers')}
              {sw('seedBuyersValue', 'webMetaAudiences.set.seedBuyersValue', 'webMetaAudiences.set.seedBuyersValueHelp')}
              {sw('seedQualified', 'webMetaAudiences.set.seedQualified')}
              {sw('seedVisitors', 'webMetaAudiences.set.seedVisitors')}
              {sw('seedProductFamilies', 'webMetaAudiences.set.seedProductFamilies', 'webMetaAudiences.set.minHelp')}
              {sw('seedCustomerTypes', 'webMetaAudiences.set.seedCustomerTypes', 'webMetaAudiences.set.minHelp')}
              {sw('wonLeadsAreBuyers', 'webMetaAudiences.set.wonLeadsAreBuyers')}
              {sw('valueIncludesEstimated', 'webMetaAudiences.set.valueIncludesEstimated')}
              <Group gap="md" wrap="wrap">
                {num('buyerDays', 'webMetaAudiences.set.buyerDays', 30, 1095)}
                {num('qualifiedDays', 'webMetaAudiences.set.qualifiedDays', 30, 1095)}
              </Group>
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="lookalikes">
          <Accordion.Control>{t('webMetaAudiences.sec.lookalikes')}</Accordion.Control>
          <Accordion.Panel>
            <Stack gap="sm">
              {sw('lookalikeBuyersValue', 'webMetaAudiences.set.lookalikeBuyersValue')}
              {sw('lookalikeBuyers', 'webMetaAudiences.set.lookalikeBuyers')}
              {sw('lookalikeQualified', 'webMetaAudiences.set.lookalikeQualified')}
              <Select
                label={t('webMetaAudiences.set.lookalikeRatio')}
                description={t('webMetaAudiences.set.lookalikeRatioHelp')}
                data={Array.from({ length: 10 }, (_, i) => ({ value: String((i + 1) / 100), label: `${i + 1}%` }))}
                value={String(s.lookalikeRatio)}
                onChange={(v) => v && save.mutate({ lookalikeRatio: Number(v) })}
                allowDeselect={false}
                maw={260}
              />
              <TagsInput
                label={t('webMetaAudiences.set.lookalikeCountries')}
                description={t(data.lookalikeCountriesOnAdSet ? 'webMetaAudiences.set.countriesOnAdSet' : 'webMetaAudiences.set.lookalikeCountriesHelp')}
                value={s.lookalikeCountries}
                onChange={(v) => save.mutate({ lookalikeCountries: v.map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z]{2}$/.test(x)).slice(0, 5) })}
                maxTags={5}
                maw={360}
              />
              {num('recreateChangePct', 'webMetaAudiences.set.recreateChangePct', 20, 100, 'webMetaAudiences.set.recreateHelp')}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="exclusions">
          <Accordion.Control>{t('webMetaAudiences.sec.exclusions')}</Accordion.Control>
          <Accordion.Panel>
            <Stack gap="sm">
              <Text size="xs" c="dimmed">{t('webMetaAudiences.neverSentHelp')}</Text>
              {sw('excludeCustomers', 'webMetaAudiences.set.excludeCustomers')}
              {sw('excludeJunk', 'webMetaAudiences.set.excludeJunk')}
              <Group gap="md" wrap="wrap">
                {num('excludeLostDays', 'webMetaAudiences.set.excludeLostDays', 0, 1095, 'webMetaAudiences.set.zeroOff')}
                {num('excludeChattedDays', 'webMetaAudiences.set.excludeChattedDays', 0, 365, 'webMetaAudiences.set.zeroOff')}
              </Group>
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="sync">
          <Accordion.Control>{t('webMetaAudiences.sec.sync')}</Accordion.Control>
          <Accordion.Panel>
            <Stack gap="sm">
              <Select
                label={t('webMetaAudiences.set.syncMethod')}
                description={t('webMetaAudiences.set.syncMethodHelp')}
                data={[
                  { value: 'auto', label: t('webMetaAudiences.method.auto') },
                  { value: 'incremental', label: t('webMetaAudiences.method.incremental') },
                  { value: 'replace', label: t('webMetaAudiences.method.replace') },
                ]}
                value={s.syncMethod}
                onChange={(v) => v && save.mutate({ syncMethod: v as Settings['syncMethod'] })}
                allowDeselect={false}
                maw={360}
              />
              <Text size="xs" c="dimmed">{t('webMetaAudiences.boostUsesExclusion')}</Text>
              {data.runs.slice(0, 5).map((r) => (
                <Text key={r.id} size="xs" c={r.status === 'failed' ? 'var(--mantine-color-danger-7)' : 'dimmed'}>
                  {when(r.startedAt)} · {t(r.dryRun ? 'webMetaAudiences.run.dry' : 'webMetaAudiences.run.sync')} · {t(`webMetaAudiences.runStatus.${r.status}` as AppKey)}
                  {r.error ? ` · ${r.error}` : ''}
                </Text>
              ))}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </Paper>
  );
}
