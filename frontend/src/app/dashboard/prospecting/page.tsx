'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  Menu,
  Modal,
  MultiSelect,
  NumberInput,
  PasswordInput,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  TagsInput,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconChartBar, IconRadar, IconDots, IconDownload, IconList, IconSparkles, IconPlayerPause, IconPlayerPlay, IconPlus, IconSearch, IconSettings, IconUserSearch } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { translateServerText } from '@/i18n/languages';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { errorMessage } from '@/components/email-marketing/types';
import {
  BASE,
  EMPLOYEE_RANGES,
  ListStats,
  SENIORITIES,
  StatusBadge,
  listSummary,
  rangeLabel,
  useListActions,
  type Filters,
  type ListRow,
  type Preview,
  type Settings,
} from '@/components/prospecting/shared';
import { ResearchModal } from '@/components/prospecting/ResearchModal';
import { HuntsPanel } from '@/components/prospecting/hunts/HuntsPanel';
import { UsagePanel } from '@/components/prospecting/hunts/UsagePanel';

const TABS = ['hunts', 'lists', 'usage', 'settings'] as const;

export default function ProspectingPage() {
  const { t } = useT();
  const router = useRouter();
  const params = useSearchParams();
  const initial = params.get('tab');
  const [tab, setTab] = useState<string | null>(TABS.includes(initial as any) ? initial : 'hunts');
  useMcpHintsTab(tab);
  const [newOpen, setNewOpen] = useState(false);
  const [researchOpen, setResearchOpen] = useState(false);

  const settings = useQuery<Settings>({ queryKey: ['prospecting-settings'], queryFn: () => api.get(`${BASE}/settings`) });

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start">
        <Stack gap={0}>
          <Title order={2}>{t('webProspecting.title')}</Title>
          <Text size="sm" c="dimmed">{tab === 'lists' ? t('webProspecting.subtitle') : t('webLeadhood.subtitle')}</Text>
        </Stack>
        <Group gap="xs" display={tab === 'lists' ? undefined : 'none'}>
          <Button variant="light" leftSection={<IconSparkles size={16} />} onClick={() => setResearchOpen(true)}>
            {t('webProspecting.research.open')}
          </Button>
          <Button leftSection={<IconPlus size={16} />} disabled={!settings.data?.ready} onClick={() => setNewOpen(true)}>
            {t('webProspecting.newList')}
          </Button>
        </Group>
      </Group>

      {settings.error ? <Alert color="danger">{(settings.error as Error).message}</Alert> : null}
      {tab === 'lists' && settings.data && !settings.data.ready && (
        <Alert color="warning" title={t('webProspecting.setup.title')}>
          <Stack gap={4}>
            <Text size="sm">{t('webProspecting.setup.help')}</Text>
            {process.env.NEXT_PUBLIC_LEADHOOD_FULL_PLATFORM === 'true' ? (
              <Text size="sm">{t('webProspecting.linkedinHelp')}</Text>
            ) : null}
            <Group gap="xs">
              <Button size="xs" variant="light" onClick={() => setTab('settings')}>{t('webProspecting.setup.open')}</Button>
              {process.env.NEXT_PUBLIC_LEADHOOD_FULL_PLATFORM === 'true' ? (
                <Button size="xs" variant="light" component="a" href="/downloads/ventaiq-capture.zip" download leftSection={<IconDownload size={14} />}>
                  {t('webProspecting.downloadExtension')}
                </Button>
              ) : null}
            </Group>
          </Stack>
        </Alert>
      )}

      <Tabs value={tab} onChange={setTab} variant="pills" radius="md">
        <Tabs.List mb="md">
          <Tabs.Tab value="hunts" leftSection={<IconRadar size={16} />}>{t('webLeadhood.tab.hunts')}</Tabs.Tab>
          <Tabs.Tab value="lists" leftSection={<IconList size={16} />}>{t('webProspecting.tab.lists')}</Tabs.Tab>
          <Tabs.Tab value="usage" leftSection={<IconChartBar size={16} />}>{t('webLeadhood.tab.usage')}</Tabs.Tab>
          <Tabs.Tab value="settings" leftSection={<IconSettings size={16} />}>{t('webProspecting.tab.settings')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="hunts">
          <HuntsPanel settings={settings.data} />
        </Tabs.Panel>
        <Tabs.Panel value="usage">{tab === 'usage' && <UsagePanel />}</Tabs.Panel>
        <Tabs.Panel value="lists">
          <Lists onNew={() => setNewOpen(true)} canCreate={!!settings.data?.ready} onOpen={(id) => router.push(`/dashboard/prospecting/${id}`)} />
        </Tabs.Panel>
        <Tabs.Panel value="settings">{settings.data && <SettingsPanel settings={settings.data} />}</Tabs.Panel>
      </Tabs>

      <NewListModal opened={newOpen} onClose={() => setNewOpen(false)} settings={settings.data} />
      <ResearchModal opened={researchOpen} onClose={() => setResearchOpen(false)} />
    </Stack>
  );
}

