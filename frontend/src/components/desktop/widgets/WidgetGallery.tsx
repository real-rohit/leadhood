'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ActionIcon, TextInput } from '@mantine/core';
import { IconPlus, IconSearch, IconX } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { SIZE_CELLS, type WidgetDef, type WidgetKind, type WidgetSize } from './types';
import { WidgetCard } from './WidgetCard';
import { DRAG_MIME, galleryDrag } from './drag';
import { SHEET_SPRING, useSpring } from './motion';
import { span } from './grid';
import classes from './widgets.module.css';

/** Preview cell (px): the desktop grid's square unit and gutter, a little smaller. */
const CELL = 66;
/** Previews render at a real desktop unit and are scaled down, so the content is laid out as on the desktop. */
const REAL = 94;
const px = (n: number) => span(n, CELL);

const SIZE_LABEL: Record<WidgetSize, AppKey> = {
  small: 'webDesktopWidgets.menu.small',
  medium: 'webDesktopWidgets.menu.medium',
  large: 'webDesktopWidgets.menu.large',
  xlarge: 'webDesktopWidgets.menu.xlarge',
};

/** macOS Sonoma-style "Add widget" sheet: list on the left, live previews per size on the right. */
export function WidgetGallery({
  opened,
  onClose,
  widgets,
  onAdd,
  placed,
}: {
  opened: boolean;
  onClose: () => void;
  /** Only the widgets this member may see. */
  widgets: WidgetDef[];
  onAdd: (kind: WidgetKind, size: WidgetSize, settings?: Record<string, string>) => void;
  /** Single-instance widgets already on the desktop (kind, or custom:<id>): adding one again changes its size. */
  placed?: ReadonlySet<string>;
}) {
  const { t } = useT();
  const spring = useSpring(SHEET_SPRING);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const keyOf = (w: WidgetDef) => w.galleryKey ?? w.kind;
  const titleOf = (w: WidgetDef) => w.label ?? t(w.title);
  const blurbOf = (w: WidgetDef) => w.blurbText?.trim() || t(w.blurb);
  /** What it shows and what a click does (every kind has one). */
  const aboutOf = (w: WidgetDef) => (w.about ? t(w.about) : '');
  const [dragging, setDragging] = useState(false);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? widgets.filter((w) => `${w.label ?? t(w.title)} ${w.blurbText ?? t(w.blurb)} ${w.about ? t(w.about) : ''}`.toLowerCase().includes(q)) : widgets;
  }, [query, widgets, t]);
  const current = shown.find((w) => (w.galleryKey ?? w.kind) === active) ?? shown[0];

  useEffect(() => {
    if (!opened) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [opened, onClose]);

  useEffect(() => {
    if (!opened) setDragging(false);
  }, [opened]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {opened && (
        <>
          <motion.div
            key="scrim"
            className={classes.sheetScrim}
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: dragging ? 0 : 1 }}
            exit={{ opacity: 0 }}
            style={{ pointerEvents: dragging ? 'none' : 'auto' }}
          />
          <motion.div
            key="sheet"
            role="dialog"
            aria-modal="true"
            aria-label={t('webDesktopWidgets.gallery.title')}
            className={classes.sheet}
            data-testid="widget-gallery"
            initial={{ y: '100%' }}
            animate={{ y: dragging ? '92%' : 0, opacity: dragging ? 0.35 : 1 }}
            exit={{ y: '100%' }}
            transition={spring}
            // While a widget is being dragged the sheet steps aside so the desktop can take the drop.
            style={{ pointerEvents: dragging ? 'none' : 'auto' }}
          >
            <div className={classes.sheetHead}>
              <div className={classes.sheetTitle}>{t('webDesktopWidgets.gallery.title')}</div>
              <TextInput
                size="md"
                radius="xl"
                leftSection={<IconSearch size={16} />}
                placeholder={t('webDesktopWidgets.gallery.search')}
                aria-label={t('webDesktopWidgets.gallery.search')}
                value={query}
                onChange={(e) => setQuery(e.currentTarget.value)}
                style={{ width: 240, maxWidth: '45vw' }}
              />
              <ActionIcon size="lg" radius="xl" variant="light" color="gray" onClick={onClose} aria-label={t('webDesktopWidgets.gallery.close')}>
                <IconX size={18} />
              </ActionIcon>
            </div>
            <div className={classes.sheetHint}>{t('webDesktopWidgets.gallery.hint')}</div>
            <div className={classes.sheetBody}>
              <nav className={classes.sheetSide}>
                {shown.map((w) => {
                  const Icon = w.icon;
                  return (
                    <button
                      key={keyOf(w)}
                      type="button"
                      className={`${classes.sideItem} ${current && keyOf(current) === keyOf(w) ? classes.sideItemActive : ''}`}
                      onClick={() => setActive(keyOf(w))}
                      data-gallery-kind={keyOf(w)}
                      data-placed={placed?.has(keyOf(w)) ? 'true' : 'false'}
                    >
                      <span className={classes.chip} style={{ background: w.accent }}>
                        <Icon size={17} stroke={2.2} />
                      </span>
                      {titleOf(w)}
                    </button>
                  );
                })}
                {shown.length === 0 && <div className={classes.sub}>{t('webDesktopWidgets.gallery.none')}</div>}
              </nav>
              <div className={classes.sheetMain}>
                {current && (
                  <>
                    <div className={classes.previewHead}>{titleOf(current)}</div>
                    <div className={classes.previewBlurb}>{blurbOf(current)}</div>
                    {aboutOf(current) ? (
                      <div className={classes.previewAbout} data-testid="gallery-about">
                        {aboutOf(current)}
                      </div>
                    ) : null}
                    {placed?.has(keyOf(current)) ? (
                      <div className={classes.previewBlurb} data-testid="gallery-placed-note">
                        {t('webDesktopWidgets.gallery.placed')}
                      </div>
                    ) : null}
                    <div className={classes.previews}>
                      {current.sizes.map((size) => {
                        const { w, h } = SIZE_CELLS[size];
                        return (
                          <div key={size} className={classes.previewWrap}>
                            <button
                              type="button"
                              draggable
                              className={classes.preview}
                              style={{ width: px(w), height: px(h) }}
                              data-testid={`gallery-${keyOf(current)}-${size}`}
                              aria-label={`${t('webDesktopWidgets.edit.add')}: ${titleOf(current)}`}
                              onClick={() => onAdd(current.kind, size, current.presetSettings)}
                              onDragStart={(e) => {
                                galleryDrag.current = { kind: current.kind, size, settings: current.presetSettings };
                                e.dataTransfer.setData(DRAG_MIME, `${current.kind}:${size}`);
                                e.dataTransfer.setData('text/plain', '');
                                e.dataTransfer.effectAllowed = 'copy';
                                // Step aside on the next frame (hiding the source now would cancel the drag).
                                requestAnimationFrame(() => setDragging(true));
                              }}
                              onDragEnd={() => {
                                galleryDrag.current = null;
                                setDragging(false);
                              }}
                            >
                              <span className={classes.addBadge} aria-hidden>
                                <IconPlus size={14} stroke={3} />
                              </span>
                              <div
                                className={classes.previewInner}
                                style={{ width: span(w, REAL), height: span(h, REAL), transform: `scale(${px(w) / span(w, REAL)}, ${px(h) / span(h, REAL)})`, transformOrigin: 'top left' }}
                              >
                                <WidgetCard def={current} size={size} settings={current.presetSettings ?? {}} onSettings={() => undefined} preview />
                              </div>
                            </button>
                            <span className={classes.previewLabel}>
                              {t(SIZE_LABEL[size])}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}
