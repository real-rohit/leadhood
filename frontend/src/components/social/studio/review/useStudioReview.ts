'use client';

import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSocket } from '@/utils/socket';
import { STUDIO_SOCKET_EVENT, type StudioProjectUpdatedEvent } from '@/services/video-studio.service';
import type {
  StudioCommentInput,
  StudioCommentStatus,
  StudioReviewApi,
} from '@/services/video-studio-review.service';
import { threadsOf } from './review.utils';

/** Live project updates (status, step, progress). Returns the unsubscribe. */
export type StudioProjectSubscribe = (
  projectId: string,
  onEvent: (event: StudioProjectUpdatedEvent) => void,
) => () => void;

/** The real one: the `studio:project:updated` socket event. */
export const subscribeStudioSocket: StudioProjectSubscribe = (projectId, onEvent) => {
  const socket = getSocket();
  if (!socket) return () => undefined;
  const handler = (event: StudioProjectUpdatedEvent) => {
    if (event?.projectId === projectId) onEvent(event);
  };
  socket.on(STUDIO_SOCKET_EVENT, handler);
  return () => {
    socket.off(STUDIO_SOCKET_EVENT, handler);
  };
};

export const reviewKeys = {
  comments: (projectId: string) => ['video-studio', 'review', projectId, 'comments'] as const,
  versions: (projectId: string) => ['video-studio', 'review', projectId, 'versions'] as const,
  skills: ['video-studio', 'review', 'skills'] as const,
  translations: (projectId: string) => ['video-studio', 'review', projectId, 'translations'] as const,
};

/** Comments, versions and their writes for one project. */
export function useStudioReview(api: StudioReviewApi, projectId: string) {
  const qc = useQueryClient();
  const commentsQuery = useQuery({
    queryKey: reviewKeys.comments(projectId),
    queryFn: () => api.listComments(projectId),
    retry: false,
    staleTime: 10_000,
  });
  const versionsQuery = useQuery({
    queryKey: reviewKeys.versions(projectId),
    queryFn: () => api.listVersions(projectId),
    retry: false,
    staleTime: 10_000,
  });
  const refreshComments = () => qc.invalidateQueries({ queryKey: reviewKeys.comments(projectId) });
  const refreshVersions = () => qc.invalidateQueries({ queryKey: reviewKeys.versions(projectId) });

  const createComment = useMutation({
    mutationFn: (input: StudioCommentInput) => api.createComment(projectId, input),
    onSuccess: () => void refreshComments(),
  });
  const updateComment = useMutation({
    mutationFn: (v: { id: string; body?: string; status?: StudioCommentStatus }) =>
      api.updateComment(v.id, { body: v.body, status: v.status }),
    onSuccess: () => void refreshComments(),
  });
  const deleteComment = useMutation({
    mutationFn: (id: string) => api.deleteComment(id),
    onSuccess: () => void refreshComments(),
  });
  const approve = useMutation({
    mutationFn: (versionId: string) => api.approveVersion(versionId),
    onSuccess: () => void refreshVersions(),
  });
  const restore = useMutation({
    mutationFn: (versionId: string) => api.restoreVersion(versionId),
    onSuccess: () => {
      void refreshVersions();
      void refreshComments();
    },
  });

  const comments = useMemo(() => commentsQuery.data ?? [], [commentsQuery.data]);
  const threads = useMemo(() => threadsOf(comments), [comments]);
  const versions = useMemo(
    () => [...(versionsQuery.data?.versions ?? [])].sort((a, b) => b.number - a.number),
    [versionsQuery.data],
  );
  /** The editor holds edits not saved as a version yet (Approve saves them first). */
  const unsaved = versionsQuery.data?.unsaved ?? false;
  const translationsQuery = useQuery({
    queryKey: reviewKeys.translations(projectId),
    queryFn: () => api.listTranslations(projectId),
    retry: false,
    staleTime: 30_000,
  });

  return {
    commentsQuery,
    versionsQuery,
    comments,
    threads,
    versions,
    unsaved,
    translations: translationsQuery.data ?? [],
    createComment,
    updateComment,
    deleteComment,
    approve,
    restore,
    refreshComments,
    refreshVersions,
  };
}