function Lists({ onNew, onOpen, canCreate }: { onNew: () => void; onOpen: (id: string) => void; canCreate: boolean }) {
  const { t } = useT();
  const act = useListActions();
  const lists = useQuery<{ lists: ListRow[] }>({
    queryKey: ['prospect-lists'],
    queryFn: () => api.get(`${BASE}/lists`),
    refetchInterval: (q) => (q.state.data?.lists?.some((l) => l.status === 'building') ? 5_000 : false),
  });
  if (lists.error) return <Alert color="danger">{(lists.error as Error).message}</Alert>;
  if (lists.isLoading) return <Group justify="center" p="xl"><Loader /></Group>;
  const rows = lists.data?.lists || [];
  if (!rows.length) {
    return (
      <Card withBorder padding="xl" radius="md" ta="center">
        <IconUserSearch size={36} style={{ margin: '0 auto', opacity: 0.5 }} />
        <Text fw={600} mt="sm">{t('webProspecting.empty.title')}</Text>
        <Text size="sm" c="dimmed">{t('webProspecting.empty.help')}</Text>
        {/* While the setup banner is up it already says this; don't repeat it here. */}
        {canCreate && process.env.NEXT_PUBLIC_LEADHOOD_FULL_PLATFORM === 'true' ? (
          <Text size="sm" c="dimmed" mb="md">{t('webProspecting.linkedinHelp')}</Text>
        ) : (
          <Box mb="md" />
        )}
        <Group justify="center">
          <Button leftSection={<IconPlus size={16} />} disabled={!canCreate} onClick={onNew}>{t('webProspecting.newList')}</Button>
          {process.env.NEXT_PUBLIC_LEADHOOD_FULL_PLATFORM === 'true' ? (
            <Button variant="light" component="a" href="/downloads/ventaiq-capture.zip" download leftSection={<IconDownload size={16} />}>
              {t('webProspecting.downloadExtension')}
            </Button>
          ) : null}
        </Group>
      </Card>
    );
  }
  return (
    <Stack gap="sm">
      {rows.map((l) => (
        <Card key={l.id} withBorder padding="md" radius="md">
          <Group justify="space-between" align="flex-start" wrap="nowrap">
            <Stack gap={2} style={{ minWidth: 0, cursor: 'pointer' }} onClick={() => onOpen(l.id)}>
              <Group gap="xs">
                <Text fw={600} truncate>{l.name}</Text>
                <StatusBadge status={l.status} />
              </Group>
              <Text size="sm" c="dimmed" truncate>{listSummary(l, t)}</Text>
            </Stack>
            <Group gap="xs" wrap="nowrap">
              {l.source !== 'linkedin' && ['draft', 'paused', 'failed'].includes(l.status) && (
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<IconPlayerPlay size={14} />}
                  loading={act.isPending && act.variables?.id === l.id}
                  onClick={() => void askConfirm(l.source === 'research' ? t('webProspecting.research.startListConfirm') : t('webProspecting.startConfirm', { n: l.maxPeople })).then((ok) => ok && act.mutate({ id: l.id, action: 'start' }))}
                >
                  {l.status === 'draft' ? t('webProspecting.action.start') : t('webProspecting.action.resume')}
                </Button>
              )}
              {l.status === 'building' && (
                <Button size="xs" variant="light" color="caution" leftSection={<IconPlayerPause size={14} />} loading={act.isPending && act.variables?.id === l.id} onClick={() => act.mutate({ id: l.id, action: 'pause' })}>
                  {t('webProspecting.action.pause')}
                </Button>
              )}
              <Menu withinPortal position="bottom-end">
                <Menu.Target>
                  <ActionIcon variant="subtle" aria-label={t('app.more')}><IconDots size={16} /></ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item onClick={() => onOpen(l.id)}>{t('app.open')}</Menu.Item>
                  <Menu.Item color="danger" onClick={() => void askConfirm(t('app.areYouSure'), { danger: true }).then((ok) => ok && act.mutate({ id: l.id, action: 'delete' }))}>{t('app.delete')}</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </Group>
          </Group>
          {(l.total > 0 || l.status === 'building') && (
            <Stack gap={4} mt="sm">
              {l.status === 'building' && <Progress value={l.maxPeople ? (l.total / l.maxPeople) * 100 : 0} size="sm" />}
              <ListStats list={l} />
            </Stack>
          )}
          {l.lastError && <Text size="xs" c="danger" mt={4}>{translateServerText(l.lastError)}</Text>}
        </Card>
      ))}
    </Stack>
  );
}

