'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  TagsInput,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconExternalLink, IconInfoCircle, IconPlus, IconSearch } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT, type AppKey } from '@/i18n/app';
import {
  CommentAssistService,
  type CommentAssistSettings,
  type CommentTarget,
  type CommentTargetStatus,
} from '@/services/comment-assist.service';

const KEY = ['social-comment-assist'];

/**
 * Comment queue: other people's public posts to comment on (Instagram hashtags, competitors' posts,
 * posts added from the extension). The AI drafts each comment; a person posts it with the
 * platform's own Post button through the Leadhood Capture extension. Leadhood never posts it.
 */
export function SocialCommentQueue({ approver }: { approver: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<CommentTargetStatus | 'all'>('new');
  const [link, setLink] = useState('');
  const refresh = () => void queryClient.invalidateQueries({ queryKey: KEY });
  const onError = (err: Error) => notifications.show({ color: 'danger', message: err.message });

  const { data: overview } = useQuery({ queryKey: [...KEY, 'overview'], queryFn: CommentAssistService.overview });
  const { data: list, isLoading } = useQuery({
    queryKey: [...KEY, 'list', status],
    queryFn: () => CommentAssistService.list(status === 'all' ? null : status, 100),
  });

  const add = useMutation({
    mutationFn: () => CommentAssistService.add(link.trim()),
    onSuccess: (r) => {
      setLink('');
      notifications.show({
        color: r.added ? 'success' : 'neutral',
        message: r.added ? t('webCommentQueue.added') : r.alreadyCommented ? t('webCommentQueue.alreadyCommented') : t('webCommentQueue.alreadyQueued'),
      });
      refresh();
    },
    onError,
  });
  const skip = useMutation({ mutationFn: (id: string) => CommentAssistService.skip(id), onSuccess: refresh, onError });
  const discover = useMutation({
    mutationFn: CommentAssistService.discover,
    onSuccess: (r) => {
      notifications.show({ color: 'neutral', message: t('webCommentQueue.foundN', { n: r.added }) });
      refresh();
    },
    onError,
  });

  const queue = overview?.queue;
  const postedToday = (overview?.today ?? []).reduce((s, p) => s + p.posted, 0);
  const items = list?.items ?? [];

  return (
    <Stack gap="md">
      <div style={{ maxWidth: 760 }}>
        <Text fw={600}>{t('webCommentQueue.title')}</Text>
        <Text size="sm" c="dimmed">
          {t('webCommentQueue.subtitle')}
        </Text>
      </div>

      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
        <Stat label={t('webCommentQueue.waiting')} value={queue?.new ?? 0} />
        <Stat label={t('webCommentQueue.postedToday')} value={postedToday} />
        <Stat label={t('webCommentQueue.postedWeek')} value={overview?.postedThisWeek ?? 0} />
        <Stat label={t('webCommentQueue.perPerson')} value={overview?.settings.dailyLimit ?? 25} />
      </SimpleGrid>

      <Card withBorder radius="md" p="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Stack gap={4} style={{ maxWidth: 640 }}>
            <Text fw={600} size="sm">
              {t('webCommentQueue.howTitle')}
            </Text>
            <Text size="sm">{t('webCommentQueue.how1')}</Text>
            <Text size="sm">{t('webCommentQueue.how2')}</Text>
            <Text size="sm">{t('webCommentQueue.how3')}</Text>
            <Text size="xs" c="dimmed">
              {t('webCommentQueue.safety')}
            </Text>
          </Stack>
          <Button component="a" href="/downloads/ventaiq-capture.zip" download variant="light" leftSection={<IconDownload size={16} />}>
            {t('webCommentQueue.download')}
          </Button>
        </Group>
        {(overview?.today?.length ?? 0) > 0 && (
          <Text size="sm" mt="sm">
            {t('webCommentQueue.todayBy')}{' '}
            {overview!.today.map((p) => `${p.name} ${p.posted}`).join(' · ')}
          </Text>
        )}
      </Card>

      <Group align="flex-end" gap="sm" wrap="wrap">
        <TextInput
          style={{ flex: 1, minWidth: 260 }}
          label={t('webCommentQueue.addLabel')}
          placeholder="https://www.instagram.com/p/…"
          value={link}
          onChange={(e) => setLink(e.currentTarget.value)}
        />
        <Button leftSection={<IconPlus size={16} />} disabled={!link.trim()} loading={add.isPending} onClick={() => add.mutate()}>
          {t('webCommentQueue.add')}
        </Button>
      </Group>

      {overview?.lastRun && (
        <Text size="xs" c="dimmed">
          {t('webCommentQueue.lastRun', { when: dayjs(overview.lastRun.at).format('D MMM, h:mm a'), n: overview.lastRun.added })}
        </Text>
      )}
      {(overview?.lastRun?.errors ?? []).map((e) => (
        <Alert key={e} color="warning" icon={<IconInfoCircle size={16} />}>
          {e}
        </Alert>
      ))}

      {approver && overview && <SettingsCard settings={overview.settings} onSaved={refresh} onSearch={() => discover.mutate()} searching={discover.isPending} />}

      <SegmentedControl
        value={status}
        onChange={(v) => setStatus(v as CommentTargetStatus | 'all')}
        data={[
          { value: 'new', label: t('webCommentQueue.status_new') },
          { value: 'claimed', label: t('webCommentQueue.status_claimed') },
          { value: 'posted', label: t('webCommentQueue.status_posted') },
          { value: 'skipped', label: t('webCommentQueue.status_skipped') },
          { value: 'all', label: t('webCommentQueue.all') },
        ]}
        style={{ alignSelf: 'flex-start' }}
      />

      {!isLoading && items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webCommentQueue.empty')}
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={720}>
          <Table verticalSpacing="sm" striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webCommentQueue.post')}</Table.Th>
                <Table.Th>{t('webCommentQueue.from')}</Table.Th>
                <Table.Th>{t('webCommentQueue.comment')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((it) => (
                <Row key={it.id} it={it} onSkip={() => skip.mutate(it.id)} skipping={skip.isPending && skip.variables === it.id} />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <Card withBorder radius="md" p="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} size="lg">
        {value}
      </Text>
    </Card>
  );
}

function Row({ it, onSkip, skipping }: { it: CommentTarget; onSkip: () => void; skipping: boolean }) {
  const { t } = useT();
  const from =
    it.source === 'hashtag' ? `#${it.hashtag ?? ''}` : it.source === 'competitor' ? t('webCommentQueue.source_competitor') : t('webCommentQueue.source_manual');
  return (
    <Table.Tr>
      <Table.Td style={{ maxWidth: 320 }}>
        <Anchor href={it.permalink} target="_blank" rel="noopener noreferrer" size="sm">
          <Group gap={4} wrap="nowrap">
            {it.author ? `@${it.author}` : it.platform === 'instagram' ? 'Instagram' : 'Facebook'}
            <IconExternalLink size={14} />
          </Group>
        </Anchor>
        {it.caption && (
          <Text size="xs" c="dimmed" lineClamp={2}>
            {it.caption}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <Badge variant="light" color="neutral">
          {from}
        </Badge>
      </Table.Td>
      <Table.Td style={{ maxWidth: 360 }}>
        {it.status === 'posted' ? (
          <>
            <Text size="sm">{it.finalText}</Text>
            <Text size="xs" c="dimmed">
              {[it.doneByName, it.doneAt ? dayjs(it.doneAt).format('D MMM, h:mm a') : null].filter(Boolean).join(' · ')}
            </Text>
          </>
        ) : it.status === 'skipped' ? (
          <Text size="xs" c="dimmed">
            {t(`webCommentQueue.skip_${it.skipReason ?? 'person'}` as AppKey)}
          </Text>
        ) : it.drafts[0] ? (
          <Text size="sm" c="dimmed" lineClamp={2}>
            {it.drafts[0]}
          </Text>
        ) : (
          <Text size="xs" c="dimmed">
            {t('webCommentQueue.draftLater')}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        {it.status === 'new' && (
          <Button size="xs" variant="subtle" color="neutral" loading={skipping} onClick={onSkip}>
            {t('webCommentQueue.skip')}
          </Button>
        )}
        {it.status === 'claimed' && (
          <Badge variant="light" color="warning">
            {t('webCommentQueue.status_claimed')}
          </Badge>
        )}
      </Table.Td>
    </Table.Tr>
  );
}

function SettingsCard({
  settings,
  onSaved,
  onSearch,
  searching,
}: {
  settings: CommentAssistSettings;
  onSaved: () => void;
  onSearch: () => void;
  searching: boolean;
}) {
  const { t } = useT();
  const [form, setForm] = useState<CommentAssistSettings>(settings);
  useEffect(() => setForm(settings), [settings]);
  const save = useMutation({
    mutationFn: () => CommentAssistService.saveSettings(form),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webCommentQueue.saved') });
      onSaved();
    },
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });
  const changed = JSON.stringify(form) !== JSON.stringify(settings);

  return (
    <Card withBorder radius="md" p="md" maw={720}>
      <Stack gap="sm">
        <Text fw={600} size="sm">
          {t('webCommentQueue.settings')}
        </Text>
        <Switch
          checked={form.enabled}
          onChange={(e) => setForm({ ...form, enabled: e.currentTarget.checked })}
          label={t('webCommentQueue.enabled')}
          description={t('webCommentQueue.enabledHelp')}
        />
        <TagsInput
          label={t('webCommentQueue.hashtags')}
          description={t('webCommentQueue.hashtagsHelp')}
          placeholder="marblefloor"
          maxTags={10}
          value={form.hashtags}
          onChange={(v) => setForm({ ...form, hashtags: v.map((h) => h.replace(/^#+/, '').replace(/\s+/g, '').toLowerCase()).filter(Boolean) })}
        />
        <Switch
          checked={form.includeCompetitors}
          onChange={(e) => setForm({ ...form, includeCompetitors: e.currentTarget.checked })}
          label={t('webCommentQueue.competitors')}
          description={t('webCommentQueue.competitorsHelp')}
        />
        <NumberInput
          label={t('webCommentQueue.dailyLimit')}
          description={t('webCommentQueue.dailyLimitHelp')}
          min={5}
          max={40}
          value={form.dailyLimit}
          onChange={(v) => setForm({ ...form, dailyLimit: Number(v) || 25 })}
          maw={220}
        />
        <Textarea
          label={t('webCommentQueue.guidance')}
          description={t('webCommentQueue.guidanceHelp')}
          autosize
          minRows={2}
          maxLength={600}
          value={form.guidance}
          onChange={(e) => setForm({ ...form, guidance: e.currentTarget.value })}
        />
        <Group gap="sm">
          <Button disabled={!changed} loading={save.isPending} onClick={() => save.mutate()}>
            {t('webCommentQueue.save')}
          </Button>
          <Button variant="light" leftSection={<IconSearch size={16} />} loading={searching} onClick={onSearch}>
            {t('webCommentQueue.searchNow')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
