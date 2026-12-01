'use client';

/**
 * Comments side panel: write a comment for the pinned spot / dragged stretch, then the threads
 * (open or done) with replies, "Mark done", "Turn into a rule" and delete. Clicking a thread
 * jumps the video there.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Menu,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Text,
  Textarea,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconBook2,
  IconCheck,
  IconDots,
  IconMapPin,
  IconMessagePlus,
  IconRefresh,
  IconRobot,
  IconTrash,
} from '@tabler/icons-react';
import { cssVar } from '@/theme/tokens.generated';
import { useT, type AppKey } from '@/i18n/app';
import {
  STUDIO_REVIEW_TRACKS,
  type StudioCommentStatus,
  type StudioReviewTrack,
} from '@/services/video-studio-review.service';
import { TRACK_KEYS, commentTime, type CommentThread } from './review.utils';

export interface CommentDraft {
  startMs: number;
  endMs: number;
  x?: number | null;
  y?: number | null;
  body: string;
  track: StudioReviewTrack | null;
  clipId?: string | null;
}

export interface CommentsPanelProps {
  threads: CommentThread[];
  loading?: boolean;
  error?: string | null;
  activeId: string | null;
  onSelect: (id: string) => void;
  draft: CommentDraft | null;
  onDraftChange: (d: CommentDraft) => void;
  onCancelDraft: () => void;
  onSubmit: () => void;
  submitting?: boolean;
  /** "Comment at 0:04": start a draft at the playhead (no pin). */
  onCommentHere: () => void;
  playheadLabel: string;
  onReply: (parentId: string, body: string) => Promise<unknown>;
  onStatus: (id: string, status: StudioCommentStatus) => void;
  onDelete: (id: string) => void;
  /** Absent when the video has no skill to save a rule to. */
  onRule?: (thread: CommentThread) => void;
  critic?: Map<string, { fixed: boolean; note?: string }>;
  currentUserId?: string | null;
}

