'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { aiCreditsService } from '@/services/ai-credits.service';
import { AssistantService as assistantService } from '@/services/assistant.service';
import { analyticsService } from '@/services/analytics.service';

interface WaInstance {
  id: string;
  status?: string | null;
}

/** CONNECTED (DB enum) or Evolution's `open`. */
const isConnected = (s?: string | null) => ['connected', 'open'].includes(String(s ?? '').toLowerCase());

/** Data for the status items. Same query keys as the dashboard, so they share the cache. */
export function useMenubarStatus() {
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  const role = useAuthStore((s) => String(s.userProfile?.role || '').toLowerCase());
  const isAdmin = role === 'owner' || role === 'admin';

  const credits = useQuery({
    queryKey: ['ai-credits'],
    queryFn: aiCreditsService.status,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
    retry: false,
  });

  const agent = useQuery({
    queryKey: ['assistant', 'status'],
    queryFn: assistantService.status,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  const whatsapp = useQuery({
    queryKey: ['whatsapp-instances', orgId],
    queryFn: () => api.get<WaInstance[]>(`/organizations/${orgId}/whatsapp-instances`),
    enabled: !!orgId && isAdmin,
    staleTime: 60_000,
    refetchInterval: 2 * 60_000,
    retry: false,
  });

  const list = Array.isArray(whatsapp.data) ? whatsapp.data : [];
  return {
    credits: credits.data,
    agent: agent.data,
    whatsapp: whatsapp.isSuccess ? { all: list.length, on: list.filter((i) => isConnected(i.status)).length } : null,
  };
}

export interface TodaySummary {
  totalLeads?: number;
  wonLeads?: number;
  aiHandledRate?: number;
  avgResponseTimeMinutes?: number;
}

/** Control Center cards (counts only, never money). Loaded when the panel opens. */
export function useTodaySummary(enabled: boolean) {
  const summary = useQuery({
    queryKey: ['analytics', 'summary'],
    queryFn: () => analyticsService.getSummary() as Promise<TodaySummary>,
    enabled,
    staleTime: 60_000,
    retry: false,
  });
  const today = useQuery({
    queryKey: ['assistant', 'today-line'],
    queryFn: assistantService.todayLine,
    enabled,
    staleTime: 60_000,
    retry: false,
  });
  return { summary: summary.data, todayLine: today.data };
}

/** Wall clock that ticks on the minute. */
export function useNow(): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    let interval: ReturnType<typeof setInterval> | undefined;
    const first = setTimeout(() => {
      setNow(new Date());
      interval = setInterval(() => setNow(new Date()), 60_000);
    }, 60_000 - (Date.now() % 60_000));
    return () => {
      clearTimeout(first);
      if (interval) clearInterval(interval);
    };
  }, []);
  return now;
}
