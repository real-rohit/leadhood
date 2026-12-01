import type { PointerEvent } from 'react';

/**
 * Date / datetime fields should open the OS picker, not the software keyboard.
 * On phones the keyboard resizes the viewport and the picker/popover keeps
 * reopening.
 */
function openNativePickerOnTouch(e: PointerEvent<HTMLInputElement>) {
  if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
  const el = e.currentTarget;
  if (typeof el.showPicker !== 'function') return;
  e.preventDefault();
  try {
    el.showPicker();
  } catch {
    el.focus();
  }
}

const SHARED = {
  inputMode: 'none' as const,
  autoComplete: 'off',
  enterKeyHint: 'done' as const,
  onPointerDown: openNativePickerOnTouch,
};

export function nativeDateProps(type: 'date' | 'datetime-local') {
  return { type, ...SHARED };
}

export const TIME_PICKER_NO_KEYBOARD = {
  withDropdown: true as const,
  hoursInputProps: { inputMode: 'none' as const, readOnly: true },
  minutesInputProps: { inputMode: 'none' as const, readOnly: true },
  secondsInputProps: { inputMode: 'none' as const, readOnly: true },
};
