'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconChartBar, IconDots, IconMail, IconPlus, IconSparkles, IconTemplate, IconUsers, IconSettings } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { translateServerText } from '@/i18n/languages';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { AudienceBuilder } from '@/components/email-marketing/AudienceBuilder';
import {
  STATUS_COLOR,
  campaignStatusLabel,
  errorMessage,
  pct,
  type Audience,
  type CampaignRow,
  type Overview,
  type Template,
} from '@/components/email-marketing/types';

const TABS = ['campaigns', 'templates', 'audiences', 'settings'] as const;

export default function EmailMarketingPage() {
  const { t, locale } = useT();
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const initial = params.get('tab');
  const [tab, setTab] = useState<string | null>(TABS.includes(initial as any) ? initial : 'campaigns');
  useMcpHintsTab(tab);

  const overview = useQuery<Overview>({
    queryKey: ['email-overview'],
    // settings / fromAddresses are read straight away: an answer without them must not crash the page.
    queryFn: () => api.get<Overview>('/v1/email-marketing/overview').then((o) => ({ ...o, settings: o?.settings ?? ({} as Overview['settings']), fromAddresses: o?.fromAddresses ?? [] })),
  });
  const canSend = !!overview.data?.canSend;
  const campaigns = useQuery<CampaignRow[]>({
    queryKey: ['email-campaigns'],
    queryFn: () => api.get('/v1/email-marketing/campaigns'),
    refetchInterval: (q) => (Array.isArray(q.state.data) && q.state.data.some((c) => c.status === 'sending') ? 15_000 : false),
  });
  const templates = useQuery<Template[]>({ queryKey: ['email-templates'], queryFn: () => api.get('/v1/email-marketing/templates'), enabled: tab === 'templates' || tab === 'campaigns' });
  const audiences = useQuery<Audience[]>({ queryKey: ['email-audiences'], queryFn: () => api.get('/v1/email-marketing/audiences'), enabled: tab === 'audiences' || tab === 'campaigns' });

  const [newOpen, setNewOpen] = useState(false);
  const [audienceEdit, setAudienceEdit] = useState<Audience | null | undefined>(undefined);
  const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '');

  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) =>
      action === 'delete' ? api.delete(`/v1/email-marketing/campaigns/${id}`) : api.post(`/v1/email-marketing/campaigns/${id}/${action}`),
    onSuccess: (res: any, v) => {
      qc.invalidateQueries({ queryKey: ['email-campaigns'] });
      if (v.action === 'duplicate' && res?.id) router.push(`/dashboard/email-marketing/campaigns/${res.id}`);
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const templateAct = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'duplicate' | 'archive' }) => api.post(`/v1/email-marketing/templates/${id}/${action}`, action === 'archive' ? { archived: true } : {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['email-templates'] }),
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const newTemplate = useMutation({
    mutationFn: () => api.post<Template>('/v1/email-marketing/templates', { name: t('webEmailMarketing.templates.untitled'), blocks: [] }),
    onSuccess: (tpl) => router.push(`/dashboard/email-marketing/templates/${tpl.id}`),
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const archiveAudience = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/email-marketing/audiences/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['email-audiences'] }),
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const setupMissing = overview.data && (!overview.data.settings.postalAddress || !overview.data.fromAddresses.length);

  const renderCampaigns = () => {
    if (campaigns.error) return <Alert color="danger">{(campaigns.error as Error).message}</Alert>;
    if (campaigns.isLoading) return <Group justify="center" p="xl"><Loader /></Group>;
    const rows = campaigns.data || [];
    if (!rows.length) {
      return (
        <Card withBorder padding="xl" radius="md" ta="center">
          <IconMail size={36} style={{ margin: '0 auto', opacity: 0.5 }} />
          <Text fw={600} mt="sm">{t('webEmailMarketing.campaigns.emptyTitle')}</Text>
          <Text size="sm" c="dimmed" mb="md">{t('webEmailMarketing.campaigns.emptyHelp')}</Text>
          <Group justify="center">
            <Button leftSection={<IconPlus size={16} />} onClick={() => setNewOpen(true)}>{t('webEmailMarketing.campaigns.new')}</Button>
          </Group>
        </Card>
      );
    }
    return (
      <Stack gap="sm">
        {rows.map((c) => {
          const s = c.stats;
          const done = s.sent + s.failed + s.skipped;
          return (
            <Card key={c.id} withBorder padding="md" radius="md">
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Stack gap={2} style={{ minWidth: 0, cursor: 'pointer' }} onClick={() => router.push(`/dashboard/email-marketing/campaigns/${c.id}`)}>
                  <Group gap="xs">
                    <Text fw={600} truncate>{c.name}</Text>
                    <Badge color={STATUS_COLOR[c.status] || 'neutral'}>{campaignStatusLabel(t, c.status)}</Badge>
                    {c.kind === 'cold' && <Badge variant="light" color="info">{t('webColdEmail.badge')}</Badge>}
                  </Group>
                  <Text size="sm" c="dimmed" truncate>{c.subject || t('webEmailMarketing.campaigns.noSubject')}</Text>
                  <Text size="xs" c="dimmed">
                    {[c.audienceName ? t('webEmailMarketing.campaigns.toAudience', { name: c.audienceName }) : null,
                      c.status === 'scheduled' && c.scheduledAt ? t('webEmailMarketing.campaigns.scheduledFor', { when: fmt(c.scheduledAt) }) : null,
                      c.completedAt ? t('webEmailMarketing.campaigns.finished', { when: fmt(c.completedAt) }) : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </Stack>
                <Group gap="xs" wrap="nowrap">
                  {(s.sent > 0 || c.status === 'sent') && (
                    <Button size="xs" variant="light" leftSection={<IconChartBar size={14} />} onClick={() => router.push(`/dashboard/email-marketing/campaigns/${c.id}/report`)}>
                      {t('webEmailMarketing.campaigns.report')}
                    </Button>
                  )}
                  {canSend && c.status === 'sending' && (
                    <Button size="xs" variant="light" color="caution" loading={act.isPending} onClick={() => act.mutate({ id: c.id, action: 'pause' })}>{t('webEmailMarketing.action.pause')}</Button>
                  )}
                  {canSend && c.status === 'paused' && (
                    <Button size="xs" variant="light" loading={act.isPending} onClick={() => act.mutate({ id: c.id, action: 'resume' })}>{t('webEmailMarketing.action.resume')}</Button>
                  )}
                  <Menu withinPortal position="bottom-end">
                    <Menu.Target>
                      <ActionIcon variant="subtle" aria-label={t('app.more')}><IconDots size={16} /></ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item onClick={() => router.push(`/dashboard/email-marketing/campaigns/${c.id}`)}>{t('app.open')}</Menu.Item>
                      <Menu.Item onClick={() => act.mutate({ id: c.id, action: 'duplicate' })}>{t('webEmailMarketing.action.duplicate')}</Menu.Item>
                      {canSend && ['scheduled', 'sending', 'paused'].includes(c.status) && (
                        <Menu.Item color="danger" onClick={() => void askConfirm(t('webEmailMarketing.action.cancelConfirm'), { danger: true }).then((ok) => ok && act.mutate({ id: c.id, action: 'cancel' }))}>{t('webEmailMarketing.action.cancelCampaign')}</Menu.Item>
                      )}
                      {canSend && ['draft', 'cancelled'].includes(c.status) && (
                        <Menu.Item color="danger" onClick={() => void askConfirm(t('app.areYouSure'), { danger: true }).then((ok) => ok && act.mutate({ id: c.id, action: 'delete' }))}>{t('app.delete')}</Menu.Item>
                      )}
                    </Menu.Dropdown>
                  </Menu>
                </Group>
              </Group>
              {s.total > 0 && (
                <Stack gap={4} mt="sm">
                  {['sending', 'paused'].includes(c.status) && <Progress value={s.total ? (done / s.total) * 100 : 0} size="sm" />}
                  <Group gap="lg">
                    <Text size="xs">{t('webEmailMarketing.stats.sent')}: <b>{s.sent}</b></Text>
                    <Text size="xs">{t('webEmailMarketing.stats.opened')}: <b>{pct(s.opened, s.sent)}</b></Text>
                    <Text size="xs">{t('webEmailMarketing.stats.clicked')}: <b>{pct(s.clicked, s.sent)}</b></Text>
                    <Text size="xs">{t('webEmailMarketing.stats.unsubscribed')}: <b>{s.unsubscribed}</b></Text>
                    <Text size="xs">{t('webEmailMarketing.stats.bounced')}: <b>{s.bounced}</b></Text>
                    {s.pending > 0 && <Text size="xs" c="dimmed">{t('webEmailMarketing.stats.pending', { n: s.pending })}</Text>}
                  </Group>
                </Stack>
              )}
              {c.lastError && <Text size="xs" c="danger" mt={4}>{translateServerText(c.lastError)}</Text>}
            </Card>
          );
        })}
      </Stack>
    );
  };

  const renderTemplates = () => {
    if (templates.error) return <Alert color="danger">{(templates.error as Error).message}</Alert>;
    if (templates.isLoading) return <Group justify="center" p="xl"><Loader /></Group>;
    const rows = templates.data || [];
    return (
      <Stack gap="sm">
        <Group justify="flex-end">
          <Button leftSection={<IconPlus size={16} />} variant="light" loading={newTemplate.isPending} onClick={() => newTemplate.mutate()}>{t('webEmailMarketing.templates.new')}</Button>
        </Group>
        {!rows.length ? (
          <Card withBorder padding="xl" radius="md" ta="center">
            <IconTemplate size={36} style={{ margin: '0 auto', opacity: 0.5 }} />
            <Text fw={600} mt="sm">{t('webEmailMarketing.templates.emptyTitle')}</Text>
            <Text size="sm" c="dimmed">{t('webEmailMarketing.templates.emptyHelp')}</Text>
          </Card>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
            {rows.map((tpl) => (
              <Card key={tpl.id} withBorder radius="md" padding="md">
                <Group justify="space-between" wrap="nowrap">
                  <Text fw={600} truncate style={{ cursor: 'pointer' }} onClick={() => router.push(`/dashboard/email-marketing/templates/${tpl.id}`)}>{tpl.name}</Text>
                  <Menu withinPortal position="bottom-end">
                    <Menu.Target><ActionIcon variant="subtle" aria-label={t('app.more')}><IconDots size={16} /></ActionIcon></Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item onClick={() => router.push(`/dashboard/email-marketing/templates/${tpl.id}`)}>{t('app.edit')}</Menu.Item>
                      <Menu.Item onClick={() => templateAct.mutate({ id: tpl.id, action: 'duplicate' })}>{t('webEmailMarketing.action.duplicate')}</Menu.Item>
                      {canSend && <Menu.Item color="danger" onClick={() => templateAct.mutate({ id: tpl.id, action: 'archive' })}>{t('webEmailMarketing.action.archive')}</Menu.Item>}
                    </Menu.Dropdown>
                  </Menu>
                </Group>
                <Text size="sm" c="dimmed" lineClamp={1}>{tpl.subject || t('webEmailMarketing.campaigns.noSubject')}</Text>
                <Text size="xs" c="dimmed" mt={4}>{t('webEmailMarketing.templates.blocks', { n: tpl.blocks.length })} · {fmt(tpl.updatedAt)}</Text>
              </Card>
            ))}
          </SimpleGrid>
        )}
      </Stack>
    );
  };

  const sourceLabel = (s: Audience['source']) =>
    ({ tag: t('webEmailMarketing.audience.sourceTag'), segment: t('webEmailMarketing.audience.sourceSegment'), filter: t('webEmailMarketing.audience.sourceFilter'), csv: t('webEmailMarketing.audience.sourceCsv'), prospect_list: t('webColdEmail.audience.source') })[s];

  const renderAudiences = () => {
    if (audiences.error) return <Alert color="danger">{(audiences.error as Error).message}</Alert>;
    if (audiences.isLoading) return <Group justify="center" p="xl"><Loader /></Group>;
    const rows = audiences.data || [];
    return (
      <Stack gap="sm">
        {canSend ? (
          <Group justify="flex-end">
            <Button leftSection={<IconPlus size={16} />} variant="light" onClick={() => setAudienceEdit(null)}>{t('webEmailMarketing.audience.new')}</Button>
          </Group>
        ) : (
          <Alert color="info">{t('webEmailMarketing.audience.agentNote')}</Alert>
        )}
        {!rows.length ? (
          <Card withBorder padding="xl" radius="md" ta="center">
            <IconUsers size={36} style={{ margin: '0 auto', opacity: 0.5 }} />
            <Text fw={600} mt="sm">{t('webEmailMarketing.audience.emptyTitle')}</Text>
            <Text size="sm" c="dimmed">{t('webEmailMarketing.audience.emptyHelp')}</Text>
          </Card>
        ) : (
          <Card withBorder radius="md" padding={0}>
            <Table.ScrollContainer minWidth={560}>
              <Table verticalSpacing="sm" highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webEmailMarketing.audience.name')}</Table.Th>
                    <Table.Th>{t('webEmailMarketing.audience.source')}</Table.Th>
                    <Table.Th>{t('webEmailMarketing.audience.detail')}</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((a) => (
                    <Table.Tr key={a.id}>
                      <Table.Td><Text fw={500}>{a.name}</Text></Table.Td>
                      <Table.Td><Badge variant="light">{sourceLabel(a.source)}</Badge></Table.Td>
                      <Table.Td>
                        <Text size="sm" c="dimmed">
                          {a.source === 'prospect_list'
                            ? t('webColdEmail.audience.coldOnly')
                            : a.source === 'csv'
                            ? t('webEmailMarketing.audience.contacts', { n: a.contactCount ?? 0 })
                            : a.leadQuery?.tag || a.filterSpec?.explanation || (a.leadQuery?.segmentId ? t('webEmailMarketing.audience.sourceSegment') : t('webEmailMarketing.audience.allLeads'))}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        {canSend && (
                          <Group gap="xs" justify="flex-end">
                            <Button size="xs" variant="subtle" onClick={() => setAudienceEdit(a)}>{t('app.edit')}</Button>
                            <Button size="xs" variant="subtle" color="danger" onClick={() => void askConfirm(t('app.areYouSure'), { danger: true }).then((ok) => ok && archiveAudience.mutate(a.id))}>{t('app.remove')}</Button>
                          </Group>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        )}
        <AudienceBuilder opened={audienceEdit !== undefined} audience={audienceEdit} onClose={() => setAudienceEdit(undefined)} />
      </Stack>
    );
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start">
        <Stack gap={0}>
          <Title order={2}>{t('webEmailMarketing.title')}</Title>
          <Text size="sm" c="dimmed">{t('webEmailMarketing.subtitle')}</Text>
        </Stack>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setNewOpen(true)}>{t('webEmailMarketing.campaigns.new')}</Button>
      </Group>

      {overview.error ? <Alert color="danger">{(overview.error as Error).message}</Alert> : null}
      {setupMissing && (
        <Alert color="warning" title={t('webEmailMarketing.setup.title')}>
          <Stack gap={4}>
            {!overview.data!.fromAddresses.length && <Text size="sm">{t('webEmailMarketing.setup.noSender')}</Text>}
            {!overview.data!.settings.postalAddress && <Text size="sm">{t('webEmailMarketing.setup.noAddress')}</Text>}
            <Group gap="xs">
              {!overview.data!.fromAddresses.length && <Button size="xs" variant="light" onClick={() => router.push('/dashboard/settings/email')}>{t('webEmailMarketing.setup.openEmailSettings')}</Button>}
              {!overview.data!.settings.postalAddress && canSend && <Button size="xs" variant="light" onClick={() => setTab('settings')}>{t('webEmailMarketing.setup.addAddress')}</Button>}
            </Group>
          </Stack>
        </Alert>
      )}

      <Tabs value={tab} onChange={setTab} variant="pills" radius="md">
        <Tabs.List mb="md">
          <Tabs.Tab value="campaigns" leftSection={<IconMail size={16} />}>{t('webEmailMarketing.tab.campaigns')}</Tabs.Tab>
          <Tabs.Tab value="templates" leftSection={<IconTemplate size={16} />}>{t('webEmailMarketing.tab.templates')}</Tabs.Tab>
          <Tabs.Tab value="audiences" leftSection={<IconUsers size={16} />}>{t('webEmailMarketing.tab.audiences')}</Tabs.Tab>
          {canSend && <Tabs.Tab value="settings" leftSection={<IconSettings size={16} />}>{t('webEmailMarketing.tab.settings')}</Tabs.Tab>}
        </Tabs.List>
        <Tabs.Panel value="campaigns">{renderCampaigns()}</Tabs.Panel>
        <Tabs.Panel value="templates">{renderTemplates()}</Tabs.Panel>
        <Tabs.Panel value="audiences">{renderAudiences()}</Tabs.Panel>
        {canSend && <Tabs.Panel value="settings">{overview.data && <SettingsPanel overview={overview.data} />}</Tabs.Panel>}
      </Tabs>

      <NewCampaignModal opened={newOpen} onClose={() => setNewOpen(false)} templates={templates.data || []} audiences={audiences.data || []} />
    </Stack>
  );
}

function NewCampaignModal({ opened, onClose, templates, audiences }: { opened: boolean; onClose: () => void; templates: Template[]; audiences: Audience[] }) {
  const { t } = useT();
  const router = useRouter();
  const [mode, setMode] = useState<'blank' | 'template' | 'ai'>('ai');
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [audienceId, setAudienceId] = useState<string | null>(null);
  const [goal, setGoal] = useState('');
  const [language, setLanguage] = useState('english');
  const qc = useQueryClient();

  const create = useMutation({
    mutationFn: async () => {
      if (mode === 'ai') {
        const res = await api.post<{ campaign: { id: string }; fillIns: string[] }>('/v1/email-marketing/campaigns/ai-draft', { goal, name: name || undefined, audienceId, language });
        return { id: res.campaign.id, fillIns: res.fillIns };
      }
      const c = await api.post<{ id: string }>('/v1/email-marketing/campaigns', {
        name: name || t('webEmailMarketing.campaigns.untitled'),
        templateId: mode === 'template' ? templateId : undefined,
        audienceId,
        blocks: mode === 'blank' ? [] : undefined,
      });
      return { id: c.id, fillIns: [] as string[] };
    },
    onSuccess: (res) => {
      if (res.fillIns?.length) notifications.show({ color: 'info', autoClose: 12_000, title: t('webEmailMarketing.ai.fillInsTitle'), message: res.fillIns.join(' · ') });
      // The list is cached: without this, going back shows "No email campaigns yet" until a reload.
      qc.invalidateQueries({ queryKey: ['email-campaigns'] });
      qc.invalidateQueries({ queryKey: ['email-overview'] });
      onClose();
      router.push(`/dashboard/email-marketing/campaigns/${res.id}`);
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const ok = mode === 'ai' ? goal.trim().length >= 5 : mode === 'template' ? !!templateId : true;
  return (
    <Modal opened={opened} onClose={onClose} title={t('webEmailMarketing.campaigns.new')} size="lg">
      <Stack gap="sm">
        <SegmentedControl
          value={mode}
          onChange={(v) => setMode(v as typeof mode)}
          data={[
            { value: 'ai', label: t('webEmailMarketing.newCampaign.ai') },
            { value: 'template', label: t('webEmailMarketing.newCampaign.template') },
            { value: 'blank', label: t('webEmailMarketing.newCampaign.blank') },
          ]}
        />
        <TextInput label={t('webEmailMarketing.newCampaign.name')} placeholder={t('webEmailMarketing.newCampaign.namePlaceholder')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
        {mode === 'ai' && (
          <>
            <Textarea autosize minRows={3} label={t('webEmailMarketing.newCampaign.goal')} placeholder={t('webEmailMarketing.newCampaign.goalPlaceholder')} value={goal} onChange={(e) => setGoal(e.currentTarget.value)} />
            <Select
              label={t('webEmailMarketing.newCampaign.language')}
              value={language}
              onChange={(v) => setLanguage(v || 'english')}
              data={[
                { value: 'english', label: 'English' },
                { value: 'hinglish', label: 'Hinglish' },
                { value: 'hindi', label: 'हिन्दी' },
              ]}
            />
          </>
        )}
        {mode === 'template' && (
          <Select
            label={t('webEmailMarketing.newCampaign.pickTemplate')}
            data={templates.map((tp) => ({ value: tp.id, label: tp.name }))}
            value={templateId}
            onChange={setTemplateId}
            nothingFoundMessage={t('webEmailMarketing.templates.emptyTitle')}
          />
        )}
        <Select clearable label={t('webEmailMarketing.newCampaign.audience')} data={audiences.map((a) => ({ value: a.id, label: a.name }))} value={audienceId} onChange={setAudienceId} placeholder={t('webEmailMarketing.newCampaign.audienceLater')} />
        {mode === 'ai' && <Text size="xs" c="dimmed">{t('webEmailMarketing.newCampaign.aiNote')}</Text>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
          <Button loading={create.isPending} disabled={!ok} leftSection={mode === 'ai' ? <IconSparkles size={16} /> : undefined} onClick={() => create.mutate()}>
            {mode === 'ai' ? t('webEmailMarketing.newCampaign.writeDraft') : t('webEmailMarketing.newCampaign.create')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function SettingsPanel({ overview }: { overview: Overview }) {
  const { t } = useT();
  const qc = useQueryClient();
  const s = overview.settings;
  const [form, setForm] = useState({ ...s });
  const save = useMutation({
    mutationFn: () => api.patch('/v1/email-marketing/settings', form),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['email-overview'] });
      notifications.show({ color: 'success', message: t('app.saved') });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });
  const unsubs = useQuery<Array<{ id: string; email: string; source: string; updatedAt: string }>>({ queryKey: ['email-unsubscribes'], queryFn: () => api.get('/v1/email-marketing/unsubscribes') });
  return (
    <Stack gap="md" maw={720}>
      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Text fw={600}>{t('webEmailMarketing.settings.footerTitle')}</Text>
          <Text size="sm" c="dimmed">{t('webEmailMarketing.settings.footerHelp')}</Text>
          <TextInput label={t('webEmailMarketing.settings.businessName')} value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.currentTarget.value })} />
          <Textarea autosize minRows={2} label={t('webEmailMarketing.settings.postalAddress')} value={form.postalAddress} onChange={(e) => setForm({ ...form, postalAddress: e.currentTarget.value })} />
          <TextInput label={t('webEmailMarketing.settings.footerNote')} value={form.footerNote} onChange={(e) => setForm({ ...form, footerNote: e.currentTarget.value })} />
        </Stack>
      </Card>
      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Text fw={600}>{t('webEmailMarketing.settings.sendingTitle')}</Text>
          <Select
            label={t('webEmailMarketing.settings.defaultSender')}
            data={overview.fromAddresses.map((a) => ({ value: a.id, label: a.displayName ? `${a.displayName} <${a.address}>` : a.address }))}
            value={form.defaultFromAddressId}
            onChange={(v) => setForm({ ...form, defaultFromAddressId: v })}
            placeholder={overview.fromAddresses.length ? undefined : t('webEmailMarketing.setup.noSender')}
          />
          <NumberInput label={t('webEmailMarketing.settings.rate')} description={t('webEmailMarketing.settings.rateHelp')} min={1} max={600} value={form.sendRatePerMinute} onChange={(v) => setForm({ ...form, sendRatePerMinute: Number(v) || 60 })} />
          <Select
            label={t('webEmailMarketing.settings.consent')}
            value={form.consentMode}
            onChange={(v) => setForm({ ...form, consentMode: (v as typeof form.consentMode) || 'opt_out' })}
            data={[
              { value: 'opt_out', label: t('webEmailMarketing.consent.optOut') },
              { value: 'opt_in_only', label: t('webEmailMarketing.consent.optInOnly') },
            ]}
          />
        </Stack>
      </Card>
      <Group justify="flex-end">
        <Button loading={save.isPending} onClick={() => save.mutate()}>{t('app.save')}</Button>
      </Group>
      <ColdEmailCard />
      <Card withBorder radius="md" padding="md">
        <Text fw={600} mb="xs">{t('webEmailMarketing.settings.unsubscribes')}</Text>
        {unsubs.isLoading ? (
          <Loader size="sm" />
        ) : unsubs.error ? (
          <Text size="sm" c="danger">{(unsubs.error as Error).message}</Text>
        ) : !(unsubs.data || []).length ? (
          <Text size="sm" c="dimmed">{t('webEmailMarketing.settings.noUnsubscribes')}</Text>
        ) : (
          <Stack gap={4}>
            {(unsubs.data || []).slice(0, 50).map((u) => (
              <Group key={u.id} justify="space-between">
                <Text size="sm">{u.email}</Text>
                <Text size="xs" c="dimmed">{new Date(u.updatedAt).toLocaleDateString()}</Text>
              </Group>
            ))}
          </Stack>
        )}
      </Card>
    </Stack>
  );
}

type ColdStatus = {
  sendingOn: boolean;
  enabled: boolean;
  confirmedAt: string | null;
  confirmedByName: string | null;
  consentMode: 'opt_out' | 'opt_in_only';
  timezone: string;
  domains: Array<{ id: string; domain: string; cold: boolean; verified: boolean }>;
  senders: Array<{ id: string; address: string; ready: boolean; warmupStartedAt: string | null; capToday: number; sentToday: number }>;
};

/** Cold email to Prospecting lists: the server switch, the owner's switch with its confirmation, cold domains, warm-up. */
function ColdEmailCard() {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const cold = useQuery<ColdStatus>({ queryKey: ['email-cold'], queryFn: () => api.get('/v1/email-marketing/cold') });
  const onSaved = (data: ColdStatus) => {
    qc.setQueryData(['email-cold'], data);
    qc.invalidateQueries({ queryKey: ['email-overview'] });
    setConfirm(false);
  };
  const onError = (err: unknown) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.patch<ColdStatus>('/v1/email-marketing/cold', { enabled, confirm: enabled ? confirm : undefined }),
    onSuccess: onSaved,
    onError,
  });
  const domain = useMutation({
    mutationFn: (v: { id: string; cold: boolean }) => api.post<ColdStatus>(`/v1/email-marketing/cold/domains/${v.id}`, { cold: v.cold }),
    onSuccess: onSaved,
    onError,
  });
  const d = cold.data;
  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="sm">
        <Text fw={600}>{t('webColdEmail.card.title')}</Text>
        <Text size="sm" c="dimmed">{t('webColdEmail.card.help')}</Text>
        {cold.isLoading ? (
          <Loader size="sm" />
        ) : cold.error ? (
          <Text size="sm" c="danger">{(cold.error as Error).message}</Text>
        ) : d ? (
          <>
            {!d.sendingOn && <Alert color="warning">{t('webColdEmail.card.serverOff')}</Alert>}
            {d.consentMode === 'opt_in_only' && <Alert color="info">{t('webColdEmail.card.optInOnly')}</Alert>}
            {d.enabled ? (
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Text size="sm">
                  {t('webColdEmail.card.onBy', {
                    name: d.confirmedByName || '—',
                    when: d.confirmedAt ? new Date(d.confirmedAt).toLocaleDateString(locale) : '—',
                  })}
                </Text>
                <Button size="xs" variant="light" color="caution" loading={toggle.isPending} onClick={() => toggle.mutate(false)}>
                  {t('webColdEmail.card.turnOff')}
                </Button>
              </Group>
            ) : (
              <Stack gap="xs">
                <Checkbox checked={confirm} onChange={(e) => setConfirm(e.currentTarget.checked)} label={t('webColdEmail.card.confirm')} />
                <Group>
                  <Button size="xs" variant="light" disabled={!confirm} loading={toggle.isPending} onClick={() => toggle.mutate(true)}>
                    {t('webColdEmail.card.turnOn')}
                  </Button>
                </Group>
              </Stack>
            )}
            <Text fw={600} size="sm" mt="xs">{t('webColdEmail.card.domains')}</Text>
            <Text size="xs" c="dimmed">{t('webColdEmail.card.domainsHelp')}</Text>
            {d.domains.length ? (
              <Stack gap={4}>
                {d.domains.map((dm) => (
                  <Group key={dm.id} justify="space-between">
                    <Text size="sm">{dm.domain}</Text>
                    <Switch
                      checked={dm.cold}
                      disabled={domain.isPending}
                      label={t('webColdEmail.card.coldDomain')}
                      onChange={(e) => domain.mutate({ id: dm.id, cold: e.currentTarget.checked })}
                    />
                  </Group>
                ))}
              </Stack>
            ) : (
              <Text size="sm" c="dimmed">{t('webColdEmail.card.noDomains')}</Text>
            )}
            {d.senders.length > 0 && (
              <>
                <Text fw={600} size="sm" mt="xs">{t('webColdEmail.card.senders')}</Text>
                <Stack gap={4}>
                  {d.senders.map((a) => (
                    <Group key={a.id} justify="space-between">
                      <Text size="sm">{a.address}</Text>
                      <Text size="xs" c="dimmed">{t('webColdEmail.card.senderToday', { sent: a.sentToday, cap: a.capToday })}</Text>
                    </Group>
                  ))}
                </Stack>
                <Text size="xs" c="dimmed">{t('webColdEmail.card.warmupHelp', { tz: d.timezone })}</Text>
              </>
            )}
          </>
        ) : null}
      </Stack>
    </Card>
  );
}
