'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Grid,
  Group,
  Loader,
  Modal,
  NumberInput,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconCalendar, IconChartBar, IconDeviceFloppy, IconPlus, IconSend, IconTestPipe, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { translateServerText } from '@/i18n/languages';
import { BlockEditor } from '@/components/email-marketing/BlockEditor';
import { EmailPreview } from '@/components/email-marketing/EmailPreview';
import { AiWriteButton } from '@/components/email-marketing/AiWriteButton';
import { AudienceBuilder, AudienceCountCard } from '@/components/email-marketing/AudienceBuilder';
import { useEmailEditorData } from '@/components/email-marketing/useEmailEditorData';
import {
  STATUS_COLOR,
  campaignStatusLabel,
  errorMessage,
  problemLabel,
  type Audience,
  type Campaign,
  type EmailBlock,
  type FollowupStep,
} from '@/components/email-marketing/types';

type Draft = {
  name: string;
  subject: string;
  preheader: string;
  blocks: EmailBlock[];
  audienceId: string | null;
  fromAddressId: string | null;
  fromName: string;
  replyTo: string;
  /** Cold campaigns: up to 2 follow-ups. */
  steps: FollowupStep[];
};

const MAX_STEPS = 2;
const STEP_DAYS = [3, 4];

const toDraft = (c: Campaign): Draft => ({
  name: c.name,
  subject: c.subject,
  preheader: c.preheader,
  blocks: c.blocks,
  audienceId: c.audienceId,
  fromAddressId: c.fromAddressId,
  fromName: c.fromName || '',
  replyTo: c.replyTo || '',
  steps: c.steps || [],
});

