'use client';

import { useMemo } from 'react';
import { IconLayoutGrid } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { DashboardIcon } from '@/components/custom-dashboards/icons';
import { colorVar, useGalleryWidgets, type CustomWidget } from '@/components/custom-widgets/api';
import { WidgetFrame } from '@/components/custom-widgets/WidgetFrame';
import { Empty } from '../primitives';
import type { PlacedWidget, WidgetDef, WidgetProps } from '../types';
import { Loadable } from './shared';

/**
 * A Widget Studio widget on the desktop (or a desk, or the gallery): its own page, live, at this
 * size. It takes the pointer (buttons inside work); in the gallery and in edit mode it does not.
 */
export function CustomWidgetBody({ size, settings, preview }: WidgetProps) {
  const { t } = useT();
  const q = useGalleryWidgets();
  const w = q.data?.widgets.find((x) => x.id === settings.widgetId);
  return (
    <Loadable loading={q.isLoading} error={q.isError} retry={() => void q.refetch()}>
      {!w ? (
        <Empty icon={<IconLayoutGrid size={22} />} tone="neutral" text={t('webWidgetStudio.widget.gone')} />
      ) : (
        <WidgetFrame widgetId={w.id} html={w.html} color={w.color} size={w.sizes.includes(size) ? size : w.defaultSize} inert={preview} title={w.name} />
      )}
    </Loadable>
  );
}

/** The registry entry for one custom widget (name, icon, colour and sizes are its own). */
export function customDef(base: WidgetDef, w: Pick<CustomWidget, 'id' | 'name' | 'icon' | 'color' | 'sizes' | 'defaultSize' | 'description'>): WidgetDef {
  const Icon = ({ size = 13, stroke = 2.2 }: { size?: number; stroke?: number }) => <DashboardIcon name={w.icon} size={size} stroke={stroke} />;
  return {
    ...base,
    label: w.name,
    blurbText: w.description?.trim() || undefined,
    galleryKey: `custom:${w.id}`,
    presetSettings: { widgetId: w.id },
    sizes: w.sizes.length ? w.sizes : base.sizes,
    defaultSize: w.defaultSize,
    accent: colorVar(w.color),
    icon: Icon,
  };
}

/**
 * Every published custom widget this member may add, as registry entries, and the entry for a
 * placed one (by settings.widgetId; the generic entry while the list loads).
 */
export function useCustomWidgetDefs(base: WidgetDef, enabled = true) {
  const q = useGalleryWidgets(enabled);
  return useMemo(() => {
    const list = q.data?.widgets ?? [];
    const defs = list.map((w) => customDef(base, w));
    const byId = new Map(defs.map((d) => [d.presetSettings!.widgetId, d]));
    const defFor = (it: Pick<PlacedWidget, 'settings'>) => byId.get(it.settings?.widgetId ?? '') ?? base;
    return { defs, defFor, has: (id: string | undefined) => !!id && byId.has(id), loading: q.isLoading };
  }, [q.data, q.isLoading, base]);
}
