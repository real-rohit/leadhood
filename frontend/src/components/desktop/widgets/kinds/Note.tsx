'use client';

import { useEffect, useRef, useState } from 'react';
import { IconLock } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { WidgetProps } from '../types';
import classes from '../widgets.module.css';

/**
 * A sticky note kept with the widget's own settings (localStorage, this member only). Small by
 * default; when it is empty it shows a friendly prompt instead of a blank box.
 */
export function NoteWidget({ size, settings, onSettings, preview }: WidgetProps) {
  const { t } = useT();
  const [text, setText] = useState(settings.text ?? '');
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef({ settings, onSettings });
  useEffect(() => {
    latest.current = { settings, onSettings };
  });

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <>
      <textarea
        className={`${classes.note} no-drag`}
        value={text}
        readOnly={preview}
        tabIndex={preview ? -1 : 0}
        placeholder={t('webDesktopWidgets.note.empty')}
        aria-label={t('webDesktopWidgets.note.title')}
        // Typing and selecting must not start a grid drag.
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const v = e.target.value;
          setText(v);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => latest.current.onSettings({ ...latest.current.settings, text: v }), 400);
        }}
      />
      {!text && size !== 'small' && (
        <div className={classes.noteHint} aria-hidden>
          <IconLock size={12} stroke={2.4} /> {t('webDesktopWidgets.note.blurb')}
        </div>
      )}
    </>
  );
}
