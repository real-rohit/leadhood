'use client';

/**
 * The agent's composer: a glass pill (56 px on the desktop, 48 px in the dock popover), a
 * placeholder that cycles through example asks, and one trailing button that morphs between
 * Mic (empty), Send (text) and Stop (an answer or a cursor run in progress).
 */
import { forwardRef, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { IconArrowUp, IconMicrophone, IconPlayerStopFilled } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { desktopMotion, motion as tokens } from '@/theme/tokens.generated';
import { useMotionOk } from '@/components/assistant/motion';
import { orbSignal } from './orbSignal';
import { useMic } from './useMic';
import { useLiquidLens } from '../glass/liquidLens';

/** How long each example ask stays in the placeholder (ms). */
const CYCLE_MS = 3600;

type Props = {
  value: string;
  onChange: (v: string) => void;
  onSubmit: (v: string) => void;
  /** An answer is streaming or the cursor runs: the button becomes Stop. */
  busy: boolean;
  onStop: () => void;
  examples: string[];
  size?: 'hero' | 'compact';
  onFocusChange?: (focused: boolean) => void;
  onListeningChange?: (on: boolean) => void;
  /** Hold Space (outside a text field) to talk; release to send. The live words fill the field. */
  pushToTalk?: boolean;
};

export const AgentComposer = forwardRef<HTMLInputElement, Props>(function AgentComposer(
  { value, onChange, onSubmit, busy, onStop, examples, size = 'hero', onFocusChange, onListeningChange, pushToTalk = false },
  ref,
) {
  const { t } = useT();
  const motionOk = useMotionOk();
  const [focused, setFocused] = useState(false);
  const [i, setI] = useState(0);
  const shellRef = useRef<HTMLFormElement>(null);
  useLiquidLens('composer', shellRef);
  const mic = useMic((text, final) => {
    onChange(text);
    if (final && text.trim()) onSubmit(text);
  });

  useEffect(() => onListeningChange?.(mic.listening), [mic.listening, onListeningChange]);
  const { start: micStart, stop: micStop, supported: micOk } = mic;

  // Push to talk: hold Space anywhere on the desktop (not while typing in a field or a dialog).
  useEffect(() => {
    if (!pushToTalk || !micOk) return;
    const editable = (el: EventTarget | null) => {
      const n = el as HTMLElement | null;
      return !!n && (n.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(n.tagName) || !!n.closest?.('[role="dialog"]'));
    };
    let held = false;
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || editable(e.target)) return;
      e.preventDefault();
      held = true;
      void micStart();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !held) return;
      held = false;
      e.preventDefault();
      micStop();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [pushToTalk, micOk, micStart, micStop]);

  const empty = !value;
  const cycling = empty && !mic.listening && examples.length > 1;
  useEffect(() => {
    if (!cycling) return;
    const id = window.setInterval(() => setI((n) => (n + 1) % examples.length), CYCLE_MS);
    return () => window.clearInterval(id);
  }, [cycling, examples.length]);

  const mode: 'stop' | 'send' | 'mic' = busy ? 'stop' : value.trim() || !mic.supported ? 'send' : 'mic';
  const placeholder = mic.listening ? t('webDesktop.agent.listening') : examples[i % examples.length] ?? '';

  const press = () => {
    if (mode === 'stop') onStop();
    else if (mode === 'send') onSubmit(value);
    else if (mic.listening) mic.stop();
    else void mic.start();
  };

  const label =
    mode === 'stop' ? t('webDesktop.agent.stopAnswer') : mode === 'send' ? t('webDesktop.agent.send') : mic.listening ? t('webDesktop.agent.micStop') : t('webDesktop.agent.mic');

  return (
    <form
      ref={shellRef}
      className="vq-composer2"
      data-size={size}
      data-focus={focused || undefined}
      data-listening={mic.listening || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSubmit(value);
      }}
    >
      <div className="vq-composer2__field">
        <input
          ref={ref}
          value={value}
          onChange={(e) => {
            onChange(e.currentTarget.value);
            orbSignal.pulse(0.22);
          }}
          onFocus={() => {
            setFocused(true);
            onFocusChange?.(true);
          }}
          onBlur={() => {
            setFocused(false);
            onFocusChange?.(false);
          }}
          aria-label={t('webDesktop.agent.placeholder')}
          data-testid="agent-input"
        />
        {empty ? (
          <span className="vq-composer2__ph" aria-hidden>
            {/* One layer at a time (critique r2 #5): the old hint fades out and unmounts before the
                next fades in; opacity only, no slide, so two hints never overlap. */}
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={placeholder}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: motionOk ? tokens.duration.effects / 1000 : 0 }}
              >
                {placeholder}
              </motion.span>
            </AnimatePresence>
          </span>
        ) : null}
      </div>
      <motion.button
        type="button"
        className="vq-composer2__btn"
        data-mode={mode}
        data-on={mic.listening || undefined}
        onClick={press}
        aria-label={label}
        title={label}
        disabled={mode === 'send' && !value.trim()}
        whileTap={{ scale: 0.88 }}
        transition={{ type: 'spring', ...desktopMotion.spring.press }}
        data-testid="agent-send"
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={mode}
            className="vq-composer2__icon"
            initial={{ opacity: 0, scale: 0.4, rotate: -45 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={{ opacity: 0, scale: 0.4, rotate: 45 }}
            transition={{ type: 'spring', ...desktopMotion.spring.snappy }}
          >
            {mode === 'stop' ? <IconPlayerStopFilled size={14} /> : mode === 'send' ? <IconArrowUp size={19} stroke={2.4} /> : <IconMicrophone size={19} stroke={2} />}
          </motion.span>
        </AnimatePresence>
      </motion.button>
    </form>
  );
});
