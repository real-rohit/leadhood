'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { DashboardFrame } from '@/components/custom-dashboards/DashboardFrame';
import type { WidgetSize } from '@/components/desktop/widgets/types';
import { colorVar } from './api';
import { buildWidgetSrcDoc, readWidgetTheme } from './runtime';

/**
 * One custom widget, live: its page in the dashboard sandbox, calling the API as the viewer
 * through `/custom-widgets/:id/tools/:name`. The theme is read from where the frame sits (the
 * desktop glass, a desk, the studio preview), and read again when the colour scheme changes.
 */
export function WidgetFrame({
  widgetId,
  html,
  color,
  size,
  canManage = false,
  inert = false,
  reloadKey = 0,
  title,
  style,
  onClip,
}: {
  widgetId: string;
  html: string;
  color: string;
  size: WidgetSize;
  canManage?: boolean;
  /** Takes no pointer (gallery previews, edit mode). */
  inert?: boolean;
  reloadKey?: number;
  title?: string;
  style?: CSSProperties;
  /** Cut-off text the page reported (count 0 = all fits), for Widget Studio. */
  onClip?: (count: number, samples: string[]) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    const read = () => setTheme(readWidgetTheme(box.current, colorVar(color)));
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mantine-color-scheme', 'data-desktop-look', 'class', 'style'] });
    return () => mo.disconnect();
  }, [color]);

  const clipRef = useRef(onClip);
  useEffect(() => {
    clipRef.current = onClip;
  });
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const frame = box.current?.querySelector('iframe');
      const d = e.data as { __vqclip?: number; count?: number; samples?: string[] } | null;
      if (!frame || e.source !== frame.contentWindow || !d || d.__vqclip !== 1) return;
      clipRef.current?.(Number(d.count) || 0, Array.isArray(d.samples) ? d.samples.map(String) : []);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const themeKey = theme ? JSON.stringify(theme) : '';
  const srcDoc = useMemo(
    () => (theme ? buildWidgetSrcDoc(html, { size, theme }) : ''),
    // themeKey stands for theme (a fresh object on every read).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [html, size, themeKey],
  );

  return (
    <div ref={box} data-testid="custom-widget-frame" data-size={size} style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0, pointerEvents: inert ? 'none' : undefined, ...style }}>
      {srcDoc ? (
        <DashboardFrame
          dashboardId={widgetId}
          apiBase={`/custom-widgets/${widgetId}`}
          html={html}
          srcDoc={srcDoc}
          canManage={canManage}
          reloadKey={reloadKey}
          frameTitle={title}
        />
      ) : null}
    </div>
  );
}