export default function EmailCampaignEditorPage() {
  const { t, locale } = useT();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { overview, mergeFields, productOptions } = useEmailEditorData();
  const canSend = !!overview.data?.canSend;

  const campaign = useQuery<Campaign>({ queryKey: ['email-campaign', id], queryFn: () => api.get(`/v1/email-marketing/campaigns/${id}`) });
  const audiences = useQuery<Audience[]>({ queryKey: ['email-audiences'], queryFn: () => api.get('/v1/email-marketing/audiences') });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [when, setWhen] = useState<Date | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [audienceOpen, setAudienceOpen] = useState(false);

  useEffect(() => {
    if (campaign.data && !dirty) setDraft(toDraft(campaign.data));
  }, [campaign.data, dirty]);

  const c = campaign.data;
  const editable = !!c && ['draft', 'scheduled', 'paused'].includes(c.status);
  const patch = (p: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...p } : d));
    setDirty(true);
  };

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['email-campaign', id] });
    qc.invalidateQueries({ queryKey: ['email-campaigns'] });
  };
  const onError = (err: unknown) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) });

  const save = useMutation({
    mutationFn: () => api.patch<Campaign>(`/v1/email-marketing/campaigns/${id}`, { ...draft, fromName: draft?.fromName || null, replyTo: draft?.replyTo || null }),
    onSuccess: (saved) => {
      setDirty(false);
      qc.setQueryData(['email-campaign', id], saved);
      invalidate();
      notifications.show({ color: 'success', message: t('app.saved') });
    },
    onError,
  });

  const saveFirst = async () => {
    if (dirty && editable) await save.mutateAsync();
  };

  const test = useMutation({
    mutationFn: async () => {
      await saveFirst();
      return api.post<{ results: Array<{ email: string; ok: boolean; error?: string }> }>(`/v1/email-marketing/campaigns/${id}/test`, { to: testTo });
    },
    onSuccess: (res) => {
      setTestOpen(false);
      const bad = res.results.filter((r) => !r.ok);
      notifications.show({
        color: bad.length ? 'warning' : 'success',
        message: bad.length ? bad.map((r) => `${r.email}: ${r.error}`).join('\n') : t('webEmailMarketing.editor.testSent', { n: res.results.length }),
      });
      invalidate();
    },
    onError,
  });

  const action = useMutation({
    mutationFn: async (a: { action: string; body?: unknown }) => {
      if (['send', 'schedule'].includes(a.action)) await saveFirst();
      return api.post<Campaign>(`/v1/email-marketing/campaigns/${id}/${a.action}`, a.body || {});
    },
    onSuccess: (_res, a) => {
      setScheduleOpen(false);
      setSendOpen(false);
      invalidate();
      if (a.action === 'send') notifications.show({ color: 'success', message: t('webEmailMarketing.editor.sendingStarted') });
      if (a.action === 'schedule') notifications.show({ color: 'success', message: t('webEmailMarketing.editor.scheduledOk') });
    },
    onError,
  });

  const fromOptions = useMemo(
    () => (overview.data?.fromAddresses || []).map((a) => ({ value: a.id, label: a.displayName ? `${a.displayName} <${a.address}>` : a.address })),
    [overview.data],
  );
  const audienceId = draft?.audienceId ?? null;
  const audienceSpec = useMemo(() => (audienceId ? { audienceId } : null), [audienceId]);

  if (campaign.error) return <Alert color="danger">{(campaign.error as Error).message}</Alert>;
  if (!c || !draft) return <Group justify="center" p="xl"><Loader /></Group>;

  const problems = c.problems || [];
  // Prospecting lists add these to every person (job title, city, company website, the AI research opening line).
  const fields = c.kind === 'cold' ? [...mergeFields, 'title', 'city', 'website', 'opener'] : mergeFields;
  const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '');

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start">
        <Stack gap={2}>
          <Anchor size="sm" onClick={() => router.push('/dashboard/email-marketing')}>
            <Group gap={4}><IconArrowLeft size={14} />{t('webEmailMarketing.title')}</Group>
          </Anchor>
          <Group gap="xs">
            <Title order={3}>{draft.name}</Title>
            <Badge color={STATUS_COLOR[c.status] || 'neutral'}>{campaignStatusLabel(t, c.status)}</Badge>
            {c.kind === 'cold' && <Badge variant="light" color="info">{t('webColdEmail.badge')}</Badge>}
          </Group>
          {c.status === 'scheduled' && c.scheduledAt && <Text size="sm" c="dimmed">{t('webEmailMarketing.campaigns.scheduledFor', { when: fmt(c.scheduledAt) })}</Text>}
          {c.lastTestAt && <Text size="xs" c="dimmed">{t('webEmailMarketing.editor.lastTest', { when: fmt(c.lastTestAt) })}</Text>}
        </Stack>
        <Group gap="xs">
          {(c.stats?.sent ?? 0) > 0 && (
            <Button variant="light" leftSection={<IconChartBar size={16} />} onClick={() => router.push(`/dashboard/email-marketing/campaigns/${id}/report`)}>{t('webEmailMarketing.campaigns.report')}</Button>
          )}
          {editable && (
            <Button variant="default" leftSection={<IconDeviceFloppy size={16} />} disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>{t('app.save')}</Button>
          )}
          {editable && (
            <Button variant="light" leftSection={<IconTestPipe size={16} />} onClick={() => setTestOpen(true)}>{t('webEmailMarketing.editor.sendTest')}</Button>
          )}
          {canSend && c.status === 'draft' && (
            <Button variant="light" leftSection={<IconCalendar size={16} />} onClick={() => setScheduleOpen(true)}>{t('webEmailMarketing.editor.schedule')}</Button>
          )}
          {canSend && c.status === 'scheduled' && (
            <Button variant="light" loading={action.isPending} onClick={() => action.mutate({ action: 'unschedule' })}>{t('webEmailMarketing.editor.unschedule')}</Button>
          )}
          {canSend && ['draft', 'scheduled'].includes(c.status) && (
            <Button leftSection={<IconSend size={16} />} disabled={problems.length > 0} onClick={() => setSendOpen(true)}>{t('webEmailMarketing.editor.sendNow')}</Button>
          )}
          {canSend && c.status === 'sending' && (
            <Button color="caution" variant="light" loading={action.isPending} onClick={() => action.mutate({ action: 'pause' })}>{t('webEmailMarketing.action.pause')}</Button>
          )}
          {canSend && c.status === 'paused' && (
            <Button loading={action.isPending} onClick={() => action.mutate({ action: 'resume' })}>{t('webEmailMarketing.action.resume')}</Button>
          )}
          {canSend && ['scheduled', 'sending', 'paused'].includes(c.status) && (
            <Button color="danger" variant="subtle" onClick={() => void askConfirm(t('webEmailMarketing.action.cancelConfirm'), { danger: true }).then((ok) => ok && action.mutate({ action: 'cancel' }))}>{t('webEmailMarketing.action.cancelCampaign')}</Button>
          )}
        </Group>
      </Group>

      {!canSend && <Alert color="info">{t('webEmailMarketing.editor.agentNote')}</Alert>}
      {editable && problems.length > 0 && (
        <Alert color="warning" title={t('webEmailMarketing.editor.notReady')}>
          <Stack gap={2}>{problems.map((p) => <Text key={p} size="sm">• {problemLabel(t, p)}</Text>)}</Stack>
        </Alert>
      )}
      {c.lastError && <Alert color="danger">{translateServerText(c.lastError)}</Alert>}
      {c.kind === 'cold' && (
        <Alert color="info" title={t('webColdEmail.rules.title')}>
          <Text size="sm">{t('webColdEmail.rules.body')}</Text>
        </Alert>
      )}

      <Grid gap="md">
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Stack gap="md">
            <Card withBorder radius="md" padding="md">
              <Stack gap="sm">
                <TextInput label={t('webEmailMarketing.newCampaign.name')} value={draft.name} readOnly={!editable} onChange={(e) => patch({ name: e.currentTarget.value })} />
                <Group align="flex-end" wrap="nowrap">
                  <Select
                    style={{ flex: 1 }}
                    label={t('webEmailMarketing.editor.audience')}
                    data={(audiences.data || []).map((a) => ({ value: a.id, label: a.name }))}
                    value={draft.audienceId}
                    disabled={!editable}
                    onChange={(v) => patch({ audienceId: v })}
                    placeholder={t('webEmailMarketing.editor.pickAudience')}
                    nothingFoundMessage={t('webEmailMarketing.audience.emptyTitle')}
                  />
                  {canSend && editable && <Button variant="subtle" onClick={() => setAudienceOpen(true)}>{t('webEmailMarketing.audience.new')}</Button>}
                </Group>
                <AudienceCountCard spec={audienceSpec} />
                <Group grow>
                  <Select label={t('webEmailMarketing.editor.from')} data={fromOptions} value={draft.fromAddressId} disabled={!editable} onChange={(v) => patch({ fromAddressId: v })} placeholder={fromOptions.length ? undefined : t('webEmailMarketing.setup.noSender')} />
                  <TextInput label={t('webEmailMarketing.editor.fromName')} value={draft.fromName} readOnly={!editable} onChange={(e) => patch({ fromName: e.currentTarget.value })} />
                </Group>
                <TextInput label={t('webEmailMarketing.editor.replyTo')} placeholder={t('webEmailMarketing.editor.replyToPlaceholder')} value={draft.replyTo} readOnly={!editable} onChange={(e) => patch({ replyTo: e.currentTarget.value })} />
              </Stack>
            </Card>
            <Card withBorder radius="md" padding="md">
              <Stack gap="sm">
                <Group justify="space-between">
                  <Text fw={600}>{t('webEmailMarketing.editor.content')}</Text>
                  <AiWriteButton disabled={!editable} initialGoal={c.goal} onWritten={(w) => patch({ subject: w.subject, preheader: w.preheader, blocks: w.blocks })} />
                </Group>
                <TextInput label={t('webEmailMarketing.editor.subject')} value={draft.subject} readOnly={!editable} onChange={(e) => patch({ subject: e.currentTarget.value })} />
                <TextInput label={t('webEmailMarketing.editor.preheader')} description={t('webEmailMarketing.editor.preheaderHelp')} value={draft.preheader} readOnly={!editable} onChange={(e) => patch({ preheader: e.currentTarget.value })} />
                <BlockEditor blocks={draft.blocks} onChange={(blocks) => patch({ blocks })} mergeFields={fields} products={productOptions} readOnly={!editable} />
              </Stack>
            </Card>
            {c.kind === 'cold' && (
              <FollowupsCard
                steps={draft.steps}
                subject={draft.subject}
                editable={editable}
                mergeFields={fields}
                onChange={(steps) => patch({ steps })}
              />
            )}
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <div style={{ position: 'sticky', top: 16 }}>
            <EmailPreview subject={draft.subject} preheader={draft.preheader} blocks={draft.blocks} />
          </div>
        </Grid.Col>
      </Grid>

      <Modal opened={testOpen} onClose={() => setTestOpen(false)} title={t('webEmailMarketing.editor.sendTest')}>
        <Stack gap="sm">
          <TextInput label={t('webEmailMarketing.editor.testTo')} description={t('webEmailMarketing.editor.testToHelp')} placeholder="you@example.com" value={testTo} onChange={(e) => setTestTo(e.currentTarget.value)} />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setTestOpen(false)}>{t('app.cancel')}</Button>
            <Button loading={test.isPending} disabled={!testTo.includes('@')} onClick={() => test.mutate()}>{t('app.send')}</Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={scheduleOpen} onClose={() => setScheduleOpen(false)} title={t('webEmailMarketing.editor.schedule')}>
        <Stack gap="sm">
          <DateTimePicker label={t('webEmailMarketing.editor.when')} minDate={new Date()} value={when} onChange={(v) => setWhen(v ? new Date(v) : null)} />
          <AudienceCountCard spec={audienceSpec} />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setScheduleOpen(false)}>{t('app.cancel')}</Button>
            <Button loading={action.isPending} disabled={!when || problems.length > 0} onClick={() => when && action.mutate({ action: 'schedule', body: { scheduledAt: when.toISOString() } })}>{t('webEmailMarketing.editor.schedule')}</Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={sendOpen} onClose={() => setSendOpen(false)} title={t('webEmailMarketing.editor.sendNow')}>
        <Stack gap="sm">
          <Text size="sm">{t('webEmailMarketing.editor.sendConfirm')}</Text>
          <AudienceCountCard spec={audienceSpec} />
          {!c.lastTestAt && <Alert color="warning">{t('webEmailMarketing.editor.noTestYet')}</Alert>}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setSendOpen(false)}>{t('app.cancel')}</Button>
            <Button loading={action.isPending} leftSection={<IconSend size={16} />} onClick={() => action.mutate({ action: 'send' })}>{t('webEmailMarketing.editor.sendNow')}</Button>
          </Group>
        </Stack>
      </Modal>

      <AudienceBuilder opened={audienceOpen} onClose={() => setAudienceOpen(false)} onSaved={(a) => a?.id && patch({ audienceId: a.id })} />
    </Stack>
  );
}

