'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  Collapse,
  Group,
  Loader,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconEyeOff, IconRefresh, IconSettings, IconSparkles, IconTrash } from '@tabler/icons-react';
import dayjs from 'dayjs';
import {
  CommentCaptureSettings,
  SocialComment,
  SocialCommentFacts,
  SocialService,
} from '@/services/social.service';
import { ChannelIcon } from './SocialPostComposer';
import { useT, type AppT } from '@/i18n/app';

export const COMMENTS_KEY = ['social-comments'];

type StatusFilter = 'new' | 'handled' | 'ignored' | 'all';

const inr = (n: number) => n.toLocaleString('en-IN');

function factChips(facts: SocialCommentFacts, t: AppT): string[] {
  const chips: string[] = [];
  if (facts.areaSqft) chips.push(t('webMore.social.cmSqft', { n: inr(facts.areaSqft) }));
  if (facts.budgetInr) chips.push(t('webMore.social.cmBudget', { n: inr(facts.budgetInr) }));
  if (facts.phone) chips.push(facts.phone);
  if (facts.email) chips.push(facts.email);
  return chips;
}

function CaptureSettings({ settings }: { settings: CommentCaptureSettings }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  const { data: numbers } = useQuery({
    queryKey: ['social-comment-handoff-numbers'],
    queryFn: () => SocialService.comments.handoffNumbers(),
  });
  const { data: handoffTemplate } = useQuery({
    queryKey: ['social-comment-handoff-template', settings.whatsappHandoff.templateId],
    queryFn: () => SocialService.comments.handoffTemplate(),
    enabled: Boolean(settings.whatsappHandoff.templateId),
  });

  const save = useMutation({
    mutationFn: () => SocialService.comments.saveSettings(draft),
    onSuccess: (saved) => {
      queryClient.setQueryData(['social-comment-settings'], saved);
      notifications.show({ color: 'green', message: t('webMore.social.cmSaved') });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Switch
          checked={draft.createLeads}
          onChange={(e) => setDraft({ ...draft, createLeads: e.currentTarget.checked })}
          label={t('webMore.social.cmCreateLeads')}
        />
        {draft.createLeads && (
          <SegmentedControl
            size="xs"
            value={draft.mode}
            onChange={(v) => setDraft({ ...draft, mode: v as 'intent' | 'all' })}
            data={[
              { value: 'intent', label: t('webMore.social.cmModeIntent') },
              { value: 'all', label: t('webMore.social.cmModeAll') },
            ]}
          />
        )}
        <Switch
          checked={draft.autoReply.enabled}
          onChange={(e) => setDraft({ ...draft, autoReply: { ...draft.autoReply, enabled: e.currentTarget.checked } })}
          label={t('webMore.social.cmAutoReply')}
        />
        <Collapse expanded={draft.autoReply.enabled}>
          <Stack gap="xs">
            <SegmentedControl
              size="xs"
              value={draft.autoReply.mode}
              onChange={(v) => setDraft({ ...draft, autoReply: { ...draft.autoReply, mode: v as 'ai' | 'template' } })}
              data={[
                { value: 'ai', label: t('webMore.social.cmReplyModeAi') },
                { value: 'template', label: t('webMore.social.cmReplyModeTemplate') },
              ]}
            />
            <Text size="xs" c="dimmed">
              {draft.autoReply.mode !== 'ai'
                ? t('webMore.social.cmAutoReplyHelp')
                : draft.createLeads && draft.mode === 'all'
                  ? t('webMore.social.cmAiHelpAll')
                  : t('webMore.social.cmAiHelp')}
            </Text>
          </Stack>
        </Collapse>
        <Collapse expanded={draft.autoReply.enabled && draft.autoReply.mode === 'template'}>
          <Stack gap="xs">
            <Textarea
              label={t('webMore.social.cmPublicReply')}
              description={t('webMore.social.cmNameHint', { name: '{name}' })}
              autosize
              minRows={2}
              maxLength={1000}
              value={draft.autoReply.publicText}
              onChange={(e) => setDraft({ ...draft, autoReply: { ...draft.autoReply, publicText: e.currentTarget.value } })}
            />
            <Textarea
              label={t('webMore.social.cmPrivateReply')}
              autosize
              minRows={2}
              maxLength={1000}
              value={draft.autoReply.privateText}
              onChange={(e) => setDraft({ ...draft, autoReply: { ...draft.autoReply, privateText: e.currentTarget.value } })}
            />
          </Stack>
        </Collapse>
        <Switch
          checked={draft.whatsappHandoff.enabled}
          onChange={(e) =>
            setDraft({ ...draft, whatsappHandoff: { ...draft.whatsappHandoff, enabled: e.currentTarget.checked } })
          }
          label={t('webMore.social.cmHandoff')}
          description={t('webMore.social.cmHandoffHelp')}
        />
        <Collapse expanded={draft.whatsappHandoff.enabled}>
          <Select
            label={t('webMore.social.cmHandoffNumber')}
            description={t('webMore.social.cmHandoffNumberHelp')}
            data={(numbers ?? []).map((n) => ({
              value: n.id,
              label: [
                n.name || n.phoneNumber || n.id,
                n.phoneNumber && n.name ? `(${n.phoneNumber})` : '',
                n.provider === 'doubletick' || n.provider === 'meta_cloud' ? `· ${t('webMore.social.cmOfficialTemplate')}` : '',
                n.status !== 'CONNECTED' ? `· ${t('webMore.social.cmNotConnected')}` : '',
                n.aiMode !== 'active' ? `· ${t('webMore.social.cmAiOff')}` : '',
              ]
                .filter(Boolean)
                .join(' '),
            }))}
            value={draft.whatsappHandoff.instanceId}
            onChange={(v) => setDraft({ ...draft, whatsappHandoff: { ...draft.whatsappHandoff, instanceId: v } })}
            searchable
          />
          {handoffTemplate && settings.whatsappHandoff.instanceId === draft.whatsappHandoff.instanceId && (
            <Text size="xs" mt={6} c={handoffTemplate.status === 'APPROVED' ? 'green' : handoffTemplate.status === 'REJECTED' ? 'red' : 'dimmed'}>
              {handoffTemplate.status === 'APPROVED'
                ? t('webMore.social.cmTemplateApproved', { name: handoffTemplate.name })
                : handoffTemplate.status === 'REJECTED'
                  ? t('webMore.social.cmTemplateRejected', { name: handoffTemplate.name, reason: handoffTemplate.rejectedReason || '-' })
                  : t('webMore.social.cmTemplatePending', { name: handoffTemplate.name })}
            </Text>
          )}
        </Collapse>
        <Group justify="flex-end">
          <Button size="xs" loading={save.isPending} onClick={() => save.mutate()}>
            {t('app.save')}
          </Button>
        </Group>
        <BackfillRow />
      </Stack>
    </Card>
  );
}

function BackfillRow() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [days, setDays] = useState<number>(7);
  const { data: last } = useQuery({
    queryKey: ['social-comment-backfill'],
    queryFn: () => SocialService.comments.lastBackfill(),
  });
  const run = useMutation({
    mutationFn: () => SocialService.comments.backfill(days),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webMore.social.cmBackfillQueued') });
      setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ['social-comment-backfill'] });
        queryClient.invalidateQueries({ queryKey: COMMENTS_KEY });
      }, 60_000);
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  return (
    <Stack gap={4}>
      <Group align="flex-end" gap="xs">
        <NumberInput
          size="xs"
          w={90}
          min={1}
          max={30}
          value={days}
          onChange={(v) => setDays(Math.min(30, Math.max(1, Number(v) || 7)))}
        />
        <Button size="xs" variant="light" loading={run.isPending} onClick={() => run.mutate()}>
          {t('webMore.social.cmBackfill')}
        </Button>
      </Group>
      <Text size="xs" c="dimmed">
        {t('webMore.social.cmBackfillHelp', { days })}
      </Text>
      {last && (
        <Text size="xs" c="dimmed">
          {t('webMore.social.cmBackfillLast', {
            when: dayjs(last.at).format('D MMM, h:mm A'),
            found: last.found,
            added: last.added,
          })}
        </Text>
      )}
      {last && last.errors.length > 0 && (
        <Text size="xs" c="red">
          {t('webMore.social.cmBackfillErrors', { errors: last.errors.slice(0, 3).join(' · ') })}
        </Text>
      )}
    </Stack>
  );
}

