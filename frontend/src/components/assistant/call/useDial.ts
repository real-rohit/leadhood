'use client';

/**
 * Dial first (rule 14): every `tel:` on the web goes through here. The tap dials at once; when the
 * member's AI Agent and Call assist are on and the number belongs to a lead, CallAssist opens beside
 * it with the Wrap step (and a 2-line prep strip only when the prep is non-trivial). Nothing stands
 * between the member and the dial.
 */
import { useCallback, useSyncExternalStore, type MouseEvent } from 'react';
import type { AssistantSurface, CallOutcome, LeadCard } from '@/services/assistant.service';
import { telHref } from '../links';
import { useAgentFlags } from '../panel/useAgentPanel';

export type DialTarget = {
  phone: string;
  leadId?: string | null;
  name?: string | null;
  lead?: LeadCard | null;
  conversationId?: string | null;
  /** Where the tap came from (inbox_profile, task_card, lead_header, follow_up, …). */
  source: string;
  surface: AssistantSurface;
  /** Rule brief to show on top (agent "call" block). */
  brief?: string | null;
  /** The surface saves the outcome itself (agent thread); resolves true once saved. */
  onOutcome?: (outcome: CallOutcome, note: string) => Promise<boolean> | boolean;
  /** Set when the dial already happened elsewhere (opened after the tap). */
  dialed?: boolean;
};

let current: { target: DialTarget; at: number } | null = null;
const listeners = new Set<() => void>();
function emit() {
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function openCallAssist(target: DialTarget) {
  current = { target, at: Date.now() };
  emit();
}

export function closeCallAssist() {
  current = null;
  emit();
}

export function useCallAssistState() {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}

/** Digits only, with the leading + kept; null when nothing callable is left. */
export function callableNumber(phone: string | null | undefined): string | null {
  const clean = String(phone || '').replace(/[^\d+]/g, '');
  return clean.replace(/\D/g, '').length >= 6 ? clean : null;
}

/** tel: href for a number that may come without its +. */
export function dialHref(phone: string): string {
  const clean = String(phone || '').replace(/[^\d+]/g, '');
  // 10+ digit numbers without + are stored with their country code (inbox / follow-up lists).
  if (!clean.startsWith('+') && clean.length > 10) return telHref(`+${clean}`);
  return telHref(clean);
}

export function useDial() {
  const flags = useAgentFlags();
  const assist = flags.on && flags.callAssist;

  /** Open CallAssist for a dial that is happening now (the anchor's own href dials). */
  const track = useCallback(
    (target: DialTarget) => {
      if (!assist || !target.leadId) return;
      openCallAssist({ ...target, dialed: true });
    },
    [assist],
  );

  /** Imperative dial from a button: navigates to tel: in the same tap, then opens CallAssist. */
  const dial = useCallback(
    (target: DialTarget) => {
      const n = callableNumber(target.phone);
      if (!n) return;
      try {
        window.location.href = dialHref(n);
      } catch {
        /* no handler for tel: — CallAssist still shows the number to copy */
      }
      track(target);
    },
    [track],
  );

  /** Props for a Mantine `component="a"` call button: the href dials, onClick opens CallAssist. */
  const telProps = useCallback(
    (target: DialTarget) => {
      const n = callableNumber(target.phone);
      return {
        component: 'a' as const,
        href: n ? dialHref(n) : undefined,
        onClick: (e: MouseEvent) => {
          e.stopPropagation();
          if (n) track(target);
        },
      };
    },
    [track],
  );

  return { dial, track, telProps, assist };
}
