export const SALES_MODES = ['qualifying', 'nurturing', 'closing', 'human_owned'] as const;
export type SalesMode = (typeof SALES_MODES)[number];

export function getSalesMode(runtimeContext: Record<string, unknown> | null | undefined): SalesMode {
  const m = runtimeContext?.salesMode;
  if (m === 'qualifying' || m === 'nurturing' || m === 'closing' || m === 'human_owned') return m;
  return 'qualifying';
}

export function setSalesMode(runtimeContext: Record<string, any>, mode: SalesMode): void {
  runtimeContext.salesMode = mode;
}
