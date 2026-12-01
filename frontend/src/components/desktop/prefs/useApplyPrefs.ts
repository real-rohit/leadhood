'use client';

/**
 * Puts the member's display choices on the page while Desktop mode is open: Animations (motion
 * level), Text size (root font size), the minimise effect, and the attributes customize.css reads
 * (density, dock position / size / auto-hide, accent). Undone when the Desktop unmounts, so the
 * classic app looks as before.
 */
import { useEffect, type RefObject } from 'react';
import { applyMotionSetting } from '@/components/assistant/motion';
import { applyTextSize } from '../menubar/prefs';
import { setMinimizeEffectLocal } from '../window-fx/profile';
import { usePrefsStore } from './sync';

export function useApplyPrefs(deskRef: RefObject<HTMLElement | null>) {
  const display = usePrefsStore((s) => s.effective.display);
  const dock = usePrefsStore((s) => s.effective.dock);
  const accent = usePrefsStore((s) => s.effective.look?.accent);

  useEffect(() => {
    if (display?.motion) applyMotionSetting(display.motion);
    applyTextSize(display?.textSize ?? 100);
    if (display?.windowFx) setMinimizeEffectLocal(display.windowFx);
  }, [display?.motion, display?.textSize, display?.windowFx]);

  useEffect(() => () => applyTextSize(100), []);

  useEffect(() => {
    const el = deskRef.current;
    if (!el) return;
    const put = (k: string, v: string | undefined) => {
      if (v) el.dataset[k] = v;
      else delete el.dataset[k];
    };
    put('density', display?.density && display.density !== 'comfortable' ? display.density : undefined);
    put('dockPos', dock?.position && dock.position !== 'bottom' ? dock.position : undefined);
    put('dockSize', dock?.size && dock.size !== 'medium' ? dock.size : undefined);
    put('dockAutohide', dock?.autoHide ? 'true' : undefined);
    put('accentChoice', accent && accent !== 'auto' ? accent : undefined);
  }, [deskRef, display?.density, dock?.position, dock?.size, dock?.autoHide, accent]);
}
