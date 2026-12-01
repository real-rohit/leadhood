'use client';

/**
 * The onboarding UI pieces a Super Admin configured for this workspace's flow (welcome screens,
 * checklist title / order / hidden steps, Desktop tour). `live: false` = nothing published: every
 * screen keeps its built-in onboarding. Text arrives in the reader's language (server side).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/utils/api';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';

export type OnboardingUi = {
  live: boolean;
  welcome: { id: string; title: string; body: string; imageUrl: string; cta: string }[];
  checklist: { title: string; subtitle: string; hidden: string[]; order: string[] } | null;
  tour: { id: string; target: string; title: string; body: string }[];
  welcomeSeen: boolean;
};

export const ONBOARDING_UI_KEY = ['onboarding-flow', 'ui'] as const;

export function useOnboardingUi() {
  const { lang } = useT();
  const signedIn = useAuthStore((s) => !!s.userProfile?.id);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: [...ONBOARDING_UI_KEY, lang],
    queryFn: () => api.get<OnboardingUi>(`/onboarding-flow/ui?lang=${encodeURIComponent(lang)}`),
    enabled: signedIn,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const markWelcomeSeen = async () => {
    qc.setQueryData<OnboardingUi>([...ONBOARDING_UI_KEY, lang], (cur) => (cur ? { ...cur, welcomeSeen: true } : cur));
    await api.post('/onboarding-flow/ui/welcome-seen', {}).catch(() => undefined);
  };
  return { ui: q.data?.live ? q.data : null, markWelcomeSeen };
}

/** Checklist overrides: hide steps, put the listed ones first in that order. */
export function applyChecklist<T extends { id: string }>(steps: T[], c: OnboardingUi['checklist'] | null | undefined): T[] {
  if (!c) return steps;
  const hidden = new Set(c.hidden);
  const rank = (id: string) => {
    const i = c.order.indexOf(id);
    return i < 0 ? c.order.length : i;
  };
  return steps
    .filter((s) => !hidden.has(s.id))
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s.id) - rank(b.s.id) || a.i - b.i)
    .map((x) => x.s);
}
