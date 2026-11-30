import api from '@/utils/api';

export type CommentTargetStatus = 'new' | 'claimed' | 'posted' | 'skipped';

export interface CommentTarget {
  id: string;
  platform: 'instagram' | 'facebook';
  source: 'hashtag' | 'competitor' | 'manual';
  permalink: string;
  author: string | null;
  caption: string | null;
  hashtag: string | null;
  likes: number | null;
  comments: number | null;
  postedAt: string | null;
  drafts: string[];
  status: CommentTargetStatus;
  finalText: string | null;
  doneAt: string | null;
  doneByName?: string | null;
  skipReason: string | null;
}

export interface CommentAssistSettings {
  enabled: boolean;
  hashtags: string[];
  includeCompetitors: boolean;
  dailyLimit: number;
  guidance: string;
}

export interface CommentAssistOverview {
  settings: CommentAssistSettings;
  queue: Record<CommentTargetStatus, number>;
  postedThisWeek: number;
  today: { userId: string; name: string; posted: number }[];
  lastRun: { at: string; added: number; errors: string[] } | null;
}

/** Social Media → Comment queue (backend social/comment-assist). */
export const CommentAssistService = {
  overview: () => api.get<CommentAssistOverview>('/social/comment-assist'),
  list: (status?: CommentTargetStatus | null, limit = 50) =>
    api.get<{ items: CommentTarget[] }>(`/social/comment-assist/items?limit=${limit}${status ? `&status=${status}` : ''}`),
  saveSettings: (data: Partial<CommentAssistSettings>) => api.patch<CommentAssistSettings>('/social/comment-assist/settings', data),
  discover: () => api.post<{ at: string; added: number; errors: string[] }>('/social/comment-assist/discover', {}),
  add: (url: string) =>
    api.post<{ added: boolean; alreadyCommented?: boolean; item: CommentTarget | null }>('/social/comment-assist/items', { url }),
  skip: (id: string) => api.post<{ ok: boolean }>(`/social/comment-assist/items/${id}/mark`, { result: 'skipped' }),
};
