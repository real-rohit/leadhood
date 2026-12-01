'use client';

import { useQuery } from '@tanstack/react-query';
import {
  AiEmployeesService,
  EMPLOYEE_KEYS,
  type AiEmployee,
  type EmployeeCard,
} from '@/services/ai-employees.service';
import {
  AiEmployeesV2Service,
  V2_KEYS,
} from '@/services/ai-employees-v2.service';
import { useV2Status } from '@/components/assistant/employees/v2/v2Util';

export { CHIP_COLOR, employeeChip, type EmployeeChip } from './employeeChip';

/**
 * What this member may do with AI Employees on the AI Agent page (same rules as the v2 REST
 * routes): owner / admin manage (team list, hire, approvals, Stop all); anyone else only sees the
 * AI employees that work with them, and nothing at all while v2 is off.
 */
export function useEmployeesAccess() {
  const { status, on, loading } = useV2Status();
  const canManage = on && !!status?.canManage;
  const summaries = useQuery({
    queryKey: V2_KEYS.summaries,
    queryFn: () => AiEmployeesV2Service.summaries(),
    enabled: canManage,
    refetchInterval: 60_000,
    retry: false,
  });
  const list = useQuery({
    queryKey: EMPLOYEE_KEYS.list,
    queryFn: () => AiEmployeesService.list(),
    enabled: canManage,
    retry: false,
  });
  const team = useQuery({
    queryKey: EMPLOYEE_KEYS.team,
    queryFn: () => AiEmployeesService.team(),
    enabled: on && !canManage,
    staleTime: 60_000,
    retry: false,
  });

  // The extension's own panel employees (WS8) are not staff: never listed.
  const employees: AiEmployee[] = (list.data?.employees ?? []).filter(
    (e) => e.template !== 'browser_panel',
  );
  const cards: EmployeeCard[] = team.data?.employees ?? [];
  const summaryOf = (id: string) =>
    summaries.data?.employees.find((x) => x.id === id) ?? null;
  const pending = (summaries.data?.employees ?? []).reduce(
    (n, x) => n + x.pendingHolds,
    0,
  );

  return {
    status,
    loading,
    on,
    canManage,
    isOwner: !!status?.isOwner,
    /** Show the AI Employees button at all. */
    visible: canManage || (on && cards.length > 0),
    employees,
    cards,
    summaryOf,
    pending,
    listLoading: canManage ? list.isLoading : team.isLoading,
    listError: canManage ? list.isError : team.isError,
  };
}
