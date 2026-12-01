'use client';

import { useQueries, useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/store/auth.store';
import { AiEmployeesService, EMPLOYEE_KEYS, type AiEmployee, type EmployeeCard, type EmployeeRun } from '@/services/ai-employees.service';
import { AiEmployeesV2Service, V2_KEYS, type V2Summary } from '@/services/ai-employees-v2.service';
import { useV2Status } from '@/components/assistant/employees/v2/v2Util';
import { characterOf, seedIndex } from '../face/character';
import { employeeHealth, type EmployeeHealth } from '@/components/assistant/employees/employeeHealth';

/** One word a businessman reads at a glance. */
export type EmployeeLiveStatus = 'working' | 'waiting' | 'ready' | 'asleep';

export type RosterEntry = {
  employee: AiEmployee;
  summary: V2Summary | null;
  /** Holds waiting for the owner's OK (v2 only, else 0). */
  holds: number;
  status: EmployeeLiveStatus;
  /** The run going on right now, if any. */
  current: EmployeeRun | null;
  runs: EmployeeRun[];
  /** Why it is not working (paused, stopped, waiting, out of budget, failed, capped, idle), or null. */
  health: EmployeeHealth | null;
  /** Face colour, unique in the roster: employees of the same role share a role colour, so the
   *  second, third… one gets the next free colour (ten auditors no longer look like one robot). */
  hue: string;
};

/** Colours a face can take when its role colour is already used (role colours first, then the chart series). */
const SPARE_HUES = ['accent', 'success', 'primary', 'highlight', 'warning', 'series1', 'series2', 'series3', 'series4', 'series5', 'series6', 'series7', 'series8', 'info'];

/** Each employee's face colour: its character colour, or the next unused one when another employee already has it. */
export function distinctHues(employees: AiEmployee[]): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const e of employees) {
    let hue = characterOf(e).face.hue;
    if (used.has(hue)) {
      const start = seedIndex(e.id, SPARE_HUES.length);
      for (let i = 0; i < SPARE_HUES.length; i++) {
        const h = SPARE_HUES[(start + i) % SPARE_HUES.length];
        if (!used.has(h)) {
          hue = h;
          break;
        }
      }
    }
    used.add(hue);
    out.set(e.id, hue);
  }
  return out;
}

/** Who may see the AI employees side dock: the same people as Settings → AI Employees (owner / admin / super admin). */
export function useCanSeeEmployees(): boolean {
  const { userProfile } = useAuthStore();
  return !!userProfile?.isSuperAdmin || ['owner', 'admin'].includes(userProfile?.role ?? '');
}

const LIVE_RUN: EmployeeRun['status'][] = ['running', 'queued'];

export function liveStatus(e: AiEmployee, summary: V2Summary | null, runs: EmployeeRun[]): EmployeeLiveStatus {
  if (e.status === 'paused' || summary?.stoppedAt) return 'asleep';
  if ((summary?.pendingHolds ?? 0) > 0 || runs.some((r) => r.status === 'waiting_approval')) return 'waiting';
  if (runs.some((r) => LIVE_RUN.includes(r.status))) return 'working';
  return 'ready';
}

/** Card shape the thread panel wants, made from the full employee row. */
export function toCard(e: AiEmployee, unread = 0): EmployeeCard {
  return { id: e.id, name: e.name, title: e.title, avatar: e.avatar, character: e.character, status: e.status, relation: 'boss', unread, lastText: e.lastReport ?? '', lastAt: e.lastReportAt };
}

/**
 * Every AI employee with a live status: list (`GET /assistant/employees`), v2 summaries
 * (`GET /assistant/employees/v2/summaries`, hold counts) and each one's runs (`GET …/:id/runs`).
 */
export function useEmployeeRoster(enabled = true) {
  const list = useQuery({ queryKey: EMPLOYEE_KEYS.list, queryFn: () => AiEmployeesService.list(), enabled, refetchInterval: 60_000, retry: false });
  const { on: v2On } = useV2Status(enabled);
  const summaries = useQuery({ queryKey: V2_KEYS.summaries, queryFn: () => AiEmployeesV2Service.summaries(), enabled: enabled && v2On, refetchInterval: 30_000, retry: false });
  const employees = list.data?.employees ?? [];
  const runs = useQueries({
    queries: employees.map((e) => ({
      queryKey: EMPLOYEE_KEYS.runs(e.id),
      queryFn: () => AiEmployeesService.runs(e.id),
      enabled,
      refetchInterval: 30_000,
      retry: false,
    })),
  });
  const hues = distinctHues(employees);
  const entries: RosterEntry[] = employees.map((e, i) => {
    const summary = summaries.data?.employees.find((s) => s.id === e.id) ?? null;
    const r = runs[i]?.data?.runs ?? [];
    return {
      employee: e,
      summary,
      holds: summary?.pendingHolds ?? 0,
      status: liveStatus(e, summary, r),
      current: r.find((x) => LIVE_RUN.includes(x.status)) ?? null,
      runs: r,
      health: employeeHealth(e, summary, r),
      hue: hues.get(e.id) ?? characterOf(e).face.hue,
    };
  });
  return { entries, loading: list.isLoading, error: list.isError, v2On };
}
