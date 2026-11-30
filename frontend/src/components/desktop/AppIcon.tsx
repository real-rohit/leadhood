'use client';

import type React from 'react';
import type { AppTone } from './useAppRegistry';

/**
 * A Desktop app icon: a superellipse ("squircle") tile cut by an SVG mask with a blurred squircle
 * shadow under it (a mask would clip a box-shadow). The art inside is the app's 3D icon
 * (`<AppArt>` from ./icons, what every `renderIcon` returns); a plain glyph still renders on a
 * tone gradient as a fallback.
 */
export function AppIcon({
  tone,
  size,
  kind,
  children,
  shake,
}: {
  tone?: AppTone;
  size: number | string;
  kind?: 'agent' | 'launchpad';
  children: React.ReactNode;
  shake?: boolean;
}) {
  return (
    <span className="vq-tile" style={{ width: size, height: size }} aria-hidden>
      <span className="vq-tile__shadow" />
      <span className="vq-icon" data-tone={tone} data-kind={kind} data-shake={shake ? 'true' : undefined}>
        {children}
      </span>
    </span>
  );
}
