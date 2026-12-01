'use client';

import {
  createElement,
  type AnchorHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { IconArrowRight, IconBrandWhatsapp, IconCheck } from '@tabler/icons-react';
import { cx } from './config';
import { useMkt } from './context';
import { IMG, cropAspect, type ImgDef, type Rect } from './crops';
import { useMergedRefs, useRevealGroup, useSectionLive } from './hooks';

/*
 * Marketing primitives (DESIGN_SPEC §3.8). Class names live in app/marketing.css.
 * Image rule: app-* and mobile-* go through next/image (never quality / priority / preload);
 * crop-*, the poster and the mark are plain <img loading="lazy" decoding="async" width height>.
 */

/** `style` that may carry CSS custom properties (`{ '--i': 2 }`). */
export type StyleVars = CSSProperties & { [k: `--${string}`]: string | number | undefined };

/* ─── Layout ──────────────────────────────────────────────────────────────── */

type SectionProps = {
  id?: string;
  labelledBy?: string;
  ariaLabel?: string;
  tone?: 'default' | 'elevated';
  className?: string;
  children: ReactNode;
  /** Keep it stable (useRef / useCallback): a new ref each render re-attaches the observers. */
  ref?: Ref<HTMLElement>;
} & Omit<HTMLAttributes<HTMLElement>, 'id' | 'className' | 'children' | 'aria-label' | 'aria-labelledby'>;

/**
 * `<section class="mkt-section">` + useSectionLive (data-live → runs `.mkt-loop`s) +
 * useRevealGroup (reveals `[data-reveal]` children).
 * Extra HTML attributes (data-*, style, …) are passed through.
 */
export function Section({ id, labelledBy, ariaLabel, tone = 'default', className, children, ref, ...rest }: SectionProps) {
  const live = useSectionLive<HTMLElement>();
  const revealRef = useRevealGroup<HTMLElement>();
  const merged = useMergedRefs<HTMLElement>(ref, live, revealRef);
  return (
    <section
      {...rest}
      ref={merged}
      id={id}
      aria-labelledby={labelledBy}
      aria-label={ariaLabel}
      className={cx('mkt-section', tone === 'elevated' && 'mkt-section--elevated', className)}
    >
      {children}
    </section>
  );
}

type ContainerProps = { wide?: boolean; className?: string; children: ReactNode } & Omit<
  HTMLAttributes<HTMLDivElement>,
  'className' | 'children'
>;

export function Container({ wide, className, children, ...rest }: ContainerProps) {
  return (
    <div {...rest} className={cx('mkt-container', wide && 'mkt-container--wide', className)}>
      {children}
    </div>
  );
}

/* ─── Type ────────────────────────────────────────────────────────────────── */

type SectionHeaderProps = {
  /** The heading id, `mkt-h-<section id>`. */
  id: string;
  /** Optional; the AI-employee sections use none. */
  kicker?: string;
  title: string;
  lead?: string;
  align?: 'start' | 'center';
  as?: 'h2' | 'h3';
  className?: string;
  /** Rendered after the lead (e.g. a quote). */
  children?: ReactNode;
};

/** Kicker pill (accent dot) → 20px → gradient H2 → 20px → lead (max 58ch). 64px (48 mobile) bottom margin. */
export function SectionHeader({ id, kicker, title, lead, align = 'start', as = 'h2', className, children }: SectionHeaderProps) {
  const H = as;
  return (
    <div className={cx('mkt-sh', align === 'center' && 'mkt-sh--center', className)}>
      {kicker ? (
        <p className="mkt-sh-kicker">
          <span className="mkt-sh-dot" aria-hidden="true" />
          {kicker}
        </p>
      ) : null}
      <H id={id} className="mkt-sh-title mkt-h2 mkt-gradient-text">
        {title}
      </H>
      {lead ? <p className="mkt-sh-lead mkt-lead">{lead}</p> : null}
      {children}
    </div>
  );
}

/** 12px uppercase muted label (`.mkt-kicker`). */
export function Kicker({ children, as = 'p', className }: { children: ReactNode; as?: 'p' | 'span'; className?: string }) {
  const Tag = as;
  return <Tag className={cx('mkt-kicker', className)}>{children}</Tag>;
}

export function VisuallyHidden({ children, as = 'span' }: { children: ReactNode; as?: 'span' | 'p' | 'h2' }) {
  const Tag = as;
  return <Tag className="mkt-sr-only">{children}</Tag>;
}

/* ─── Links & buttons ─────────────────────────────────────────────────────── */

type MktLinkProps = {
  href: string;
  className?: string;
  children: ReactNode;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
} & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick' | 'className' | 'children'>;

/**
 * Href routing used by Button and Pill:
 * - `'#id'`  → `<a href="#id">`; click calls your onClick, then (unless you called
 *   `e.preventDefault()`) prevents the jump and calls `scrollToId(id)`.
 * - `'/x'`   → next/link.
 * - `'http…'` → `<a target="_blank" rel="noopener noreferrer">`.
 * - anything else (mailto:, tel:) → plain `<a>`.
 */
export function MktLink({ href, onClick, children, ...rest }: MktLinkProps) {
  const { scrollToId } = useMkt();
  if (href.startsWith('#')) {
    return (
      <a
        {...rest}
        href={href}
        onClick={(e) => {
          onClick?.(e);
          if (e.defaultPrevented) return;
          e.preventDefault();
          scrollToId(href.slice(1));
        }}
      >
        {children}
      </a>
    );
  }
  if (href.startsWith('/')) {
    return (
      <Link {...rest} href={href} onClick={onClick}>
        {children}
      </Link>
    );
  }
  if (/^https?:/i.test(href)) {
    return (
      <a {...rest} href={href} target="_blank" rel="noopener noreferrer" onClick={onClick}>
        {children}
      </a>
    );
  }
  return (
    <a {...rest} href={href} onClick={onClick}>
      {children}
    </a>
  );
}

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'wa' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg';

type ButtonProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** '/x' → next/link; '#id' → <a> + scrollToId; 'http…' → new tab. Omit for a <button>. */
  href?: string;
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  type?: 'button' | 'submit';
  /** Trailing IconArrowRight 16px (flips in RTL, nudges toward inline-end on hover). */
  arrow?: boolean;
  /** Leading icon. `variant="wa"` gets IconBrandWhatsapp 18px automatically. */
  icon?: ReactNode;
  block?: boolean;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
  'aria-label'?: string;
  id?: string;
};

