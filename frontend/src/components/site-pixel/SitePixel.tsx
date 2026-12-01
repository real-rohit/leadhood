'use client';

/**
 * Meta pixel on a hosted page (package M5): asks the server which pixel this page may load (none
 * unless the business switched it on for this kind of page), shows the consent banner when the
 * business asks first, and fires PageView once per page after consent. The banner text is English
 * here and shown in the page's language from the website word files (scripts/i18n/site-text.mjs
 * collects this folder).
 */
import { useEffect, useState, type CSSProperties } from 'react';
import {
  fetchPixelConfig,
  onPixelChange,
  pixelPage,
  setPixelChoice,
  startPixel,
  trackPageView,
  type PixelPageKind,
} from '@/lib/site-pixel';
import { LANDING_TO_APP, isAppLanguage, languageDir, loadSiteLocale, localeTexts } from '@/i18n/languages';
import styles from './site-pixel.module.css';

const TEXT = {
  title: 'Ads cookies',
  body: 'May we use Meta cookies on this page? They help us measure our ads and show you relevant offers on Facebook and Instagram. Your name, phone number and messages are never shared.',
  allow: 'Allow',
  deny: 'No thanks',
  settings: 'Ad cookie settings',
  label: 'Cookie choice',
};

/** Team members signed in to Leadhood on this browser never load the pixel on their own pages. */
function signedIn(): boolean {
  try {
    return !!window.localStorage.getItem('accessToken');
  } catch {
    return false;
  }
}

/** The banner language: the business's choice, else the visitor's browser (never Hinglish by guess). */
function bannerLanguage(setting: string): string {
  if (setting && setting !== 'auto' && isAppLanguage(setting)) return setting;
  try {
    for (const l of navigator.languages || [navigator.language]) {
      const code = String(l || '').toLowerCase().split('-')[0];
      if (LANDING_TO_APP[code]) return LANDING_TO_APP[code];
    }
  } catch {
    // No navigator: English.
  }
  return 'english';
}

export function SitePixel({
  kind,
  pageRef,
  path,
  disabled,
  theme,
  viewContentIds,
}: {
  kind: PixelPageKind;
  /** Site subdomain, catalog slug or pitch slug: the server finds the business from it. */
  pageRef: string;
  /** Page path: a new path is a new PageView. */
  path?: string;
  /** Previews and team views never load the pixel. */
  disabled?: boolean;
  /** Colours for pages without the site's CSS variables (catalog, pitch). */
  theme?: { bg?: string; text?: string; primary?: string; onPrimary?: string; border?: string };
  /** Catalog pages: one ViewContent with these product ids (the Meta catalog's item ids) per page view. */
  viewContentIds?: string[];
}) {
  const [, setTick] = useState(0);
  const [lang, setLang] = useState('english');
  const [, setWords] = useState(0);
  const [reopen, setReopen] = useState(false);

  useEffect(() => onPixelChange(() => setTick((n) => n + 1)), []);

  // Load the config after the page is shown: never blocks rendering.
  useEffect(() => {
    if (disabled || !pageRef || signedIn()) return;
    let gone = false;
    const run = async () => {
      const current = pixelPage();
      if (current && current.kind === kind && current.ref === pageRef) return;
      const config = await fetchPixelConfig(kind, pageRef);
      if (gone) return;
      startPixel(kind, pageRef, config);
      if (config.enabled) {
        const l = bannerLanguage(config.bannerLanguage);
        setLang(l);
        if (l !== 'english') void loadSiteLocale(l).then(() => !gone && setWords((n) => n + 1));
      }
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(() => void run(), { timeout: 2000 });
    else setTimeout(() => void run(), 300);
    return () => {
      gone = true;
    };
  }, [kind, pageRef, disabled]);

  const state = pixelPage();
  const mine = !!state && state.kind === kind && state.ref === pageRef && state.config.enabled;
  const granted = mine && state!.choice === 'granted' && state!.loaded;

  // One PageView per page path, after consent.
  useEffect(() => {
    if (granted) trackPageView(path || '', viewContentIds);
  }, [granted, path, viewContentIds]);

  if (disabled || !mine || !state || !state.config.enabled) return null;
  const askMode = state.config.consentMode === 'ask';
  const texts = lang === 'english' ? {} : localeTexts(lang);
  const tr = (s: string) => texts[s] || s;
  const style = {
    ...(theme?.bg ? { '--bg': theme.bg } : {}),
    ...(theme?.text ? { '--text': theme.text } : {}),
    ...(theme?.primary ? { '--primary': theme.primary } : {}),
    ...(theme?.onPrimary ? { '--on-primary': theme.onPrimary } : {}),
    ...(theme?.border ? { '--border': theme.border } : {}),
  } as CSSProperties;
  const dir = languageDir(lang);

  if (askMode && (state.choice === null || reopen)) {
    return (
      <div className={styles.banner} role="dialog" aria-live="polite" aria-label={tr(TEXT.label)} lang={lang} dir={dir} style={style} data-site-pixel="banner">
        <p className={styles.title}>{tr(TEXT.title)}</p>
        <p className={styles.body}>{tr(TEXT.body)}</p>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnQuiet}
            onClick={() => {
              setReopen(false);
              setPixelChoice('denied');
            }}
          >
            {tr(TEXT.deny)}
          </button>
          <button
            type="button"
            className={styles.btn}
            onClick={() => {
              setReopen(false);
              setPixelChoice('granted');
            }}
          >
            {tr(TEXT.allow)}
          </button>
        </div>
      </div>
    );
  }
  if (!askMode) return null;
  return (
    <div className={styles.settingsRow} lang={lang} dir={dir} style={style}>
      <button type="button" className={styles.settings} onClick={() => setReopen(true)} data-site-pixel="settings">
        {tr(TEXT.settings)}
      </button>
    </div>
  );
}