function CommentCard({ c, canEdit }: { c: SocialComment; canEdit: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [replying, setReplying] = useState(false);
  const [publicText, setPublicText] = useState('');
  const [privateText, setPrivateText] = useState('');
  const [sendPrivate, setSendPrivate] = useState(false);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: COMMENTS_KEY });
    queryClient.invalidateQueries({ queryKey: ['leads'] });
  };

  const reply = useMutation({
    mutationFn: () =>
      SocialService.comments.reply(c.id, {
        publicText: publicText.trim() || undefined,
        privateText: sendPrivate ? privateText.trim() || undefined : undefined,
      }),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webMore.social.cmReplySent') });
      setReplying(false);
      setPublicText('');
      setPrivateText('');
      setSendPrivate(false);
      refresh();
    },
    onError: (err: Error) => {
      notifications.show({ color: 'red', message: err.message });
      refresh();
    },
  });
  const setStatus = useMutation({
    mutationFn: (status: 'new' | 'handled' | 'ignored') => SocialService.comments.setStatus(c.id, status),
    onSuccess: refresh,
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const makeLead = useMutation({
    mutationFn: () => SocialService.comments.createLead(c.id),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webMore.social.cmLeadCreated') });
      refresh();
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const draft = useMutation({
    mutationFn: () => SocialService.comments.draft(c.id),
    onSuccess: (res) => {
      if (!res.draft) {
        notifications.show({ color: 'blue', message: res.reason || t('webSocialSuite.comments.noDraft') });
        return;
      }
      setPublicText(res.draft.publicText);
      if (res.draft.privateText && c.canPrivateReply) {
        setPrivateText(res.draft.privateText);
        setSendPrivate(true);
      }
      setReplying(true);
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const hide = useMutation({
    mutationFn: (hidden: boolean) => SocialService.comments.hide(c.id, hidden),
    onSuccess: (res) => {
      notifications.show({
        color: 'green',
        message: res.hidden ? t('webSocialSuite.comments.hiddenDone') : t('webSocialSuite.comments.shownDone'),
      });
      refresh();
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const remove = useMutation({
    mutationFn: () => SocialService.comments.remove(c.id),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSocialSuite.comments.deletedDone') });
      refresh();
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const confirmDelete = async () => {
    if (await askConfirm(`${t('webSocialSuite.comments.deleteTitle')}\n\n${t('webSocialSuite.comments.deleteText')}`, { danger: true })) {
      remove.mutate();
    }
  };

  const who = c.authorName || (c.authorUsername ? `@${c.authorUsername}` : t('webMore.social.cmSomeone'));
  const chips = factChips(c.facts, t);
  const canSend = (publicText.trim() || (sendPrivate && privateText.trim())) && !reply.isPending;

  return (
    <Card withBorder radius="md" p="sm">
      <Stack gap={6}>
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          <Group gap="xs" wrap="wrap">
            <ChannelIcon channel={c.channel} size={16} />
            <Text size="sm" fw={600}>
              {who}
            </Text>
            <Text size="xs" c="dimmed">
              {dayjs(c.commentedAt).format('D MMM, h:mm A')}
            </Text>
            {c.intent === 'lead' && (
              <Badge size="xs" color="green" variant="light">
                {t('webMore.social.cmEnquiry')}
              </Badge>
            )}
            {c.intent === 'question' && (
              <Badge size="xs" color="blue" variant="light">
                {t('webMore.social.cmQuestion')}
              </Badge>
            )}
            {c.isReply && (
              <Badge size="xs" color="gray" variant="light">
                {t('webMore.social.cmIsReply')}
              </Badge>
            )}
            {c.kind !== 'comment' && (
              <Badge size="xs" color="grape" variant="light">
                {c.kind === 'tag' ? t('webSocialSuite.comments.tagged') : t('webSocialSuite.comments.mention')}
              </Badge>
            )}
            {c.hidden && (
              <Badge size="xs" color="orange" variant="light" leftSection={<IconEyeOff size={10} />}>
                {t('webSocialSuite.comments.hidden')}
              </Badge>
            )}
          </Group>
          {c.status === 'handled' && (
            <Badge size="xs" color="teal" variant="light">
              {t('webMore.social.cmHandled')}
            </Badge>
          )}
        </Group>

        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
          {c.text}
        </Text>

        {c.permalink && (
          <Anchor href={c.permalink} target="_blank" rel="noreferrer" size="xs">
            {t('webSocialSuite.comments.openPost')}
          </Anchor>
        )}

        {chips.length > 0 && (
          <Group gap={6}>
            {chips.map((chip) => (
              <Badge key={chip} size="sm" variant="outline" color="gray">
                {chip}
              </Badge>
            ))}
          </Group>
        )}

        {c.leadId && (
          <Text size="xs">
            {t('webMore.social.cmLeadLinked')}{' '}
            <Anchor component={Link} href={`/dashboard/leads/${c.leadId}`} size="xs">
              {c.leadName || t('webMore.social.cmOpenLead')}
            </Anchor>
          </Text>
        )}
        {c.publicReplyText && (
          <Text size="xs" c="dimmed">
            {t('webMore.social.cmYouReplied')}: {c.publicReplyText}
          </Text>
        )}
        {c.privateReplyText && (
          <Text size="xs" c="dimmed">
            {t('webMore.social.cmYouMessaged')}: {c.privateReplyText}
          </Text>
        )}
        {c.lastError && (
          <Text size="xs" c="red">
            {c.lastError}
          </Text>
        )}

        {canEdit && (
          <Group gap="xs">
            <Button size="compact-xs" variant="light" onClick={() => setReplying((v) => !v)}>
              {t('webMore.social.cmReply')}
            </Button>
            <Button
              size="compact-xs"
              variant="light"
              color="grape"
              leftSection={<IconSparkles size={12} />}
              loading={draft.isPending}
              onClick={() => draft.mutate()}
            >
              {t('webSocialSuite.comments.aiDraft')}
            </Button>
            {!c.leadId && (
              <Button size="compact-xs" variant="subtle" loading={makeLead.isPending} onClick={() => makeLead.mutate()}>
                {t('webMore.social.cmMakeLead')}
              </Button>
            )}
            {c.status === 'ignored' ? (
              <Button size="compact-xs" variant="subtle" onClick={() => setStatus.mutate('new')}>
                {t('webMore.social.cmRestore')}
              </Button>
            ) : (
              <>
                {c.status === 'new' && (
                  <Button size="compact-xs" variant="subtle" onClick={() => setStatus.mutate('handled')}>
                    {t('webMore.social.cmMarkDone')}
                  </Button>
                )}
                <Button size="compact-xs" variant="subtle" color="gray" onClick={() => setStatus.mutate('ignored')}>
                  {t('webMore.social.cmIgnore')}
                </Button>
              </>
            )}
            {c.canModerate && (
              <>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="orange"
                  leftSection={<IconEyeOff size={12} />}
                  loading={hide.isPending}
                  onClick={() => hide.mutate(!c.hidden)}
                >
                  {c.hidden ? t('webSocialSuite.comments.unhide') : t('webSocialSuite.comments.hide')}
                </Button>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  leftSection={<IconTrash size={12} />}
                  loading={remove.isPending}
                  onClick={confirmDelete}
                >
                  {t('webSocialSuite.comments.delete')}
                </Button>
              </>
            )}
          </Group>
        )}

        <Collapse expanded={replying}>
          <Stack gap="xs" mt={4}>
            <Textarea
              label={t('webMore.social.cmPublicReply')}
              autosize
              minRows={2}
              maxLength={1000}
              value={publicText}
              onChange={(e) => setPublicText(e.currentTarget.value)}
            />
            {c.canPrivateReply ? (
              <>
                <Checkbox
                  checked={sendPrivate}
                  onChange={(e) => setSendPrivate(e.currentTarget.checked)}
                  label={t('webMore.social.cmAlsoPrivate')}
                />
                <Collapse expanded={sendPrivate}>
                  <Textarea
                    label={t('webMore.social.cmPrivateReply')}
                    description={t('webMore.social.cmPrivateHelp')}
                    autosize
                    minRows={2}
                    maxLength={1000}
                    value={privateText}
                    onChange={(e) => setPrivateText(e.currentTarget.value)}
                  />
                </Collapse>
              </>
            ) : (
              <Text size="xs" c="dimmed">
                {c.kind === 'comment' ? t('webMore.social.cmNoPrivate') : t('webSocialSuite.comments.mentionReplyOnly')}
              </Text>
            )}
            <Group justify="flex-end">
              <Button size="xs" disabled={!canSend} loading={reply.isPending} onClick={() => reply.mutate()}>
                {t('webMore.social.cmSend')}
              </Button>
            </Group>
          </Stack>
        </Collapse>
      </Stack>
    </Card>
  );
}

/** Comments tab: comments from Facebook and Instagram posts, enquiries already turned into leads, replies. */
export function SocialComments({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const [status, setStatus] = useState<StatusFilter>('new');
  const [showSettings, setShowSettings] = useState(false);
  const [channel, setChannel] = useState<'all' | 'facebook' | 'instagram'>('all');
  const [kind, setKind] = useState<'all' | 'comment' | 'mention'>('all');
  const queryClient = useQueryClient();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [...COMMENTS_KEY, status, channel, kind],
    queryFn: () =>
      SocialService.comments.list({
        status,
        limit: 100,
        ...(channel !== 'all' ? { channel } : {}),
        ...(kind !== 'all' ? { kind } : {}),
      }),
    refetchInterval: 60_000,
  });
  const syncMentions = useMutation({
    mutationFn: () => SocialService.comments.syncMentions(),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: COMMENTS_KEY });
      notifications.show({
        color: res.errors.length ? 'orange' : 'green',
        message: res.errors.length
          ? res.errors.slice(0, 2).join(' · ')
          : t('webSocialSuite.comments.mentionsSynced', { n: res.added }),
      });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const { data: settings } = useQuery({
    queryKey: ['social-comment-settings'],
    queryFn: () => SocialService.comments.settings(),
    enabled: canEdit,
  });

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <SegmentedControl
          size="xs"
          value={status}
          onChange={(v) => setStatus(v as StatusFilter)}
          data={[
            { value: 'new', label: `${t('webMore.social.cmNew')}${data?.counts.new ? ` (${data.counts.new})` : ''}` },
            { value: 'handled', label: t('webMore.social.cmHandled') },
            { value: 'ignored', label: t('webMore.social.cmIgnored') },
            { value: 'all', label: t('webMore.social.cmAll') },
          ]}
        />
        {canEdit && (
          <Button
            size="xs"
            variant="subtle"
            leftSection={<IconSettings size={14} />}
            onClick={() => setShowSettings((v) => !v)}
          >
            {t('webMore.social.cmSettings')}
          </Button>
        )}
      </Group>

      <Group gap="xs">
        <SegmentedControl
          size="xs"
          value={channel}
          onChange={(v) => setChannel(v as typeof channel)}
          data={[
            { value: 'all', label: t('webSocialSuite.comments.allNetworks') },
            { value: 'facebook', label: 'Facebook' },
            { value: 'instagram', label: 'Instagram' },
          ]}
        />
        <SegmentedControl
          size="xs"
          value={kind}
          onChange={(v) => setKind(v as typeof kind)}
          data={[
            { value: 'all', label: t('webSocialSuite.comments.everything') },
            { value: 'comment', label: t('webSocialSuite.comments.onMyPosts') },
            {
              value: 'mention',
              label: `${t('webSocialSuite.comments.mentions')}${data?.counts.newMentions ? ` (${data.counts.newMentions})` : ''}`,
            },
          ]}
        />
        {canEdit && (
          <Button
            size="xs"
            variant="subtle"
            leftSection={<IconRefresh size={14} />}
            loading={syncMentions.isPending}
            onClick={() => syncMentions.mutate()}
          >
            {t('webSocialSuite.comments.syncMentions')}
          </Button>
        )}
      </Group>

      {canEdit && settings && (
        <Collapse expanded={showSettings}>
          <CaptureSettings settings={settings} />
        </Collapse>
      )}

      {isLoading ? (
        <Group justify="center" py="xl">
          <Loader size="sm" />
        </Group>
      ) : error ? (
        <Alert color="red" title={t('webSocialSuite.comments.loadFailed')}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{(error as Error).message}</Text>
            <Button size="xs" variant="light" onClick={() => refetch()}>
              {t('webSocialSuite.tryAgain')}
            </Button>
          </Stack>
        </Alert>
      ) : !data?.comments.length ? (
        <Alert variant="light" color="gray">
          {kind === 'mention' ? t('webSocialSuite.comments.mentionsEmpty') : t('webMore.social.cmEmpty')}
        </Alert>
      ) : (
        data.comments.map((c) => <CommentCard key={c.id} c={c} canEdit={canEdit} />)
      )}
    </Stack>
  );
}