/** `.mkt-btn .mkt-btn-<variant> .mkt-btn-<size>`. Defaults: primary, md. */
export function Button({
  variant = 'primary',
  size = 'md',
  href,
  onClick,
  type = 'button',
  arrow,
  icon,
  block,
  disabled,
  className,
  children,
  id,
  'aria-label': ariaLabel,
}: ButtonProps) {
  const cls = cx('mkt-btn', `mkt-btn-${variant}`, `mkt-btn-${size}`, block && 'mkt-btn-block', className);
  const lead =
    icon ?? (variant === 'wa' ? <IconBrandWhatsapp size={18} aria-hidden="true" className="mkt-btn-icon" /> : null);
  const inner = (
    <>
      {lead}
      <span className="mkt-btn-label">{children}</span>
      {arrow ? <IconArrowRight size={16} aria-hidden="true" className="mkt-btn-arrow mkt-flip-rtl" /> : null}
    </>
  );
  if (href) {
    return (
      <MktLink href={href} className={cls} id={id} aria-label={ariaLabel} onClick={onClick}>
        {inner}
      </MktLink>
    );
  }
  return (
    <button type={type} className={cls} id={id} aria-label={ariaLabel} onClick={onClick} disabled={disabled}>
      {inner}
    </button>
  );
}

type PillProps = {
  /** Small accent chip at inline-start. */
  tag?: string;
  children: ReactNode;
  /** Renders a <button>. */
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  /** Renders a link (same routing as Button). */
  href?: string;
  className?: string;
} & Omit<HTMLAttributes<HTMLElement>, 'onClick' | 'className' | 'children'>;

/** `.mkt-pill`: a button (onClick), a link (href) or a static span. Extra attributes (aria-current…) pass through. */
export function Pill({ tag, children, onClick, href, className, ...rest }: PillProps) {
  const content = (
    <>
      {tag ? <span className="mkt-pill-tag">{tag}</span> : null}
      {children}
    </>
  );
  if (href) {
    return (
      <MktLink {...rest} href={href} className={cx('mkt-pill mkt-pill--action', className)} onClick={onClick}>
        {content}
      </MktLink>
    );
  }
  if (onClick) {
    return (
      <button {...rest} type="button" className={cx('mkt-pill mkt-pill--action', className)} onClick={onClick}>
        {content}
      </button>
    );
  }
  return (
    <span {...rest} className={cx('mkt-pill', className)}>
      {content}
    </span>
  );
}

/** IconArrowRight with `.mkt-flip-rtl`. */
export function Arrow({ size = 16, className }: { size?: number; className?: string }) {
  return <IconArrowRight size={size} aria-hidden="true" className={cx('mkt-arrow mkt-flip-rtl', className)} />;
}