function NewListModal({ opened, onClose, settings }: { opened: boolean; onClose: () => void; settings?: Settings }) {
  const { t } = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const [name, setName] = useState('');
  const [filters, setFilters] = useState<Filters>({});
  const [maxPeople, setMaxPeople] = useState<number>(100);
  const [preview, setPreview] = useState<Preview | null>(null);
  const set = (k: keyof Filters, v: unknown) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPreview(null);
  };
  const hasFilter = Object.values(filters).some((v) => (Array.isArray(v) ? v.length > 0 : !!v));

  const runPreview = useMutation({
    mutationFn: () => api.post<Preview>(`${BASE}/preview`, { filters, maxPeople }),
    onSuccess: setPreview,
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const create = useMutation({
    mutationFn: async (start: boolean) => {
      const l = await api.post<{ id: string }>(`${BASE}/lists`, { name: name.trim(), filters, maxPeople, matchedTotal: preview?.total });
      if (start) await api.post(`${BASE}/lists/${l.id}/start`);
      return l;
    },
    onSuccess: (l) => {
      qc.invalidateQueries({ queryKey: ['prospect-lists'] });
      onClose();
      setName('');
      setFilters({});
      setPreview(null);
      router.push(`/dashboard/prospecting/${l.id}`);
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const tags = (k: keyof Filters, label: string, placeholder: string) => (
    <TagsInput label={label} placeholder={placeholder} value={(filters[k] as string[]) || []} onChange={(v) => set(k, v)} maxTags={20} clearable />
  );

  return (
    <Modal opened={opened} onClose={onClose} title={t('webProspecting.newList')} size="xl">
      <Stack gap="sm">
        <TextInput label={t('webProspecting.form.name')} placeholder={t('webProspecting.form.namePlaceholder')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          {tags('titles', t('webProspecting.form.titles'), t('webProspecting.form.titlesPlaceholder'))}
          <MultiSelect
            label={t('webProspecting.form.seniorities')}
            data={SENIORITIES.map((s) => ({ value: s, label: t(`webProspecting.seniority.${s}` as any) }))}
            value={filters.seniorities || []}
            onChange={(v) => set('seniorities', v)}
            clearable
          />
          {tags('locations', t('webProspecting.form.locations'), t('webProspecting.form.locationsPlaceholder'))}
          {tags('companyLocations', t('webProspecting.form.companyLocations'), t('webProspecting.form.locationsPlaceholder'))}
          {tags('industries', t('webProspecting.form.industries'), t('webProspecting.form.industriesPlaceholder'))}
          <MultiSelect
            label={t('webProspecting.form.employees')}
            data={EMPLOYEE_RANGES.map((r) => ({ value: r, label: rangeLabel(r) }))}
            value={filters.employeeRanges || []}
            onChange={(v) => set('employeeRanges', v)}
            clearable
          />
          <TextInput label={t('webProspecting.form.keywords')} value={filters.keywords || ''} onChange={(e) => set('keywords', e.currentTarget.value)} />
          {tags('companyDomains', t('webProspecting.form.domains'), t('webProspecting.form.domainsPlaceholder'))}
        </SimpleGrid>
        <NumberInput
          label={t('webProspecting.form.maxPeople')}
          description={t('webProspecting.form.maxPeopleHelp')}
          min={1}
          max={1000}
          value={maxPeople}
          onChange={(v) => {
            setMaxPeople(Math.min(1000, Math.max(1, Number(v) || 100)));
            setPreview(null);
          }}
          maw={260}
        />

        {preview && (
          <Card withBorder padding="md" radius="md">
            <Stack gap="xs">
              <Text fw={600}>{t('webProspecting.preview.matches', { n: preview.total })}</Text>
              <Text size="sm">
                {t('webProspecting.preview.cost', { people: Math.min(preview.maxPeople, preview.total), enrich: preview.estimate.enrichments, verify: preview.estimate.emailChecks })}
              </Text>
              <Text size="xs" c="dimmed">{t('webProspecting.preview.costNote')}</Text>
              {preview.sample.length > 0 && (
                <Table.ScrollContainer minWidth={500}>
                  <Table verticalSpacing="xs">
                    <Table.Tbody>
                      {preview.sample.map((p) => (
                        <Table.Tr key={p.ref}>
                          <Table.Td><Text size="sm">{p.name}</Text></Table.Td>
                          <Table.Td><Text size="sm" c="dimmed">{p.title}</Text></Table.Td>
                          <Table.Td><Text size="sm">{p.company}</Text></Table.Td>
                          <Table.Td>{p.hasEmail ? <Badge size="xs" variant="light" color="success">{t('webProspecting.preview.hasEmail')}</Badge> : null}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              )}
            </Stack>
          </Card>
        )}

        <Text size="xs" c="dimmed">{t('webProspecting.form.note')}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
          <Button variant="light" leftSection={<IconSearch size={16} />} disabled={!hasFilter || !settings?.ready} loading={runPreview.isPending} onClick={() => runPreview.mutate()}>
            {t('webProspecting.preview.run')}
          </Button>
          <Button variant="light" disabled={!preview || !name.trim()} loading={create.isPending} onClick={() => create.mutate(false)}>
            {t('webProspecting.form.saveDraft')}
          </Button>
          <Button
            disabled={!preview || !name.trim() || !preview.total}
            loading={create.isPending}
            onClick={() => void askConfirm(t('webProspecting.startConfirm', { n: maxPeople })).then((ok) => ok && create.mutate(true))}
          >
            {t('webProspecting.form.createStart')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function SettingsPanel({ settings }: { settings: Settings }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [apolloKey, setApolloKey] = useState('');
  const [verifierKey, setVerifierKey] = useState('');
  const [verifier, setVerifier] = useState(settings.verifier);
  const [allowRisky, setAllowRisky] = useState(settings.allowRisky);
  const [sdKey, setSdKey] = useState('');
  const [outreachMode, setOutreachMode] = useState(settings.outreachMode);
  const [autoDailyCap, setAutoDailyCap] = useState<number>(settings.autoDailyCap);

  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.patch(`${BASE}/settings`, patch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['prospecting-settings'] });
      setApolloKey('');
      setVerifierKey('');
      setSdKey('');
      notifications.show({ color: 'success', message: t('app.saved') });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; code?: string }>(`${BASE}/settings/test`),
    onSuccess: (r) =>
      notifications.show(
        r.ok
          ? { color: 'success', message: t('webProspecting.settings.testOk') }
          : { color: 'danger', message: t(`webProspecting.settings.test.${r.code || 'failed'}` as any) },
      ),
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const sdTest = useMutation({
    mutationFn: () =>
      api.post<{ ok: boolean; code?: string; creditsLeft?: number | null; creditsLimit?: number | null }>(`${BASE}/settings/test`, { provider: 'scrapingdog' }),
    onSuccess: (r) =>
      notifications.show(
        r.ok
          ? {
              color: 'success',
              message:
                r.creditsLeft != null && r.creditsLimit != null
                  ? t('webLeadhood.sd.testOk', { left: r.creditsLeft, limit: r.creditsLimit })
                  : t('webLeadhood.sd.testOkShort'),
            }
          : { color: 'danger', message: t(`webLeadhood.sd.test.${r.code || 'failed'}` as any) },
      ),
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const patch = () => ({
    ...(sdKey.trim() ? { scrapingdogApiKey: sdKey.trim() } : {}),
    outreachMode,
    autoDailyCap,
    ...(apolloKey.trim() ? { apolloApiKey: apolloKey.trim() } : {}),
    ...(verifierKey.trim() ? { verifierApiKey: verifierKey.trim() } : {}),
    verifier,
    allowRisky,
  });

  return (
    <Stack gap="md" maw={720}>
      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Text fw={600}>{t('webLeadhood.sd.title')}</Text>
          <Text size="sm" c="dimmed">{t('webLeadhood.sd.help')}</Text>
          {settings.demoMode && <Alert color="info" variant="light">{t('webLeadhood.sd.demo')}</Alert>}
          <PasswordInput
            label={t('webLeadhood.sd.key')}
            placeholder={settings.scrapingdogKeySource === 'org' ? t('webProspecting.settings.keySaved', { hint: settings.scrapingdogKeyHint || '' }) : t('webProspecting.settings.keyPaste')}
            description={settings.scrapingdogKeySource === 'env' ? t('webLeadhood.sd.fromEnv') : undefined}
            value={sdKey}
            onChange={(e) => setSdKey(e.currentTarget.value)}
            autoComplete="off"
          />
          <Group gap="xs">
            {settings.scrapingdogKeySet && (
              <Button size="xs" variant="light" loading={sdTest.isPending} onClick={() => sdTest.mutate()}>{t('webProspecting.settings.test')}</Button>
            )}
            {settings.scrapingdogKeySource === 'org' && (
              <Button size="xs" variant="subtle" color="danger" onClick={() => void askConfirm(t('app.areYouSure'), { danger: true }).then((ok) => ok && save.mutate({ scrapingdogApiKey: '' }))}>{t('webProspecting.settings.removeKey')}</Button>
            )}
          </Group>
        </Stack>
      </Card>
      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Text fw={600}>{t('webLeadhood.outreach.title')}</Text>
          <Text size="sm" c="dimmed">{t('webLeadhood.outreach.help')}</Text>
          <Select
            label={t('webLeadhood.outreach.mode')}
            value={outreachMode}
            onChange={(v) => setOutreachMode((v as Settings['outreachMode']) || 'approve')}
            data={[
              { value: 'watch', label: t('webLeadhood.outreach.watch') },
              { value: 'approve', label: t('webLeadhood.outreach.approve') },
              { value: 'auto', label: t('webLeadhood.outreach.auto') },
            ]}
          />
          {outreachMode === 'auto' && (
            <NumberInput
              label={t('webLeadhood.outreach.cap')}
              description={t('webLeadhood.outreach.capHelp')}
              min={1}
              max={500}
              value={autoDailyCap}
              onChange={(v) => setAutoDailyCap(Number(v) || 1)}
            />
          )}
        </Stack>
      </Card>
      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Text fw={600}>{t('webProspecting.settings.apolloTitle')}</Text>
          <Text size="sm" c="dimmed">{t('webProspecting.settings.apolloHelp')}</Text>
          <PasswordInput
            label={t('webProspecting.settings.apolloKey')}
            placeholder={settings.apolloKeySet ? t('webProspecting.settings.keySaved', { hint: settings.apolloKeyHint || '' }) : t('webProspecting.settings.keyPaste')}
            value={apolloKey}
            onChange={(e) => setApolloKey(e.currentTarget.value)}
            autoComplete="off"
          />
          <Group gap="xs">
            {settings.apolloKeySet && (
              <>
                <Button size="xs" variant="light" loading={test.isPending} onClick={() => test.mutate()}>{t('webProspecting.settings.test')}</Button>
                <Button size="xs" variant="subtle" color="danger" onClick={() => void askConfirm(t('app.areYouSure'), { danger: true }).then((ok) => ok && save.mutate({ apolloApiKey: '' }))}>{t('webProspecting.settings.removeKey')}</Button>
              </>
            )}
          </Group>
        </Stack>
      </Card>
      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Text fw={600}>{t('webProspecting.settings.checkerTitle')}</Text>
          <Text size="sm" c="dimmed">{t('webProspecting.settings.checkerHelp')}</Text>
          <Select
            label={t('webProspecting.settings.checker')}
            value={verifier}
            onChange={(v) => setVerifier((v as Settings['verifier']) || 'none')}
            data={[
              { value: 'none', label: t('webProspecting.settings.checkerNone') },
              { value: 'zerobounce', label: 'ZeroBounce' },
              { value: 'hunter', label: 'Hunter' },
            ]}
          />
          {verifier === 'hunter' && <Text size="xs" c="dimmed">{t('webProspecting.settings.hunterHelp')}</Text>}
          {verifier !== 'none' && (
            <Group gap="xs" align="flex-end">
              <PasswordInput
                style={{ flex: 1 }}
                label={verifier === 'hunter' ? t('webProspecting.settings.hunterKey') : t('webProspecting.settings.checkerKey')}
                placeholder={settings.verifierKeySet ? t('webProspecting.settings.keySaved', { hint: settings.verifierKeyHint || '' }) : t('webProspecting.settings.keyPaste')}
                value={verifierKey}
                onChange={(e) => setVerifierKey(e.currentTarget.value)}
                autoComplete="off"
              />
              {settings.verifierKeySet && (
                <Button size="xs" variant="subtle" color="danger" onClick={() => void askConfirm(t('app.areYouSure'), { danger: true }).then((ok) => ok && save.mutate({ verifierApiKey: '' }))}>{t('webProspecting.settings.removeKey')}</Button>
              )}
            </Group>
          )}
          <Switch
            label={t('webProspecting.settings.allowRisky')}
            description={t('webProspecting.settings.allowRiskyHelp')}
            checked={allowRisky}
            onChange={(e) => setAllowRisky(e.currentTarget.checked)}
          />
        </Stack>
      </Card>
      <Text size="xs" c="dimmed">{t('webProspecting.settings.privacy')}</Text>
      <Group justify="flex-end">
        <Button loading={save.isPending} onClick={() => save.mutate(patch())}>{t('app.save')}</Button>
      </Group>
    </Stack>
  );
}
