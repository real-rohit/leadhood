'use client';

import React from 'react';
import { IconRobot } from '@tabler/icons-react';
import s from './bcc.module.css';

/** What a bot is doing (shown as a status dot on its avatar). */
export type BotMood = 'idle' | 'thinking' | 'working' | 'talking' | 'waiting' | 'stuck' | 'sleeping';

/** Avatar tints, each mapped to an app token pair in bcc.module.css (light + dark). */
export const CLAY_NAMES = ['terracotta', 'ochre', 'indigo', 'sage', 'rose', 'teal'] as const;
type Tint = (typeof CLAY_NAMES)[number];

const HUE_OF: Record<string, Tint> = {
  primary: 'indigo', blue: 'indigo', violet: 'indigo', grape: 'rose', pink: 'rose', red: 'terracotta',
  orange: 'terracotta', yellow: 'ochre', lime: 'sage', green: 'sage', teal: 'teal', cyan: 'teal',
};

export function clayFor(seed: string | null | undefined): Tint {
  if (seed && (CLAY_NAMES as readonly string[]).includes(seed)) return seed as Tint;
  if (seed && HUE_OF[seed]) return HUE_OF[seed];
  let h = 0;
  for (const c of String(seed || 'x')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return CLAY_NAMES[h % CLAY_NAMES.length];
}

/**
 * A bot's avatar: a tinted square with the bot mark and a status dot (pattern: 21st "Agent Roster"
 * / "Run Status"). Kept under the old name so every caller stays the same.
 */
export function MudFace({ mood = 'idle', hue, size = 40, title }: { mood?: BotMood; hue?: string | null; size?: number; title?: string }) {
  const px = Math.min(Math.max(size, 20), 48);
  return (
    <span
      className={`${s.face} ${s[`tint_${clayFor(hue)}`] ?? ''} ${s[`mood_${mood}`] ?? ''}`}
      style={{ width: px, height: px, borderRadius: Math.round(px / 4) }}
      role="img"
      aria-label={title ?? mood}
      title={title}
    >
      <IconRobot size={Math.round(px * 0.55)} stroke={1.6} aria-hidden />
      <span className={s.faceDot} aria-hidden />
    </span>
  );
}

/** Mood from what the overview says about a bot. */
export function moodOf(e: {
  status: string;
  stopped: boolean;
  liveRun: { status: string } | null;
  stuckTasks: number;
  pendingHolds: number;
  lastRun?: { status: string } | null;
  recentKinds?: string[];
}): BotMood {
  if (e.status !== 'active' || e.stopped) return 'sleeping';
  if (e.liveRun?.status === 'waiting_approval' || e.liveRun?.status === 'waiting_device') return 'waiting';
  if (e.liveRun) {
    if (e.recentKinds?.includes('tool_call')) return 'working';
    if (e.recentKinds?.includes('chat')) return 'talking';
    return 'thinking';
  }
  if (e.stuckTasks > 0 || e.lastRun?.status === 'failed') return 'stuck';
  if (e.pendingHolds > 0) return 'waiting';
  return 'idle';
}
