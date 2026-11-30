'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Dayjs } from 'dayjs';
import api from '@/utils/api';
import type { CalendarDayData, CalendarViewData } from './calendarTypes';

export const CALENDAR_QUERY_KEY = 'calendar-view';

export function useCalendarView(from: Dayjs, to: Dayjs) {
  return useQuery<CalendarViewData>({
    queryKey: [CALENDAR_QUERY_KEY, from.toISOString(), to.toISOString()],
    queryFn: () => api.get<CalendarViewData>('/calendar/view', { from: from.toISOString(), to: to.toISOString() }),
    placeholderData: (prev) => prev,
    refetchInterval: 60_000,
    staleTime: 20_000,
  });
}

export function useCalendarDay(date: string, enabled = true) {
  return useQuery<CalendarDayData>({
    queryKey: [CALENDAR_QUERY_KEY, 'day', date],
    queryFn: () => api.get<CalendarDayData>('/calendar/day', { date }),
    enabled,
    staleTime: 60_000,
  });
}

export function useCalendarActions() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: [CALENDAR_QUERY_KEY] });
    void qc.invalidateQueries({ queryKey: ['desktop-widgets', 'calendar'] });
  };
  const move = useMutation({
    mutationFn: (v: { key: string; startAt: string }) =>
      api.post(`/calendar/items/${encodeURIComponent(v.key)}/move`, { startAt: v.startAt }),
    onSettled: refresh,
  });
  const done = useMutation({
    mutationFn: (key: string) => api.post(`/calendar/items/${encodeURIComponent(key)}/done`, {}),
    onSettled: refresh,
  });
  return { move, done };
}
