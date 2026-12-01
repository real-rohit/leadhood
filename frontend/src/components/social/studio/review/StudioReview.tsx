'use client';

/**
 * The review loop around the editor: comments (pins on the frame, ranges on the timeline),
 * one primary button per moment (Apply comments → Approve → Post), versions with compare /
 * restore, and "Turn into a rule". The editor itself comes from `renderEditor`, so the Studio
 * Edit step and the demo page share all of this.
 */
import React, { useCallback, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, Group, Modal, SegmentedControl, Select, Stack, Text, Textarea } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconSend, IconSparkles } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { EditorReviewProps, StudioEditorHandle } from '@/components/video-studio/editor';
import type { StudioCommentStatus, StudioReviewApi, StudioVersion } from '@/services/video-studio-review.service';
import { ApplyCommentsDialog } from './ApplyCommentsDialog';
import { CommentsPanel, type CommentDraft } from './CommentsPanel';
import { VersionCompareModal, VersionsPanel } from './VersionsPanel';
import {
  commentTime,
  editorCommentsOf,
  errorText,
  latestVersion,
  openThreads,
  reviewMoment,
  type CommentThread,
  type OpTimelineView,
} from './review.utils';
import { reviewKeys, subscribeStudioSocket, useStudioReview, type StudioProjectSubscribe } from './useStudioReview';

export interface StudioReviewProps {
  api: StudioReviewApi;
  projectId: string;
  /** The project's skills (`project.source.skillIds`): where "Turn into a rule" can save. */
  skillIds?: string[];
  timeline?: OpTimelineView | null;
  currentUserId?: string | null;
  subscribe?: StudioProjectSubscribe;
  /** "Post" (after approve): open the Publish step. */
  onPost?: () => void;
  /** A new version landed or one was restored: reload the project's timeline. */
  onTimelineChanged?: () => void;
  /** Save the editor's pending edits now (before a version is saved from them). */
  flush?: () => Promise<void>;
  renderEditor: (review: EditorReviewProps, handleRef: Ref<StudioEditorHandle>) => ReactNode;
}

