'use client';

import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Avatar,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAt, IconExternalLink, IconHash, IconHeart, IconMessageCircle, IconSearch, IconSparkles } from '@tabler/icons-react';
import dayjs from 'dayjs';
import {
  HashtagSearchResult,
  PublicAccountResult,
  PublicPost,
  SocialService,
} from '@/services/social.service';
import { useT } from '@/i18n/app';

const count = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat('en-IN').format(n);

type Mode = 'hashtag' | 'account';

function PostCard({
  post,
  author,
  canEdit,
  onDraft,
}: {
  post: PublicPost;
  author?: string;
  canEdit: boolean;
  onDraft: (post: PublicPost) => void;
}) {
  const { t } = useT();
  const queue = useMutation({
    mutationFn: () =>
      SocialService.discover.queueComment({
        permalink: post.permalink as string,
        caption: post.caption || undefined,
        author,
      }),
    onSuccess: (res) =>
      notifications.show({
        color: res.added ? 'green' : 'blue',
        message: res.added ? t('webSocialSuite.discover.queued') : t('webSocialSuite.discover.alreadyQueued'),
      }),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  return (
    <Card withBorder radius="md" p="sm">
      <Stack gap={6} h="100%" justify="space-between">
        <Stack gap={6}>
          <Group justify="space-between" wrap="nowrap">
            <Group gap="sm">
              <Group gap={4}>
                <IconHeart size={14} />
                <Text size="xs">{count(post.likes)}</Text>
              </Group>
              <Group gap={4}>
                <IconMessageCircle size={14} />
                <Text size="xs">{count(post.comments)}</Text>
              </Group>
              {post.mediaType && (
                <Badge size="xs" variant="light" color="gray">
                  {post.mediaType === 'CAROUSEL_ALBUM' ? t('webSocialSuite.discover.carousel') : post.mediaType === 'VIDEO' ? t('webSocialSuite.discover.video') : t('webSocialSuite.discover.photo')}
                </Badge>
              )}
            </Group>
            <Text size="xs" c="dimmed">
              {post.postedAt ? dayjs(post.postedAt).format('D MMM') : ''}
            </Text>
          </Group>
          <Text size="sm" lineClamp={5} style={{ whiteSpace: 'pre-wrap' }}>
            {post.caption || t('webSocialSuite.insights.noCaption')}
          </Text>
        </Stack>
        <Group gap="xs">
          {post.permalink && (
            <Button
              component="a"
              href={post.permalink}
              target="_blank"
              rel="noreferrer"
              size="compact-xs"
              variant="subtle"
              leftSection={<IconExternalLink size={12} />}
            >
              {t('webSocialSuite.discover.open')}
            </Button>
          )}
          {canEdit && post.permalink && (
            <Button size="compact-xs" variant="light" loading={queue.isPending} onClick={() => queue.mutate()}>
              {t('webSocialSuite.discover.toQueue')}
            </Button>
          )}
          {canEdit && post.caption && (
            <Button size="compact-xs" variant="light" leftSection={<IconSparkles size={12} />} onClick={() => onDraft(post)}>
              {t('webSocialSuite.discover.writeOurs')}
            </Button>
          )}
        </Group>
      </Stack>
    </Card>
  );
}

/**
 * Social Media → Discover: a read-only look at public Instagram content. Search a hashtag (top or
 * recent posts) or look up any public business account. A found post can go to the comment queue
 * or become the subject of an AI post draft.
 */
export function SocialDiscover({ canEdit, onOpenSettings }: { canEdit: boolean; onOpenSettings: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>('hashtag');
  const [term, setTerm] = useState('');
  const [kind, setKind] = useState<'top' | 'recent'>('top');
  const [hashtag, setHashtag] = useState<HashtagSearchResult | null>(null);
  const [account, setAccount] = useState<PublicAccountResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);

  const search = useMutation({
    mutationFn: async (input: { mode: Mode; term: string; kind: 'top' | 'recent' }) =>
      input.mode === 'hashtag'
        ? { hashtag: await SocialService.discover.hashtag({ hashtag: input.term, kind: input.kind }) }
        : { account: await SocialService.discover.account({ username: input.term }) },
    onMutate: () => setFailure(null),
    onSuccess: (res) => {
      if ('hashtag' in res && res.hashtag) {
        setHashtag(res.hashtag);
        setAccount(null);
      } else if ('account' in res && res.account) {
        setAccount(res.account);
        setHashtag(null);
      }
    },
    onError: (err: Error) => setFailure(err.message),
  });
  const run = (next?: Partial<{ mode: Mode; term: string; kind: 'top' | 'recent' }>) => {
    const input = { mode, term: term.trim(), kind, ...next };
    if (!input.term) return;
    search.mutate(input);
  };

  const writeDraft = useMutation({
    mutationFn: (post: PublicPost) =>
      SocialService.discover.draftPost({ caption: post.caption, author: account?.username }),
    onSuccess: (res) => setDraft(typeof res.caption === 'string' ? res.caption : ''),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const saveDraft = useMutation({
    mutationFn: () => SocialService.create({ caption: draft || '' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['social-posts'] });
      notifications.show({ color: 'green', message: t('webSocialSuite.discover.draftSaved') });
      setDraft(null);
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const posts = hashtag?.posts ?? account?.posts ?? null;
  const needsConnection = failure ? /Continue with Facebook|Reconnect/i.test(failure) : false;

  return (
    <Stack gap="md">
      <div>
        <Title order={4}>{t('webSocialSuite.discover.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('webSocialSuite.discover.subtitle')}
        </Text>
      </div>

      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <SegmentedControl
            size="xs"
            value={mode}
            onChange={(v) => {
              setMode(v as Mode);
              setTerm('');
              setFailure(null);
            }}
            data={[
              { value: 'hashtag', label: t('webSocialSuite.discover.modeHashtag') },
              { value: 'account', label: t('webSocialSuite.discover.modeAccount') },
            ]}
            style={{ alignSelf: 'flex-start' }}
          />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run();
            }}
          >
            <Group align="flex-end" gap="xs">
              <TextInput
                style={{ flex: 1, minWidth: 180 }}
                leftSection={mode === 'hashtag' ? <IconHash size={14} /> : <IconAt size={14} />}
                label={mode === 'hashtag' ? t('webSocialSuite.discover.hashtagLabel') : t('webSocialSuite.discover.accountLabel')}
                placeholder={mode === 'hashtag' ? t('webSocialSuite.discover.hashtagPlaceholder') : t('webSocialSuite.discover.accountPlaceholder')}
                value={term}
                onChange={(e) => setTerm(e.currentTarget.value)}
                maxLength={mode === 'hashtag' ? 60 : 200}
              />
              {mode === 'hashtag' && (
                <SegmentedControl
                  size="sm"
                  value={kind}
                  onChange={(v) => {
                    setKind(v as 'top' | 'recent');
                    if (hashtag) run({ kind: v as 'top' | 'recent', term: hashtag.hashtag });
                  }}
                  data={[
                    { value: 'top', label: t('webSocialSuite.discover.top') },
                    { value: 'recent', label: t('webSocialSuite.discover.recent') },
                  ]}
                />
              )}
              <Button type="submit" leftSection={<IconSearch size={14} />} loading={search.isPending} disabled={!term.trim()}>
                {t('webSocialSuite.discover.search')}
              </Button>
            </Group>
          </form>
          <Text size="xs" c="dimmed">
            {mode === 'hashtag' ? t('webSocialSuite.discover.hashtagHelp') : t('webSocialSuite.discover.accountHelp')}
          </Text>
        </Stack>
      </Card>

      {failure && (
        <Alert color="orange" title={t('webSocialSuite.discover.failed')}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{failure}</Text>
            {needsConnection && (
              <Button size="xs" variant="light" onClick={onOpenSettings}>
                {t('webSocialSuite.connectAccounts')}
              </Button>
            )}
          </Stack>
        </Alert>
      )}

      {search.isPending && (
        <Group justify="center" py="xl">
          <Loader size="sm" />
        </Group>
      )}

      {!search.isPending && !posts && !failure && (
        <Card withBorder radius="md" p="xl">
          <Stack align="center" gap={4}>
            <IconSearch size={28} />
            <Text fw={600}>{t('webSocialSuite.discover.emptyTitle')}</Text>
            <Text size="sm" c="dimmed" ta="center" maw={520}>
              {t('webSocialSuite.discover.emptyText')}
            </Text>
          </Stack>
        </Card>
      )}

      {!search.isPending && account && (
        <Card withBorder radius="md" p="md">
          <Group align="flex-start" wrap="nowrap">
            <Avatar src={account.profilePictureUrl} size="lg" radius="xl" />
            <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
              <Group gap="xs">
                <Text fw={700}>@{account.username}</Text>
                {account.name && <Text size="sm">{account.name}</Text>}
              </Group>
              {account.biography && (
                <Text size="sm" c="dimmed" lineClamp={3} style={{ whiteSpace: 'pre-wrap' }}>
                  {account.biography}
                </Text>
              )}
              {account.website && (
                <Anchor href={account.website} target="_blank" rel="noreferrer" size="xs">
                  {account.website}
                </Anchor>
              )}
              <SimpleGrid cols={{ base: 2, sm: 5 }} spacing="xs" mt={4}>
                <Text size="sm"><b>{count(account.followers)}</b> {t('webSocialSuite.discover.followers')}</Text>
                <Text size="sm"><b>{count(account.mediaCount)}</b> {t('webSocialSuite.discover.posts')}</Text>
                <Text size="sm"><b>{count(account.avgLikes)}</b> {t('webSocialSuite.discover.avgLikes')}</Text>
                <Text size="sm"><b>{account.engagementRate === null ? '—' : `${account.engagementRate}%`}</b> {t('webSocialSuite.discover.engagementRate')}</Text>
                <Text size="sm"><b>{account.postsPerWeek ?? '—'}</b> {t('webSocialSuite.discover.postsPerWeek')}</Text>
              </SimpleGrid>
              {account.topHashtags.length > 0 && (
                <Group gap={4} mt={4}>
                  {account.topHashtags.map((h) => (
                    <Badge
                      key={h.tag}
                      size="sm"
                      variant="light"
                      style={{ cursor: 'pointer', textTransform: 'none' }}
                      onClick={() => {
                        setMode('hashtag');
                        setTerm(h.tag);
                        run({ mode: 'hashtag', term: h.tag });
                      }}
                    >
                      #{h.tag}
                    </Badge>
                  ))}
                </Group>
              )}
            </Stack>
          </Group>
        </Card>
      )}

      {!search.isPending && hashtag && (
        <Card withBorder radius="md" p="md">
          <Stack gap={6}>
            <Group gap="md">
              <Text fw={700}>#{hashtag.hashtag}</Text>
              <Text size="sm">{t('webSocialSuite.discover.avgLine', { likes: count(hashtag.avgLikes), comments: count(hashtag.avgComments) })}</Text>
            </Group>
            {hashtag.relatedHashtags.length > 0 && (
              <>
                <Text size="xs" c="dimmed">
                  {t('webSocialSuite.discover.related')}
                </Text>
                <Group gap={4}>
                  {hashtag.relatedHashtags.map((h) => (
                    <Badge
                      key={h.tag}
                      size="sm"
                      variant="light"
                      style={{ cursor: 'pointer', textTransform: 'none' }}
                      onClick={() => {
                        setTerm(h.tag);
                        run({ term: h.tag });
                      }}
                    >
                      #{h.tag} · {h.count}
                    </Badge>
                  ))}
                </Group>
              </>
            )}
          </Stack>
        </Card>
      )}

      {!search.isPending && posts && posts.length === 0 && (
        <Alert color="gray" variant="light">
          {t('webSocialSuite.discover.noPosts')}
        </Alert>
      )}
      {!search.isPending && posts && posts.length > 0 && (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
          {posts.map((p) => (
            <PostCard key={p.id} post={p} author={account?.username} canEdit={canEdit} onDraft={(post) => writeDraft.mutate(post)} />
          ))}
        </SimpleGrid>
      )}

      <Modal
        opened={writeDraft.isPending || draft !== null}
        onClose={() => setDraft(null)}
        title={t('webSocialSuite.discover.draftTitle')}
        size="lg"
      >
        {writeDraft.isPending ? (
          <Group justify="center" py="xl">
            <Loader size="sm" />
            <Text size="sm">{t('webSocialSuite.discover.drafting')}</Text>
          </Group>
        ) : (
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              {t('webSocialSuite.discover.draftHelp')}
            </Text>
            <Textarea autosize minRows={6} maxRows={16} value={draft ?? ''} onChange={(e) => setDraft(e.currentTarget.value)} />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setDraft(null)}>
                {t('webSocialSuite.cancel')}
              </Button>
              <Button loading={saveDraft.isPending} disabled={!draft?.trim()} onClick={() => saveDraft.mutate()}>
                {t('webSocialSuite.discover.saveDraft')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
