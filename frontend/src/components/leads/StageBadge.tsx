'use client';

import type { CSSProperties, ReactNode } from 'react';
import { color, mantineColors, palette, type PaletteRamp } from '@/theme/tokens.generated';

const shade6 = (ramp: PaletteRamp) => palette[ramp][6];

const DEFAULT_STAGE_HEX = shade6('denim');

/** Mantine color names (as stored on stages) → the theme's filled tone. */
const MANTINE_COLOR_HEX: Record<string, string> = Object.fromEntries(
  Object.entries(mantineColors).map(([name, ramp]) => [name, ramp[6]]),
);

const STAGE_NAME_HEX: Record<string, string> = {
  new: shade6('denim'),
  contacted: shade6('sea'),
  qualified: shade6('jade'),
  proposal: shade6('rose'),
  negotiation: shade6('ochre'),
  won: shade6('jade'),
  lost: shade6('brick'),
};

export type LeadStageKind = 'open' | 'won' | 'lost' | 'future';

/** Fallback tint by stage `kind` — used when no explicit color / name match exists. */
const STAGE_KIND_HEX: Record<LeadStageKind, string> = {
  open: shade6('denim'),
  won: shade6('jade'),
  lost: shade6('brick'),
  future: palette.stone[5],
};

/* eslint-disable no-restricted-syntax -- keys are legacy colors stored in org data */
/**
 * Stage colors are org data, mostly saved from the old neon picker. Paint
 * those in the warm palette instead, keeping hues apart so neighbouring
 * stages stay tellable apart. The stored value is unchanged.
 */
const LEGACY_STAGE_HEX: Record<string, string> = {
  '#6366f1': palette.navy[5], // indigo
  '#4f46e5': palette.navy[5],
  '#4c6ef5': palette.navy[5],
  '#8b5cf6': shade6('navy'), // violet
  '#7c3aed': shade6('navy'),
  '#7950f2': shade6('navy'),
  '#a855f7': shade6('gold'), // purple
  '#9333ea': shade6('gold'),
  '#be4bdb': shade6('gold'),
  '#d946ef': shade6('terracotta'), // fuchsia
  '#c026d3': shade6('terracotta'),
  '#3b82f6': shade6('denim'), // blue
  '#228be6': shade6('denim'),
  '#2563eb': palette.denim[7],
  '#0ea5e9': palette.denim[5], // sky
  '#06b6d4': shade6('sea'), // cyan
  '#15aabf': shade6('sea'),
  '#10b981': shade6('jade'), // emerald / green / teal
  '#22c55e': shade6('jade'),
  '#40c057': shade6('jade'),
  '#12b886': shade6('jade'),
  '#f59e0b': shade6('ochre'), // amber / yellow
  '#fab005': shade6('ochre'),
  '#eab308': shade6('ochre'),
  '#f97316': shade6('terracotta'), // orange
  '#fd7e14': shade6('terracotta'),
  '#ef4444': shade6('brick'), // red
  '#fa5252': shade6('brick'),
  '#ec4899': shade6('rose'), // pink
  '#e64980': shade6('rose'),
  '#64748b': palette.ink[3], // slate
  '#94a3b8': palette.stone[5],
  '#868e96': palette.stone[6],
};
/* eslint-enable no-restricted-syntax */

function warmLegacyHex(hex: string): string {
  return LEGACY_STAGE_HEX[hex.toLowerCase()] ?? hex;
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Resolve any stored stage color to a paintable hex — never returns null. */
export function resolveStageHex(
  color?: string | null,
  stageName?: string | null,
  stageKind?: LeadStageKind | null,
): string {
  if (color) {
    const trimmed = color.trim();

    if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return warmLegacyHex(trimmed);
    if (/^[0-9a-fA-F]{6}$/.test(trimmed)) return warmLegacyHex(`#${trimmed}`);

    const rgba = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (rgba) return warmLegacyHex(rgbToHex(+rgba[1], +rgba[2], +rgba[3]));

    const named = MANTINE_COLOR_HEX[trimmed.toLowerCase()];
    if (named) return named;
  }

  if (stageName) {
    const byName = STAGE_NAME_HEX[stageName.trim().toLowerCase()];
    if (byName) return byName;
  }

  if (stageKind && STAGE_KIND_HEX[stageKind]) {
    return STAGE_KIND_HEX[stageKind];
  }

  return DEFAULT_STAGE_HEX;
}

function contrastText(hex: string): string {
  const raw = hex.replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  const r = parseInt(full.substring(0, 2), 16);
  const g = parseInt(full.substring(2, 4), 16);
  const b = parseInt(full.substring(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? color.text.primary : color.text.onPrimary;
}

const SIZE_STYLES: Record<string, CSSProperties> = {
  xs: { fontSize: 10, padding: '2px 8px' },
  sm: { fontSize: 11, padding: '3px 10px' },
  md: { fontSize: 12, padding: '4px 12px' },
  lg: { fontSize: 14, padding: '5px 14px' },
  xl: { fontSize: 16, padding: '6px 16px' },
};

export interface LeadStageLike {
  id: string;
  name: string;
  color?: string | null;
}

export function findLeadStage(
  stages: LeadStageLike[],
  stageId?: string | null,
  stageName?: string | null,
): LeadStageLike | undefined {
  if (stageId) {
    const byId = stages.find((s) => s.id === stageId);
    if (byId) return byId;
  }
  if (stageName) {
    const normalized = stageName.toLowerCase();
    return stages.find((s) => s.name?.toLowerCase() === normalized);
  }
  return undefined;
}

export interface StageBadgeProps {
  stageColor?: string | null;
  /** Used as fallback when color is missing or unrecognised */
  stageName?: string | null;
  /** Used as final fallback tint for terminal stages (won/lost/future) when color/name don't resolve */
  stageKind?: LeadStageKind | null;
  variant?: 'filled' | 'light' | 'outline' | 'dot';
  style?: CSSProperties;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  title?: string;
  children?: ReactNode;
}

export function StageBadge({
  stageColor,
  stageName,
  stageKind,
  variant = 'filled',
  style,
  size = 'sm',
  children,
  className,
  title,
}: StageBadgeProps) {
  const hex = resolveStageHex(
    stageColor,
    stageName ?? (typeof children === 'string' ? children : null),
    stageKind,
  );
  const sizeKey = typeof size === 'string' ? size : 'sm';
  const sizeStyle = SIZE_STYLES[sizeKey] ?? SIZE_STYLES.sm;

  if (variant === 'dot') {
    return (
      <span className={className} title={title} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, ...style }}>
        <span
          style={{
            width: 10,
            height: 10,
            borderRadius: '50%',
            backgroundColor: hex,
            flexShrink: 0,
          }}
        />
        <span
          style={{
            ...sizeStyle,
            fontWeight: 600,
            color: 'var(--color-text-primary)',
            textTransform: 'capitalize',
          }}
        >
          {children}
        </span>
      </span>
    );
  }

  const filled = variant === 'filled';
  const light = variant === 'light';

  return (
    <span
      className={className}
      title={title}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 9999,
        fontWeight: 700,
        lineHeight: 1.2,
        textTransform: 'uppercase',
        letterSpacing: '0.02em',
        whiteSpace: 'nowrap',
        maxWidth: '100%',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        ...sizeStyle,
        ...(filled
          ? { backgroundColor: hex, color: contrastText(hex) }
          : light
            ? { backgroundColor: `${hex}22`, color: hex, border: `1px solid ${hex}44` }
            : { color: hex, border: `1px solid ${hex}`, backgroundColor: 'transparent' }),
        ...style,
      }}
    >
      {children}
    </span>
  );
}
