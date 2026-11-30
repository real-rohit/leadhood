'use client';

import '@/app/marketing-sections/app-popup.css';
import { useCallback, useEffect, useState } from 'react';
import { IconBrandGooglePlay, IconX } from '@tabler/icons-react';
import { QRCodeSVG } from 'qrcode.react';
import { APP_POPUP_DELAY_MS, APP_POPUP_STORAGE_KEY, APP_STORE_URL, PLAY_STORE_URL, SHOW_APP_POPUP } from '../config';
import { useMkt } from '../context';
import { useMediaQuery } from '../hooks';
import { Button, Wordmark } from '../primitives';

/*
 * U2 · AppDownloadPopup: a small card on desktop that offers the Android app by QR code.
 * It opens once the visitor reaches the FAQ or footer (a short delay on other pages),
 * closes with ×, Esc or a store button, and stays closed for
 * the rest of the tab session. Desktop only: the CSS hides it below 1024px and on touch screens,
 * and the timer waits for that same query. It is not rendered on the server.
 */

const DESKTOP = '(min-width: 1024px) and (hover: hover) and (pointer: fine)';

function wasDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(APP_POPUP_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberDismissed(): void {
  try {
    window.sessionStorage.setItem(APP_POPUP_STORAGE_KEY, '1');
  } catch {
    /* storage can be blocked; the card then simply reopens on the next page */
  }
}

export default function AppDownloadPopup() {
  const { t, houseLights } = useMkt();
  const desktop = useMediaQuery(DESKTOP);
  const [open, setOpen] = useState(false);

  // Opens near the end of the page (FAQ or footer), so it never covers the cost and
  // Superpowers sections. Pages without those sections fall back to the short timer.
  useEffect(() => {
    if (!SHOW_APP_POPUP || !desktop || wasDismissed()) return;
    const targets = ['#faq', '.mkt-foot']
      .map((sel) => document.querySelector(sel))
      .filter((el): el is Element => el !== null);
    if (targets.length === 0 || typeof IntersectionObserver === 'undefined') {
      const id = window.setTimeout(() => setOpen(true), APP_POPUP_DELAY_MS);
      return () => window.clearTimeout(id);
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setOpen(true);
        io.disconnect();
      }
    });
    targets.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [desktop]);

  const close = useCallback(() => {
    rememberDismissed();
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!SHOW_APP_POPUP || !open || houseLights) return null;

  return (
    <aside className="mkt-glow mkt-glow--featured mkt-appdl" aria-label={t('appPopupTitle')}>
      <div className="mkt-appdl-head">
        <Wordmark size="sm" withMark />
        <button type="button" className="mkt-appdl-close" onClick={close} aria-label={t('appPopupClose')}>
          <IconX size={16} aria-hidden="true" />
        </button>
      </div>

      <p className="mkt-appdl-eyebrow">{t('appPopupEyebrow')}</p>
      <h2 className="mkt-appdl-title">{t('appPopupTitle')}</h2>

      <div className="mkt-appdl-main">
        <p className="mkt-appdl-body">{t('appPopupBody')}</p>
        <figure className="mkt-appdl-qr-wrap">
          <div className="mkt-appdl-qr">
            <QRCodeSVG
              value={PLAY_STORE_URL}
              size={120}
              level="M"
              includeMargin
              title={t('appPopupPlay')}
              className="mkt-appdl-qr-svg"
            />
          </div>
          <figcaption className="mkt-appdl-caption">{t('appPopupScan')}</figcaption>
        </figure>
      </div>

      <div className="mkt-appdl-cta">
        <Button
          variant="primary"
          size="md"
          href={PLAY_STORE_URL}
          block
          onClick={close}
          icon={<IconBrandGooglePlay size={18} aria-hidden="true" />}
        >
          {t('appPopupPlay')}
        </Button>
        {APP_STORE_URL ? (
          <Button variant="secondary" size="md" href={APP_STORE_URL} block onClick={close}>
            {t('appPopupAppStore')}
          </Button>
        ) : null}
      </div>
    </aside>
  );
}