/** Cold campaigns: up to 2 follow-ups, each sent some days after the previous mail to people who did not reply. */
function FollowupsCard({
  steps,
  subject,
  editable,
  mergeFields,
  onChange,
}: {
  steps: FollowupStep[];
  subject: string;
  editable: boolean;
  mergeFields: string[];
  onChange: (steps: FollowupStep[]) => void;
}) {
  const { t } = useT();
  const set = (i: number, p: Partial<FollowupStep>) => onChange(steps.map((s, j) => (j === i ? { ...s, ...p } : s)));
  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="sm">
        <Group justify="space-between">
          <Text fw={600}>{t('webColdEmail.followups.title')}</Text>
          {editable && steps.length < MAX_STEPS && (
            <Button
              size="xs"
              variant="light"
              leftSection={<IconPlus size={14} />}
              onClick={() => onChange([...steps, { afterDays: STEP_DAYS[steps.length] ?? 4, subject: '', blocks: [] }])}
            >
              {t('webColdEmail.followups.add')}
            </Button>
          )}
        </Group>
        <Text size="sm" c="dimmed">{t('webColdEmail.followups.help')}</Text>
        {steps.map((s, i) => (
          <Card key={i} withBorder radius="md" padding="sm">
            <Stack gap="sm">
              <Group justify="space-between" align="flex-end">
                <Text fw={600} size="sm">{t('webColdEmail.followups.step', { n: i + 1 })}</Text>
                {editable && (
                  <Button size="xs" variant="subtle" color="danger" leftSection={<IconTrash size={14} />} onClick={() => onChange(steps.filter((_, j) => j !== i))}>
                    {t('app.delete')}
                  </Button>
                )}
              </Group>
              <Group grow align="flex-start">
                <NumberInput
                  label={t('webColdEmail.followups.afterDays')}
                  min={2}
                  max={14}
                  value={s.afterDays}
                  readOnly={!editable}
                  onChange={(v) => set(i, { afterDays: Math.min(14, Math.max(2, Number(v) || 3)) })}
                />
                <TextInput
                  label={t('webColdEmail.followups.subject')}
                  // The server sends exactly this subject ("Re: " is part of the mail, not screen text).
                  placeholder={subject ? `Re: ${subject}` : undefined}
                  description={t('webColdEmail.followups.subjectHelp')}
                  value={s.subject}
                  readOnly={!editable}
                  onChange={(e) => set(i, { subject: e.currentTarget.value })}
                />
              </Group>
              <BlockEditor blocks={s.blocks} onChange={(blocks) => set(i, { blocks })} mergeFields={mergeFields} products={[]} readOnly={!editable} />
            </Stack>
          </Card>
        ))}
      </Stack>
    </Card>
  );
}
