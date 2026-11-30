'use client';

import { useQuery } from '@tanstack/react-query';
import { SEARCH_FEEDBACK_QUERY_KEY, SearchFeedbackApi, type SuggestionItem } from '@/services/search-feedback.service';

/**
 * Product suggestions the AI made in one chat (engine v2 searches matched to AI messages), keyed by
 * message id, for the feedback bar under each AI bubble. `bump` (e.g. the message count) refetches
 * when new messages arrive. Empty when engine v2 or search teaching is off, or the person may not give feedback.
 */
export function useSearchFeedback(conversationId: string | null | undefined, bump = 0) {
  const q = useQuery({
    queryKey: [...SEARCH_FEEDBACK_QUERY_KEY, 'conversation', conversationId, bump],
    queryFn: () => SearchFeedbackApi.conversation(conversationId as string),
    enabled: !!conversationId,
    staleTime: 15_000,
    retry: false,
  });
  const byMessage = new Map<string, SuggestionItem>();
  if (q.data?.active && q.data.canGive) for (const it of q.data.items) byMessage.set(it.messageId, it);
  return { byMessage, undoSeconds: q.data?.undoSeconds ?? 120, refetch: q.refetch };
}
