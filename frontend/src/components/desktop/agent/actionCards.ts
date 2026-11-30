'use client';

/**
 * Live action cards: every thing the agent does shows a small card (what, for whom, undo), and a
 * problem reads as the agent explaining it. Plan steps push here (agentChat.executePlan); answers
 * of the server agent push the actions it took (its own history since the ask started).
 */
import { create } from 'zustand';
import { AssistantService as assistantService, type HistoryItem } from '@/services/assistant.service';

export type ActionCard = { id: string; kind: 'done' | 'error'; text: string; who?: string | null; undo?: (() => Promise<void> | void) | null };

type CardsState = { cards: ActionCard[]; push: (c: Omit<ActionCard, 'id'>) => void; drop: (id: string) => void };

let seq = 0;
export const useActionCards = create<CardsState>((set, get) => ({
  cards: [],
  push: (c) => {
    const id = `card-${Date.now()}-${seq++}`;
    set({ cards: [...get().cards, { ...c, id }].slice(-4) });
    if (typeof window !== 'undefined') window.setTimeout(() => get().drop(id), c.kind === 'error' ? 9000 : 7000);
  },
  drop: (id) => set({ cards: get().cards.filter((c) => c.id !== id) }),
}));

export const pushActionCard = (c: Omit<ActionCard, 'id'>) => useActionCards.getState().push(c);

/** Cards for what the server agent did during one ask (its own history since `since`). */
export async function cardsFromHistory(uid: string | undefined, since: number) {
  if (!uid) return;
  try {
    const res = await assistantService.brainHistory(uid, { from: new Date(since - 2000).toISOString(), limit: 10 });
    const items: HistoryItem[] = (res?.items ?? []).filter((it) => it.outcome === 'done' || it.outcome === 'sent');
    for (const it of items.slice(0, 3)) {
      pushActionCard({
        kind: 'done',
        text: it.title,
        who: it.leadName ?? null,
        undo: it.undo?.able ? async () => void (await assistantService.undoHistory(uid, it.id)) : null,
      });
    }
  } catch {
    /* no cards is fine */
  }
}