/** Rows with a leading IconCheck 16px in --mkt-accent-2. Text colour is inherited. */
export function CheckList({ items, className }: { items: string[]; className?: string }) {
  return (
    <ul className={cx('mkt-list mkt-checklist', className)}>
      {items.map((item, i) => (
        <li key={`${i}-${item}`}>
          <IconCheck size={16} stroke={2.25} aria-hidden="true" className="mkt-checklist-icon" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/* ─── Cards & plates ──────────────────────────────────────────────────────── */

type GlowCardProps = {
  as?: 'div' | 'article' | 'li' | 'aside';
  variant?: 'default' | 'featured' | 'plain';
  className?: string;
  children: ReactNode;
  ref?: Ref<HTMLElement>;
} & Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'>;

/**
 * `.mkt-glow`: hairline card frame (the name is historical; there is no glow).
 * `featured` adds the rotating conic border (a `.mkt-loop`); `plain` drops the spotlight.
 */
export function GlowCard({ as = 'div', variant = 'default', className, children, ref, ...rest }: GlowCardProps) {
  return createElement(
    as,
    {
      ...rest,
      ref,
      className: cx(
        'mkt-glow',
        variant === 'featured' && 'mkt-glow--featured mkt-loop',
        variant === 'plain' && 'mkt-glow--plain',
        className,
      ),
    },
    children,
  );
}

type PlateProps = { className?: string; children: ReactNode; ref?: Ref<HTMLDivElement> } & Omit<
  HTMLAttributes<HTMLDivElement>,
  'className' | 'children' | 'dir'
>;

/** Dark `--mkt-stage` plate for every screenshot inside a card. Always `dir="ltr"`. */
export function Plate({ className, children, ref, ...rest }: PlateProps) {
  return (
    <div {...rest} ref={ref} dir="ltr" className={cx('mkt-plate', className)}>
      {children}
    </div>
  );
}

/**
 * Spread on an element inside a `Section` to reveal it on enter: `<li {...reveal(i)}>`.
 * `i` staggers by 60ms. If you also pass `style`, merge: `style={{ ...reveal(i).style, … }}`.
 */
export function reveal(i = 0): { 'data-reveal': ''; style: CSSProperties } {
  return { 'data-reveal': '', style: { '--i': i } as StyleVars };
}

/* ─── Product imagery ─────────────────────────────────────────────────────── */

/** Large app screenshot frame (`.mkt-shot`), next/image lazy. `badge` adds RealBadge at top-right. */
export function Shot({
  img,
  alt,
  sizes,
  className,
  badge,
}: {
  img: ImgDef;
  alt: string;
  sizes: string;
  className?: string;
  badge?: boolean;
}) {
  return (
    <figure className={cx('mkt-shot', className)} dir="ltr" aria-hidden={alt === '' ? true : undefined}>
      <Image src={img.src} width={img.w} height={img.h} alt={alt} sizes={sizes} className="mkt-shot-img" />
      {badge ? <RealBadge className="mkt-shot-badge" /> : null}
    </figure>
  );
}

/** PhoneFrame (`.mkt-phone`): 8px bezel, radius 44/36, screen 900/1949. next/image lazy. */
export function PhoneFrame({
  img,
  alt,
  width,
  sizes,
  className,
}: {
  img: ImgDef;
  alt: string;
  /** Any CSS width, e.g. '280px' or 'min(44vw, 280px)'. */
  width: string;
  sizes: string;
  className?: string;
}) {
  return (
    <div
      className={cx('mkt-phone', className)}
      style={{ '--mkt-phone-w': width } as StyleVars}
      dir="ltr"
      aria-hidden={alt === '' ? true : undefined}
    >
      <div className="mkt-phone-screen">
        <Image src={img.src} width={img.w} height={img.h} alt={alt} sizes={sizes} className="mkt-phone-img" />
      </div>
    </div>
  );
}

/**
 * Shows `rect` (% of the natural image) of `img`, with aspect-ratio (W·rect.w)/(H·rect.h).
 * Plain <img loading="lazy">. `children` (Rings, markers) are laid out in NATURAL-IMAGE %
 * space, so `<Ring rect={RING.x} />` lands on target whatever the crop. alt="" → aria-hidden.
 */
export function Crop({
  img,
  rect,
  alt,
  className,
  children,
}: {
  img: ImgDef;
  rect: Rect;
  alt: string;
  className?: string;
  children?: ReactNode;
}) {
  const vars: StyleVars = {
    '--crop-ar': cropAspect(img, rect),
    '--crop-iw': `${(100 * 100) / rect.w}%`,
    '--crop-ix': `${(-100 * rect.x) / rect.w}%`,
    '--crop-iy': `${(-100 * rect.y) / rect.h}%`,
    '--crop-img-ar': `${img.w} / ${img.h}`,
  };
  return (
    <div className={cx('mkt-crop', className)} style={vars} dir="ltr" aria-hidden={alt === '' ? true : undefined}>
      <img src={img.src} width={img.w} height={img.h} alt={alt} loading="lazy" decoding="async" className="mkt-crop-img" />
      {children ? <div className="mkt-crop-space">{children}</div> : null}
    </div>
  );
}

/**
 * Annotation ring, absolutely positioned by % (`rect` from crops.ts) inside its positioned
 * parent — inside `<Crop>` that is natural-image space. `pulse` runs the 2× pulse each time it
 * turns on. The label follows the locale direction; `placement` is physical (the plane is LTR).
 */
export function Ring({
  rect,
  label,
  pulse,
  placement = 'top',
  className,
}: {
  rect: Rect;
  label?: string;
  pulse?: boolean;
  placement?: 'top' | 'bottom' | 'left' | 'right';
  className?: string;
}) {
  const { isRtl } = useMkt();
  return (
    <span
      className={cx('mkt-ring', pulse && 'mkt-ring--pulse', className)}
      style={{ left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.w}%`, height: `${rect.h}%` }}
      aria-hidden="true"
    >
      {label ? (
        <span className={cx('mkt-ring-label', `mkt-ring-label--${placement}`)} dir={isRtl ? 'rtl' : 'ltr'}>
          {label}
        </span>
      ) : null}
    </span>
  );
}

/** "Real product screens · demo workspace" chip. Same look in every theme. */
export function RealBadge({ className }: { className?: string }) {
  const { t } = useMkt();
  return (
    <span className={cx('mkt-badge-real', className)}>
      <span className="mkt-badge-real-dot" aria-hidden="true" />
      {t('realScreens')}
    </span>
  );
}

/** "Venta" + gold "IQ" (+ the mark). `eager` loads the mark eagerly (nav only). Always LTR. */
export function Wordmark({
  size = 'md',
  withMark = false,
  eager = false,
  className,
}: {
  size?: 'sm' | 'md' | 'lg';
  withMark?: boolean;
  eager?: boolean;
  className?: string;
}) {
  return (
    <span className={cx('mkt-wordmark', `mkt-wordmark--${size}`, className)} dir="ltr">
      {withMark ? (
        <img
          src={IMG.mark.src}
          width={IMG.mark.w}
          height={IMG.mark.h}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          className="mkt-wordmark-mark"
        />
      ) : null}
      <span className="mkt-wordmark-text">
        Venta<span className="mkt-iq">IQ</span>
      </span>
    </span>
  );
}

/* ─── Motion & decor (all aria-hidden, pointer-events: none) ──────────────── */

/**
 * Infinite marquee. Renders the list twice (2nd copy aria-hidden) inside `.mkt-marquee-track`.
 * Runs only while on screen (own data-live), pauses on hover / focus-within, mirrors in RTL,
 * and becomes a static wrapped list under reduced motion. `separator` is appended inside each
 * item (aria-hidden), so the seam spacing stays even.
 */
export function Marquee({
  items,
  durationS = 48,
  label,
  separator,
  className,
}: {
  items: ReactNode[];
  durationS?: number;
  label: string;
  separator?: ReactNode;
  className?: string;
}) {
  const live = useSectionLive<HTMLDivElement>();
  const list = (hidden: boolean) => (
    <ul className="mkt-list mkt-marquee-list" aria-label={hidden ? undefined : label} aria-hidden={hidden || undefined}>
      {items.map((item, i) => (
        <li key={i} className="mkt-marquee-item">
          {item}
          {separator ? (
            <span className="mkt-marquee-sep" aria-hidden="true">
              {separator}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
  return (
    <div ref={live} className={cx('mkt-marquee', className)} style={{ '--mkt-marquee-dur': `${durationS}s` } as StyleVars}>
      <div className="mkt-marquee-track mkt-loop">
        {list(false)}
        {list(true)}
      </div>
    </div>
  );
}

/**
 * Horizon. The root is a 0-height, full-width absolute anchor: set its `top` to where the line
 * (hero / plinth) or the planet's top edge (sunrise) should be. Parts: `.mkt-horizon-line`
 * (hero / plinth); `-planet` (sunrise). A thin token-colored line or arc, no glow.
 */
export function Horizon({ variant, className }: { variant: 'hero' | 'plinth' | 'sunrise'; className?: string }) {
  return (
    <div className={cx('mkt-horizon', `mkt-horizon--${variant}`, className)} aria-hidden="true">
      <div className="mkt-horizon-paint">
        {variant === 'sunrise' ? (
          <span className="mkt-horizon-planet" />
        ) : (
          <>
            <span className="mkt-horizon-line" />
          </>
        )}
      </div>
    </div>
  );
}

