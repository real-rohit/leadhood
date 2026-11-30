import type { V2Summary } from '@/services/ai-employees-v2.service';

export type EmployeeChip = 'shadow' | 'live' | 'paused';

/** The status chip on a team row: paused (or stopped) wins, then probation (shadow), else live. */
export function employeeChip(
  status: string | null | undefined,
  summary?: Pick<V2Summary, 'phase' | 'stoppedAt'> | null,
): EmployeeChip {
  if (status === 'paused' || summary?.stoppedAt) return 'paused';
  if (summary?.phase === 'shadow') return 'shadow';
  return 'live';
}

export const CHIP_COLOR: Record<EmployeeChip, string> = {
  shadow: 'info',
  live: 'success',
  paused: 'neutral',
};