export function CommentsPanel(p: CommentsPanelProps) {
  const { t } = useT();
  const [filter, setFilter] = useState<'open' | 'done'>('open');
  const open = p.threads.filter((th) => th.root.status === 'open');
  const done = p.threads.filter((th) => th.root.status === 'resolved');
  const list = filter === 'open' ? open : done;
  const activeRef = useRef<HTMLDivElement | null>(null);

  // A comment picked on the video / timeline: show its list and scroll to it.
  useEffect(() => {
    if (!p.activeId) return;
    const th = p.threads.find((x) => x.root.id === p.activeId);
    if (th) setFilter(th.root.status === 'open' ? 'open' : 'done');
    requestAnimationFrame(() => activeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }, [p.activeId, p.threads]);

  return (
    <Stack gap="sm">
      {p.draft ? (
        <Composer {...p} draft={p.draft} />
      ) : (
        <Stack gap={6}>
          <Button
            variant="light"
            leftSection={<IconMessagePlus size={16} />}
            onClick={p.onCommentHere}
            fullWidth
          >
            {t('webStudioReview.compose.here', { time: p.playheadLabel })}
          </Button>
          <Text size="xs" c="dimmed">
            {t('webStudioReview.compose.hint')}
          </Text>
        </Stack>
      )}

      <SegmentedControl
        size="xs"
        fullWidth
        value={filter}
        onChange={(v) => setFilter(v as 'open' | 'done')}
        data={[
          { value: 'open', label: t('webStudioReview.filter.open', { n: open.length }) },
          { value: 'done', label: t('webStudioReview.filter.done', { n: done.length }) },
        ]}
      />

      {p.error && (
        <Alert color="danger" variant="light">
          {t('webStudioReview.loadFailed', { error: p.error })}
        </Alert>
      )}
      {p.loading ? (
        <Group justify="center" py="md">
          <Loader size="sm" />
        </Group>
      ) : list.length === 0 ? (
        <Text size="sm" c="dimmed" ta="center" py="md">
          {filter === 'done'
            ? t('webStudioReview.emptyDone')
            : done.length
              ? t('webStudioReview.emptyAllDone')
              : t('webStudioReview.empty')}
        </Text>
      ) : (
        <Stack gap="xs">
          {list.map((th) => (
            <div key={th.root.id} ref={th.root.id === p.activeId ? activeRef : undefined}>
              <ThreadCard {...p} thread={th} active={th.root.id === p.activeId} />
            </div>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

function Composer(p: CommentsPanelProps & { draft: CommentDraft }) {
  const { t } = useT();
  const d = p.draft;
  const pinned = d.x != null && d.y != null;
  return (
    <Paper withBorder radius="md" p="sm" style={{ borderColor: cssVar.action.primary }}>
      <Stack gap="xs">
        <Group gap={6}>
          <Badge variant="light">{t('webStudioReview.compose.at', { time: commentTime(d) })}</Badge>
          {pinned && (
            <Badge variant="light" color="gray" leftSection={<IconMapPin size={12} />}>
              {t('webStudioReview.compose.pinned')}
            </Badge>
          )}
        </Group>
        <Textarea
          autoFocus
          autosize
          minRows={2}
          maxRows={6}
          value={d.body}
          placeholder={t('webStudioReview.compose.placeholder')}
          aria-label={t('webStudioReview.compose.placeholder')}
          onChange={(e) => p.onDraftChange({ ...d, body: e.currentTarget.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && d.body.trim()) p.onSubmit();
            if (e.key === 'Escape') p.onCancelDraft();
          }}
        />
        <Select
          size="xs"
          label={t('webStudioReview.compose.part')}
          value={d.track ?? ''}
          onChange={(v) => p.onDraftChange({ ...d, track: (v || null) as StudioReviewTrack | null, clipId: v ? d.clipId : null })}
          data={[
            { value: '', label: t('webStudioReview.compose.wholeVideo') },
            ...STUDIO_REVIEW_TRACKS.map((tr) => ({ value: tr, label: t(TRACK_KEYS[tr] as AppKey) })),
          ]}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
        />
        <Group justify="flex-end" gap="xs">
          <Button size="xs" variant="default" onClick={p.onCancelDraft}>
            {t('webStudioReview.compose.cancel')}
          </Button>
          <Button size="xs" loading={p.submitting} disabled={!d.body.trim()} onClick={p.onSubmit}>
            {t('webStudioReview.compose.send')}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

function ThreadCard(p: CommentsPanelProps & { thread: CommentThread; active: boolean }) {
  const { t } = useT();
  const { root, replies, number } = p.thread;
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const resolved = root.status === 'resolved';
  const critic = p.critic?.get(root.id);
  const author = (c: { authorId: string | null; authorName?: string | null }) =>
    c.authorId && c.authorId === p.currentUserId ? t('webStudioReview.you') : c.authorName || t('webStudioReview.someone');
  const tone = resolved ? cssVar.status.success : cssVar.status.danger;

  const send = async () => {
    if (!reply.trim()) return;
    setSending(true);
    try {
      await p.onReply(root.id, reply.trim());
      setReply('');
      setReplying(false);
    } finally {
      setSending(false);
    }
  };

  return (
    <Paper
      withBorder
      radius="md"
      p="xs"
      style={{
        borderColor: p.active ? cssVar.border.focus : undefined,
        boxShadow: p.active ? `0 0 0 1px ${cssVar.border.focus}` : undefined,
        background: p.active ? cssVar.bg.selected : undefined,
      }}
    >
      <Stack gap={6}>
        <Group gap={8} wrap="nowrap" align="flex-start">
          <UnstyledButton
            onClick={() => p.onSelect(root.id)}
            aria-label={t('webStudioReview.seek', { time: commentTime(root) })}
            style={{
              minWidth: 26,
              height: 26,
              borderRadius: 13,
              display: 'grid',
              placeItems: 'center',
              background: tone.bg,
              color: tone.fg,
              border: `1px solid ${tone.border}`,
              fontSize: 12,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {number}
          </UnstyledButton>
          <Box style={{ minWidth: 0, flex: 1 }} onClick={() => p.onSelect(root.id)}>
            <Group gap={6} wrap="wrap">
              <Text size="xs" fw={700}>
                {author(root)}
              </Text>
              <Text size="xs" c="dimmed" ff="monospace" style={{ cursor: 'pointer' }}>
                {commentTime(root)}
              </Text>
              {root.track && (
                <Badge size="xs" variant="outline" color="gray">
                  {t(TRACK_KEYS[root.track] as AppKey)}
                </Badge>
              )}
              {root.appliedInVersion ? (
                <Badge size="xs" variant="light" color="success">
                  {t('webStudioReview.fixedIn', { n: root.appliedInVersion })}
                </Badge>
              ) : (
                <Badge size="xs" variant="light" color="gray">
                  {t('webStudioReview.onVersion', { n: root.versionNumber })}
                </Badge>
              )}
            </Group>
            <Text size="sm" mt={2} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {root.body}
            </Text>
          </Box>
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon variant="subtle" size="sm" aria-label={t('webStudioReview.more')}>
                <IconDots size={16} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<IconBook2 size={14} />}
                disabled={!p.onRule}
                onClick={() => p.onRule?.(p.thread)}
              >
                {t('webStudioReview.rule.action')}
              </Menu.Item>
              {!p.onRule && (
                <Text size="xs" c="dimmed" px="sm" pb={6} maw={220}>
                  {t('webStudioReview.rule.noSkills')}
                </Text>
              )}
              <Menu.Divider />
              <Menu.Item color="danger" leftSection={<IconTrash size={14} />} onClick={() => p.onDelete(root.id)}>
                {t('webStudioReview.delete')}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>

        {critic && (
          <Group gap={6} wrap="nowrap" pl={34}>
            <IconRobot size={14} color={critic.fixed ? cssVar.status.success.fg : cssVar.status.warning.fg} />
            <Text size="xs" c={critic.fixed ? 'success' : 'warning'}>
              {critic.fixed ? t('webStudioReview.criticFixed') : t('webStudioReview.criticOpen')}
              {critic.note ? ` ${critic.note}` : ''}
            </Text>
          </Group>
        )}

        {replies.length > 0 && (
          <Stack gap={4} pl={34}>
            {replies.map((r) => (
              <Box key={r.id} style={{ borderLeft: `2px solid ${cssVar.border.default}`, paddingLeft: 8 }}>
                <Text size="xs" fw={700}>
                  {author(r)}
                </Text>
                <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {r.body}
                </Text>
              </Box>
            ))}
          </Stack>
        )}

        {replying && (
          <Stack gap={4} pl={34}>
            <Textarea
              autoFocus
              size="xs"
              autosize
              minRows={1}
              maxRows={4}
              value={reply}
              placeholder={t('webStudioReview.replyPlaceholder')}
              aria-label={t('webStudioReview.replyPlaceholder')}
              onChange={(e) => setReply(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send();
              }}
            />
            <Group justify="flex-end" gap={4}>
              <Button size="compact-xs" variant="default" onClick={() => setReplying(false)}>
                {t('webStudioReview.compose.cancel')}
              </Button>
              <Button size="compact-xs" loading={sending} disabled={!reply.trim()} onClick={() => void send()}>
                {t('webStudioReview.reply')}
              </Button>
            </Group>
          </Stack>
        )}

        <Group gap={4} pl={34}>
          {!replying && (
            <Button size="compact-xs" variant="subtle" onClick={() => setReplying(true)}>
              {t('webStudioReview.reply')}
            </Button>
          )}
          <Tooltip label={resolved ? t('webStudioReview.reopen') : t('webStudioReview.resolve')}>
            <Button
              size="compact-xs"
              variant={resolved ? 'subtle' : 'light'}
              color={resolved ? 'gray' : 'success'}
              leftSection={resolved ? <IconRefresh size={12} /> : <IconCheck size={12} />}
              onClick={() => p.onStatus(root.id, resolved ? 'open' : 'resolved')}
            >
              {resolved ? t('webStudioReview.reopen') : t('webStudioReview.resolve')}
            </Button>
          </Tooltip>
        </Group>
      </Stack>
    </Paper>
  );
}
