import type { WidgetKind, WidgetSize } from './types';

/**
 * The widget being dragged out of the gallery. HTML5 drag events can't carry typed data to
 * `dragover` (the payload is only readable on drop), so the gallery parks it here and the grid
 * reads it to size the drop placeholder.
 */
export const galleryDrag: { current: { kind: WidgetKind; size: WidgetSize; settings?: Record<string, string> } | null } = { current: null };

export const DRAG_MIME = 'application/x-vq-widget';
