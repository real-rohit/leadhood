'use client';

import { ThemeIcon } from '@mantine/core';
import { IconBell, IconChartBar, IconClipboardList, IconHeadset, IconRobot, IconSearch, IconShieldCheck, IconStar } from '@tabler/icons-react';
import type { EmployeeAvatar as Avatar } from '@/services/ai-employees.service';
import { AgentFace, type FaceMood } from '@/components/desktop/face/AgentFace';
import { characterOf, type EmployeeCharacter } from '@/components/desktop/face/character';

export const EMPLOYEE_ICON_MAP = {
  robot: IconRobot,
  headset: IconHeadset,
  clipboard: IconClipboardList,
  shield: IconShieldCheck,
  chart: IconChartBar,
  bell: IconBell,
  search: IconSearch,
  star: IconStar,
} as const;

/** Theme colour names an avatar may use (design tokens; never a literal). */
export const EMPLOYEE_COLOR_NAMES = ['primary', 'accent', 'success', 'warning', 'info', 'danger', 'neutral'] as const;

type FaceSource = { id: string; name: string; title?: string | null; job?: string | null; character?: EmployeeCharacter | null };

/**
 * An AI employee's face. With `employee` it is their living face (eyes, trait and glow from their
 * character, desktop/face/AgentFace); otherwise one icon on a token colour.
 */
export function EmployeeAvatar({
  avatar,
  size = 36,
  paused = false,
  employee,
  mood,
}: {
  avatar: Avatar;
  size?: number;
  paused?: boolean;
  employee?: FaceSource | null;
  mood?: FaceMood;
}) {
  if (employee) {
    const ch = characterOf(employee);
    return (
      <span data-testid="employee-avatar-face" data-mood={paused ? 'sleep' : mood ?? 'idle'} style={{ display: 'inline-flex', flex: 'none' }}>
        <AgentFace mood={paused ? 'sleep' : mood ?? 'idle'} hue={ch.face.hue} eyes={ch.face.eyes} trait={ch.face.trait} size={size} disc who={employee.id} />
      </span>
    );
  }
  const Icon = EMPLOYEE_ICON_MAP[avatar.icon as keyof typeof EMPLOYEE_ICON_MAP] ?? IconRobot;
  const color = (EMPLOYEE_COLOR_NAMES as readonly string[]).includes(avatar.color) ? avatar.color : 'primary';
  return (
    <ThemeIcon variant="light" color={paused ? 'neutral' : color} radius="xl" size={size} aria-hidden>
      <Icon size={Math.round(size * 0.55)} stroke={1.6} />
    </ThemeIcon>
  );
}

/** How a message reads, for the face next to it: a win, a problem, or plain. */
export function moodOfText(text: string | null | undefined): FaceMood {
  const s = (text || '').toLowerCase();
  if (/(won|converted|closed the deal|confirmed|order placed|payment received|great news|done!|completed all|🎉|badhai|ho gaya)/.test(s)) return 'success';
  if (/(problem|failed|could not|couldn't|blocked|overdue|late|stuck|error|refused|issue|urgent|nahi ho)/.test(s)) return 'alert';
  return 'speaking';
}
