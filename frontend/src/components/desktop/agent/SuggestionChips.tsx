'use client';

/** Suggestion chips: equal widths on a grid that wraps evenly (hero), or one scrolling row (popover). */
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { desktopMotion, motion as motionTokens } from '@/theme/tokens.generated';

export type Chip = { label: string; intent?: string; icon?: ReactNode };

export function SuggestionChips({
  chips,
  onPick,
  disabled,
  variant = 'hero',
}: {
  chips: Chip[];
  onPick: (c: Chip) => void;
  disabled?: boolean;
  variant?: 'hero' | 'compact';
}) {
  const step = motionTokens.stagger.step / 1000;
  // In the narrow popover, short chips first pack more per line (any language).
  const list = variant === 'compact' ? [...chips].sort((a, b) => a.label.length - b.label.length) : chips;
  return (
    <div className="vq-chips2" data-variant={variant} role="list">
      {list.map((c, i) => (
        <motion.button
          key={c.label}
          role="listitem"
          type="button"
          className="vq-chip2"
          disabled={disabled}
          onClick={() => onPick(c)}
          initial={{ opacity: 0.9, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          whileTap={{ scale: 0.96 }}
          transition={{ type: 'spring', ...desktopMotion.spring.snappy, delay: Math.min(i, motionTokens.stagger.max) * step }}
        >
          {c.icon ? <span className="vq-chip2__icon" aria-hidden>{c.icon}</span> : null}
          <span className="vq-chip2__label">{c.label}</span>
        </motion.button>
      ))}
    </div>
  );
}
