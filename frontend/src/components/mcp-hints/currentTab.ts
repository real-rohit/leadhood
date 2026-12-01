'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * The tab open on the current page, so the MCP hints button can show that tab's prompts.
 * Pages whose tab lives in local state call `useMcpHintsTab(tab)`; pages with `?tab=` in the
 * URL work without it (the button reads the URL too).
 */
let current: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function useMcpHintsTab(tab: string | null | undefined) {
  useEffect(() => {
    current = tab ?? null;
    emit();
    return () => {
      current = null;
      emit();
    };
  }, [tab]);
}

export function useCurrentMcpHintsTab(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => null,
  );
}
