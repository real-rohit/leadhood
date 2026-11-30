'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Box, Button } from '@mantine/core';
import { IconMessageCircleBolt } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { AgentInline, useStudioAgentAsk } from './AskAgent';
import type { StudioAgentFocus } from './studio-agent.types';
import classes from './studio-agent.module.css';

const FIELD = 'input:not([type=hidden]):not([type=file]),textarea,select,[role="combobox"],[role="slider"],[role="switch"],[role="radiogroup"]';

/** What the person sees as the field's name: its label, aria-label or placeholder. */
function fieldLabel(el: HTMLElement): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return aria;
  const id = el.id;
  if (id) {
    const lab = el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (lab?.textContent?.trim()) return lab.textContent.trim();
  }
  const wrap = el.closest('.mantine-InputWrapper-root, .mantine-Switch-root, .mantine-Checkbox-root, fieldset');
  const lab = wrap?.querySelector('label, legend, .mantine-InputWrapper-label');
  if (lab?.textContent?.trim()) return lab.textContent.trim();
  return (el as HTMLInputElement).placeholder?.trim() || '';
}

function fieldValue(el: HTMLElement): string | undefined {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked ? 'on' : 'off';
    return el.value || undefined;
  }
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return el.value || undefined;
  return el.getAttribute('aria-valuetext') ?? el.getAttribute('aria-valuenow') ?? undefined;
}

/** Puts a value into a field the way typing would (React sees an input event). */
function fillField(el: HTMLElement, value: string | number | boolean) {
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    if (el.checked !== Boolean(value)) el.click();
    return;
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    const proto = Object.getPrototypeOf(el) as object;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter?.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/**
 * Every form field in the manual steps gets "Tell <agent>": when a field gets focus, a small pill
 * sits on its top-right corner; pressing it opens the scoped chat on that field. Typing in the
 * field still works (the fallback). Nothing changes until the person sends.
 */
export function FieldAgentAssist({ stepKey, children }: { stepKey: string; children: ReactNode }) {
  const { t } = useT();
  const ctx = useStudioAgentAsk();
  const rootRef = useRef<HTMLDivElement>(null);
  const [field, setField] = useState<{ el: HTMLElement; focus: StudioAgentFocus; top: number; right: number } | null>(null);
  const [opened, setOpened] = useState(false);

  const place = useCallback((el: HTMLElement) => {
    const root = rootRef.current;
    if (!root) return null;
    const r = el.getBoundingClientRect();
    const box = root.getBoundingClientRect();
    return { top: r.top - box.top, right: Math.max(0, box.right - r.right) };
  }, []);

  const onFocusIn = (e: React.FocusEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-agent-pill]')) return;
    const el = target.closest<HTMLElement>(FIELD);
    if (!el || (el as HTMLInputElement).readOnly) return;
    const label = fieldLabel(el) || t('webStudioAgent.inline.thisField');
    const key = (el as HTMLInputElement).name || el.id || label;
    const pos = place(el);
    if (!pos) return;
    if (field?.el !== el) setOpened(false);
    setField({ el, focus: { type: 'field', id: `${stepKey}:${key}`.slice(0, 120), field: key.slice(0, 80), label, value: fieldValue(el)?.slice(0, 300) }, ...pos });
  };

  // Follow the field when the layout moves; drop the pill when the field goes away.
  useEffect(() => {
    if (!field) return;
    const sync = () => {
      if (!field.el.isConnected) {
        setField(null);
        return;
      }
      const pos = place(field.el);
      if (pos && (pos.top !== field.top || pos.right !== field.right)) setField((f) => (f ? { ...f, ...pos } : f));
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (rootRef.current) ro?.observe(rootRef.current);
    const id = window.setInterval(sync, 800);
    return () => {
      ro?.disconnect();
      window.clearInterval(id);
    };
  }, [field, place]);

  // Clicking somewhere else in the steps (not a field, not the chat) hides the pill.
  useEffect(() => {
    if (!field || opened) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('[data-agent-pill]') || el.closest(FIELD) || el.closest('.mantine-Popover-dropdown, .mantine-Combobox-dropdown')) return;
      setField(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [field, opened]);

  if (!ctx?.enabled) return <>{children}</>;

  return (
    <Box ref={rootRef} pos="relative" onFocusCapture={onFocusIn}>
      {children}
      {field && (
        <Box className={classes.fieldPill} style={{ top: field.top, right: field.right }} data-agent-pill>
          <AgentInline
            focus={field.focus}
            opened={opened}
            onChange={setOpened}
            bare
            onFormFill={(values) => {
              const key = field.focus.field ?? '';
              const v = key in values ? values[key] : Object.keys(values).length === 1 ? Object.values(values)[0] : undefined;
              if (v !== undefined && field.el.isConnected) fillField(field.el, v);
            }}
          >
            <Button
              size="compact-xs"
              radius="xl"
              color="series4"
              leftSection={<IconMessageCircleBolt size={12} />}
              data-agent-trigger
              data-testid="studio-field-agent"
              onMouseDown={(e) => e.preventDefault()}
            >
              {t('webStudioAgent.inline.tell', { name: ctx.persona.name })}
            </Button>
          </AgentInline>
        </Box>
      )}
    </Box>
  );
}