export function StudioReview({
  api,
  projectId,
  skillIds = [],
  timeline,
  currentUserId,
  subscribe = subscribeStudioSocket,
  onPost,
  onTimelineChanged,
  flush,
  renderEditor,
}: StudioReviewProps) {
  const { t } = useT();
  const r = useStudioReview(api, projectId);
  const handleRef = useRef<StudioEditorHandle | null>(null);
  /** Callback ref for the editor's handle (seek, pause, playhead). */
  const attachHandle = useCallback((h: StudioEditorHandle | null) => {
    handleRef.current = h;
  }, []);
  const [draft, setDraft] = useState<CommentDraft | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [panel, setPanel] = useState<'comments' | 'versions'>('comments');
  const [focusKey, setFocusKey] = useState(0);
  const [applyOpen, setApplyOpen] = useState(false);
  const [pair, setPair] = useState<[StudioVersion, StudioVersion] | null>(null);
  const [ruleFor, setRuleFor] = useState<CommentThread | null>(null);
  const [busyVersion, setBusyVersion] = useState<string | null>(null);
  const [playheadLabel, setPlayheadLabel] = useState('0:00');
  // The phone shows the primary button in a bottom bar: big enough to tap.
  const phone = useMediaQuery('(max-width: 48em)') ?? false;
  const btn = phone ? 'md' : 'xs';

  const open = openThreads(r.threads);
  const latest = latestVersion(r.versions);
  const moment = reviewMoment(open.length, r.versions, r.unsaved);
  const critic = useMemo(
    () => new Map((latest?.critic?.comments ?? []).map((c) => [c.commentId, { fixed: c.fixed, note: c.note }])),
    [latest],
  );

  // Starter skills take no rules until they are copied to the org's own skills (the server refuses).
  const ruleSkillIds = skillIds.filter((id) => !id.startsWith('starter:'));
  const skillsQuery = useQuery({
    queryKey: reviewKeys.skills,
    queryFn: () => api.listSkills(),
    enabled: ruleSkillIds.length > 0,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const skillOptions = ruleSkillIds.map((id) => ({
    value: id,
    label: skillsQuery.data?.find((s) => s.id === id)?.name ?? id,
  }));

  const fail = (err: unknown) =>
    notifications.show({ color: 'danger', message: t('webStudioReview.actionFailed', { error: errorText(err) }) });

  /* ----------------------------- editor callbacks ----------------------------- */

  const startDraft = useCallback((d: Omit<CommentDraft, 'body' | 'track'>) => {
    setDraft((cur) => ({ body: cur?.body ?? '', track: cur?.track ?? null, ...d }));
    setActiveId(null);
    setPanel('comments');
    setFocusKey((k) => k + 1);
  }, []);

  const selectComment = useCallback(
    (id: string) => {
      const th = r.threads.find((x) => x.root.id === id);
      setActiveId(id);
      setPanel('comments');
      if (th) {
        handleRef.current?.pause();
        handleRef.current?.seek(th.root.startMs);
      }
    },
    [r.threads],
  );

  const submit = () => {
    if (!draft?.body.trim()) return;
    r.createComment.mutate(
      {
        body: draft.body.trim(),
        startMs: draft.startMs,
        endMs: draft.endMs,
        x: draft.x ?? null,
        y: draft.y ?? null,
        track: draft.track,
        clipId: draft.clipId ?? null,
      },
      {
        onSuccess: (c) => {
          setDraft(null);
          if (c?.id) setActiveId(c.id);
        },
        onError: (err) =>
          notifications.show({ color: 'danger', message: t('webStudioReview.compose.saveFailed', { error: errorText(err) }) }),
      },
    );
  };

  const setStatus = (id: string, status: StudioCommentStatus) => r.updateComment.mutate({ id, status }, { onError: fail });
  const remove = (id: string) =>
    r.deleteComment.mutate(id, {
      onSuccess: () => {
        if (activeId === id) setActiveId(null);
        notifications.show({ message: t('webStudioReview.deleted') });
      },
      onError: fail,
    });

  /* ------------------------------ approve / post ------------------------------ */

  const approveMutation = useMutation({
    mutationFn: async (v: StudioVersion | null) => {
      // Manual edits since the newest version are saved as a new version first, then approved.
      let target = v;
      if (!target || (r.unsaved && target.id === latest?.id)) {
        await flush?.();
        target = await api.saveVersion(projectId, {});
      }
      setBusyVersion(target.id);
      return api.approveVersion(target.id);
    },
    onSuccess: (v) => {
      void r.refreshVersions();
      notifications.show({ color: 'success', message: t('webStudioReview.primary.approved', { n: v?.number ?? '' }) });
      // Approved means "this is the one": go straight to Publish instead of staying in the editor.
      onPost?.();
    },
    onError: fail,
    onSettled: () => setBusyVersion(null),
  });

  // "Check my fixes": the AI watches the newest preview and marks each answered comment.
  const criticMutation = useMutation({
    mutationFn: (v: StudioVersion) => {
      setBusyVersion(v.id);
      return api.runCritic(projectId);
    },
    onSuccess: () => {
      void r.refreshVersions();
      setPanel('comments');
    },
    onError: fail,
    onSettled: () => setBusyVersion(null),
  });

  const restore = (v: StudioVersion) => {
    setBusyVersion(v.id);
    r.restore.mutate(v.id, {
      onSuccess: () => {
        notifications.show({ color: 'success', message: t('webStudioReview.versions.restored', { n: v.number }) });
        onTimelineChanged?.();
      },
      onError: fail,
      onSettled: () => setBusyVersion(null),
    });
  };

  const primary =
    moment === 'apply' ? (
      <Button size={btn} leftSection={<IconSparkles size={14} />} onClick={() => setApplyOpen(true)} data-testid="review-primary">
        {t('webStudioReview.primary.apply', { n: open.length })}
      </Button>
    ) : moment === 'approve' ? (
      <Button
        size={btn}
        color="success"
        leftSection={<IconCheck size={14} />}
        loading={approveMutation.isPending}
        onClick={() => approveMutation.mutate(latest)}
        data-testid="review-primary"
      >
        {latest && !r.unsaved
          ? t('webStudioReview.primary.approve', { n: latest.number })
          : latest
            ? t('webStudioReview.primary.saveApprove', { n: latest.number + 1 })
            : t('webStudioReview.primary.approveFirst')}
      </Button>
    ) : onPost ? (
      <Button size={btn} leftSection={<IconSend size={14} />} onClick={onPost} data-testid="review-primary">
        {t('webStudioReview.primary.post')}
      </Button>
    ) : null;

  /* --------------------------------- panel --------------------------------- */

  const panelNode = (
    <Stack gap="sm">
      <SegmentedControl
        size="xs"
        fullWidth
        value={panel}
        onChange={(v) => setPanel(v as 'comments' | 'versions')}
        data={[
          { value: 'comments', label: t('webStudioReview.tab.comments') },
          { value: 'versions', label: `${t('webStudioReview.tab.versions')}${latest ? ` · v${latest.number}` : ''}` },
        ]}
      />
      {panel === 'comments' ? (
        <CommentsPanel
          threads={r.threads}
          loading={r.commentsQuery.isLoading}
          error={r.commentsQuery.isError ? errorText(r.commentsQuery.error) : null}
          activeId={activeId}
          onSelect={selectComment}
          draft={draft}
          onDraftChange={setDraft}
          onCancelDraft={() => setDraft(null)}
          onSubmit={submit}
          submitting={r.createComment.isPending}
          playheadLabel={playheadLabel}
          onCommentHere={() => {
            const ms = handleRef.current?.playheadMs() ?? 0;
            handleRef.current?.pause();
            startDraft({ startMs: ms, endMs: ms, x: null, y: null });
          }}
          onReply={(parentId, body) => {
            const parent = r.threads.find((th) => th.root.id === parentId)?.root;
            return r.createComment.mutateAsync({
              body,
              parentId,
              startMs: parent?.startMs ?? 0,
              endMs: parent?.endMs ?? 0,
            });
          }}
          onStatus={setStatus}
          onDelete={remove}
          onRule={ruleSkillIds.length ? setRuleFor : undefined}
          critic={critic}
          currentUserId={currentUserId}
        />
      ) : (
        <VersionsPanel
          versions={r.versions}
          loading={r.versionsQuery.isLoading}
          error={r.versionsQuery.isError ? errorText(r.versionsQuery.error) : null}
          onApprove={(v) => approveMutation.mutate(v)}
          onRestore={restore}
          busyId={busyVersion}
          onCompare={(a, b) => setPair([a, b])}
          timeline={timeline}
          onCritic={(v) => criticMutation.mutate(v)}
          criticBusy={criticMutation.isPending}
          translations={r.translations}
        />
      )}
    </Stack>
  );

  const review: EditorReviewProps = {
    comments: editorCommentsOf(r.threads),
    activeCommentId: activeId,
    draft,
    onSelectComment: selectComment,
    onPinFrame: ({ x, y, timeMs }) => startDraft({ startMs: timeMs, endMs: timeMs, x, y }),
    onRangeComment: ({ startMs, endMs }) => {
      handleRef.current?.seek(startMs);
      startDraft({ startMs, endMs, x: draft?.x ?? null, y: draft?.y ?? null });
    },
    panel: panelNode,
    panelLabel: t('webStudioReview.panel'),
    primary,
    focusKey,
  };

  // The "Comment at 0:04" label follows the playhead without re-rendering on every frame.
  React.useEffect(() => {
    const id = setInterval(() => {
      const ms = handleRef.current?.playheadMs() ?? 0;
      setPlayheadLabel((cur) => {
        const next = commentTime({ startMs: ms, endMs: ms });
        return cur === next ? cur : next;
      });
    }, 300);
    return () => clearInterval(id);
  }, []);

  return (
    <>
      <EditorSlot render={renderEditor} review={review} handle={attachHandle} />

      <ApplyCommentsDialog
        opened={applyOpen}
        onClose={() => setApplyOpen(false)}
        api={api}
        projectId={projectId}
        threads={r.threads}
        commentIds={open.map((th) => th.root.id)}
        timeline={timeline}
        subscribe={subscribe}
        onLanded={() => {
          void r.refreshVersions();
          void r.refreshComments();
          onTimelineChanged?.();
        }}
      />

      <VersionCompareModal pair={pair} onClose={() => setPair(null)} api={api} projectId={projectId} />

      <RuleModal
        thread={ruleFor}
        onClose={() => setRuleFor(null)}
        skills={skillOptions}
        save={(skillId, text, commentId) => api.addSkillRule(skillId, { text, commentId })}
      />
    </>
  );
}

/** Draws the editor from the parent's render function (a component, so its props are plain values). */
function EditorSlot({
  render,
  review,
  handle,
}: {
  render: StudioReviewProps['renderEditor'];
  review: EditorReviewProps;
  handle: Ref<StudioEditorHandle>;
}) {
  return <>{render(review, handle)}</>;
}

function RuleModal({
  thread,
  onClose,
  skills,
  save,
}: {
  thread: CommentThread | null;
  onClose: () => void;
  skills: { value: string; label: string }[];
  save: (skillId: string, text: string, commentId: string) => Promise<unknown>;
}) {
  const { t } = useT();
  const [skillId, setSkillId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [lastId, setLastId] = useState<string | null>(null);
  if (thread && thread.root.id !== lastId) {
    setLastId(thread.root.id);
    setText(thread.root.body);
    setSkillId(skills[0]?.value ?? null);
  }
  const m = useMutation({
    mutationFn: () => save(skillId!, text.trim(), thread!.root.id),
    onSuccess: () => {
      notifications.show({
        color: 'success',
        message: t('webStudioReview.rule.saved', { skill: skills.find((s) => s.value === skillId)?.label ?? '' }),
      });
      onClose();
    },
    onError: (err) =>
      notifications.show({ color: 'danger', message: t('webStudioReview.actionFailed', { error: errorText(err) }) }),
  });
  return (
    <Modal opened={!!thread} onClose={onClose} title={t('webStudioReview.rule.title')} centered>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t('webStudioReview.rule.help')}
        </Text>
        <Select
          label={t('webStudioReview.rule.skill')}
          data={skills}
          value={skillId}
          onChange={setSkillId}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
        />
        <Textarea
          label={t('webStudioReview.rule.text')}
          autosize
          minRows={2}
          maxRows={6}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
        />
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            {t('webStudioReview.compose.cancel')}
          </Button>
          <Button loading={m.isPending} disabled={!skillId || !text.trim()} onClick={() => m.mutate()}>
            {t('webStudioReview.rule.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
