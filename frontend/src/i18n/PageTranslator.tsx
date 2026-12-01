'use client';

/**
 * Shows a public page's English text in the visitor's language: every text and
 * text attribute (placeholder, title, aria-label, alt) whose English is in
 * public/i18n/<language>.json is swapped on the page, and swapped back when the
 * visitor picks English again. The server still sends English HTML (search
 * engines read that); texts React changes later are translated as they appear.
 *
 * The English texts are collected by scripts/i18n/site-text.mjs and must be in
 * every language (`node scripts/export-te-messages.mjs --check`, part of lint).
 * Put `data-no-translate` on anything that must stay as written (names, code).
 */
import { useLayoutEffect } from 'react';
import { cachedSiteLocale, localeTexts, useLocaleFile, type AppLanguage } from './languages';

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'] as const;
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE', 'svg']);

/** Original English of each text node / attribute, and what we last wrote there. */
const textOriginal = new WeakMap<Text, string>();
const textWritten = new WeakMap<Text, string>();
const attrOriginal = new WeakMap<Element, Record<string, string>>();

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

function skipped(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    if (SKIP.has(e.tagName) || e.hasAttribute('data-no-translate') || (e as HTMLElement).isContentEditable) return true;
  }
  return false;
}

function translateText(node: Text, texts: Record<string, string>) {
  const now = node.nodeValue ?? '';
  // React (or anyone) wrote new text since our last swap: that is the new original.
  if (textWritten.get(node) !== now) textOriginal.set(node, now);
  const original = textOriginal.get(node) ?? now;
  const key = norm(original);
  if (!key) return;
  const tr = texts[key];
  // Keep the spaces around the text (inline links: "Home · Features").
  const value = tr ? `${/^\s/.test(original) ? ' ' : ''}${tr}${/\s$/.test(original) ? ' ' : ''}` : original;
  if (value !== now) {
    node.nodeValue = value;
  }
  textWritten.set(node, value);
}

function translateAttrs(el: Element, texts: Record<string, string>) {
  let saved = attrOriginal.get(el);
  for (const a of ATTRS) {
    const now = el.getAttribute(a);
    if (now === null) continue;
    if (!saved) attrOriginal.set(el, (saved = {}));
    const written = saved[`w:${a}`];
    if (written !== now) saved[a] = now;
    const original = saved[a] ?? now;
    const value = texts[norm(original)] ?? original;
    if (value !== now) el.setAttribute(a, value);
    saved[`w:${a}`] = value;
  }
}

function translateTree(root: Node, texts: Record<string, string>) {
  if (root.nodeType === Node.TEXT_NODE) {
    if (!skipped(root.parentElement)) translateText(root as Text, texts);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
  const el = root as Element;
  if (root.nodeType === Node.ELEMENT_NODE && skipped(el)) return;
  if (root.nodeType === Node.ELEMENT_NODE) translateAttrs(el, texts);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) =>
      n.nodeType === Node.ELEMENT_NODE && (SKIP.has((n as Element).tagName) || (n as Element).hasAttribute('data-no-translate'))
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) translateText(n as Text, texts);
    else translateAttrs(n as Element, texts);
  }
}

/** Translates everything inside `document.body` (or `rootSelector`) into `lang`. */
export function PageTranslator({ lang, rootSelector }: { lang: AppLanguage; rootSelector?: string }) {
  const ready = useLocaleFile(lang, 'site');
  // Before the first paint, with the words kept from the last visit, so a refresh never flashes English.
  useLayoutEffect(() => {
    if (lang !== 'english') cachedSiteLocale(lang);
    const root = (rootSelector && document.querySelector(rootSelector)) || document.body;
    // English: {} puts every original text back.
    const texts = lang === 'english' ? {} : localeTexts(lang);
    translateTree(root, texts);
    if (lang === 'english') return;
    let queued: Node[] = [];
    let frame = 0;
    const flush = () => {
      frame = 0;
      const nodes = queued;
      queued = [];
      for (const n of nodes) if (n.isConnected) translateTree(n, texts);
    };
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'childList') r.addedNodes.forEach((n) => queued.push(n));
        else if (r.type === 'characterData') {
          const t = r.target as Text;
          if (textWritten.get(t) !== t.nodeValue) queued.push(t);
        } else if (r.type === 'attributes' && r.target instanceof Element) {
          const saved = attrOriginal.get(r.target);
          const a = r.attributeName ?? '';
          if (!saved || saved[`w:${a}`] !== r.target.getAttribute(a)) queued.push(r.target);
        }
      }
      if (queued.length && !frame) frame = requestAnimationFrame(flush);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] });
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [lang, ready, rootSelector]);
  return null;
}
