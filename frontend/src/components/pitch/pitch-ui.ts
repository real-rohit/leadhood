import { notifications } from '@mantine/notifications';
import type { PitchStatus } from '@/services/pitch.service';

export const STATUS_COLOR: Record<PitchStatus, string> = { draft: 'gray', live: 'teal', archived: 'dark' };

/** Copies a pitch link; falls back to a prompt where the clipboard is blocked. */
export async function copyPitchLink(url: string, done: string) {
  try {
    await navigator.clipboard.writeText(url);
    notifications.show({ message: done, color: 'teal' });
  } catch {
    window.prompt('', url);
  }
}
