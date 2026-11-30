'use client';

import React, { useEffect, useState } from 'react';
import styles from './site.module.css';
import { browserApiBase, type PublicSiteForm } from '@/lib/site-public';
import { readMetaClick } from '@/lib/meta-click';
import { pixelFormFields, trackPixel, trackPixelLead } from '@/lib/site-pixel';

type Kind = 'view' | 'whatsapp_click' | 'call_click' | 'form_submit' | 'download_click';

const SOURCE_KEY = 'vq-visit-source';

/**
 * G12.3: where this visit started (the page that linked here and its utm_source), kept for the
 * tab's session, so a WhatsApp click three pages later still counts for the AI answer that sent
 * the visitor. Links from the site's own pages don't replace it.
 */
function visitSource(): { ref?: string; utm?: string } {
  try {
    const kept = sessionStorage.getItem(SOURCE_KEY);
    if (kept) return JSON.parse(kept) as { ref?: string; utm?: string };
    const ref = document.referrer && new URL(document.referrer).host !== location.host ? document.referrer.slice(0, 500) : undefined;
    const utm = new URLSearchParams(location.search).get('utm_source')?.slice(0, 100) || undefined;
    const source = { ref, utm };
    sessionStorage.setItem(SOURCE_KEY, JSON.stringify(source));
    return source;
  } catch {
    return {};
  }
}

function send(subdomain: string, path: string, kind: Kind) {
  // keepalive lets the request finish while the browser navigates to WhatsApp.
  fetch(`${browserApiBase()}/public/sites/${encodeURIComponent(subdomain)}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, kind, ...visitSource() }),
    keepalive: true,
  }).catch(() => undefined);
}

/** Counts the page view once, and WhatsApp/call clicks via data-track attributes. */
export function SiteTracker({ subdomain, path, disabled }: { subdomain: string; path: string; disabled?: boolean }) {
  useEffect(() => {
    if (disabled) return;
    // Remember an ad click (fbclid / UTM) from the landing page for the contact form.
    readMetaClick();
    send(subdomain, path, 'view');
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-track]');
      const kind = el?.dataset.track as Kind | undefined;
      if (kind === 'whatsapp_click' || kind === 'call_click' || kind === 'download_click') send(subdomain, path, kind);
      // M5: click-to-WhatsApp from the page is Meta's Contact event (only with the pixel on and allowed).
      if (kind === 'whatsapp_click') trackPixel('Contact');
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [subdomain, path, disabled]);
  return null;
}

/** Contact form → a lead in the CRM. */
export function SiteContactForm({ subdomain, path, preview }: { subdomain: string; path: string; preview?: boolean }) {
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [error, setError] = useState('');

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (preview) {
      setState('done');
      return;
    }
    const data = Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>;
    setState('sending');
    // M5: the Lead event id and the page's pixel consent go with the enquiry (no personal data to Meta).
    const pixel = pixelFormFields();
    const click = readMetaClick();
    try {
      const res = await fetch(`${browserApiBase()}/public/sites/${encodeURIComponent(subdomain)}/leads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: data.name,
          phone: data.phone,
          ...(data.email ? { email: data.email } : {}),
          message: data.message,
          ...visitSource(),
          path,
          website: data.website,
          // Came from a Meta ad: the click ids go with the lead (Ad ROI + Conversions API).
          ...(click ? { click: { ...click, ...pixel } } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string | string[] };
        throw new Error(Array.isArray(body.message) ? body.message.join(', ') : body.message || 'Could not send');
      }
      trackPixelLead(pixel);
      setState('done');
    } catch (err) {
      setError((err as Error).message);
      setState('error');
    }
  };

  if (state === 'done') {
    return <p className={styles.success}>Thanks! We have your message and will get back to you soon.</p>;
  }

  return (
    <form className={styles.form} onSubmit={onSubmit}>
      <input className={styles.input} name="name" placeholder="Your name" required maxLength={120} autoComplete="name" />
      <input
        className={styles.input}
        name="phone"
        placeholder="Phone / WhatsApp number"
        required
        maxLength={30}
        inputMode="tel"
        autoComplete="tel"
      />
      <input className={styles.input} name="email" type="email" placeholder="Email (optional)" maxLength={200} autoComplete="email" />
      <textarea className={styles.input} name="message" placeholder="What do you need?" rows={4} maxLength={2000} />
      {/* Honeypot: hidden from people, filled by bots. */}
      <div className={styles.honeypot} aria-hidden="true">
        <label>
          Website <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <button className={styles.btn} type="submit" disabled={state === 'sending'}>
        {state === 'sending' ? 'Sending…' : 'Send message'}
      </button>
      {state === 'error' && <p className={styles.error}>{error}</p>}
      <p className={`${styles.muted} ${styles.formNote}`}>We only use your details to reply to you.</p>
    </form>
  );
}

/**
 * Click a photo inside to see it large (G3.1). The photos stay server-rendered; this only adds a
 * <dialog> with previous/next, so a slab's veins can be looked at closely on a phone.
 */
export function SiteZoom({ className, children }: { className: string; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState<number | null>(null);
  const [photos, setPhotos] = useState<{ src: string; alt: string }[]>([]);

  const open = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-zoom]');
    if (!el || !ref.current) return;
    const all = [...ref.current.querySelectorAll<HTMLElement>('[data-zoom]')];
    setPhotos(all.map((p) => ({ src: p.dataset.zoom || '', alt: p.dataset.alt || '' })));
    setIndex(all.indexOf(el));
    dialog.current?.showModal();
  };
  const step = (by: number) =>
    setIndex((i) => (i === null || !photos.length ? i : (i + by + photos.length) % photos.length));
  const photo = index === null ? null : photos[index];

  return (
    <>
      <div ref={ref} className={className} onClick={open}>
        {children}
      </div>
      <dialog
        ref={dialog}
        className={styles.lightbox}
        onClose={() => setIndex(null)}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') step(1);
          if (e.key === 'ArrowLeft') step(-1);
        }}
      >
        {photo && (
          <>
            <img src={photo.src} alt={photo.alt} />
            <div className={styles.lightboxBar}>
              <span>{photo.alt}</span>
              <span>
                {photos.length > 1 && (
                  <>
                    <button type="button" onClick={() => step(-1)} aria-label="Previous photo">
                      ‹
                    </button>{' '}
                    <button type="button" onClick={() => step(1)} aria-label="Next photo">
                      ›
                    </button>{' '}
                  </>
                )}
                <button type="button" onClick={() => dialog.current?.close()}>
                  Close
                </button>
              </span>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

/** UTM tags of this visit (the landing link); remembered for the session like the ad click. */
function readUtm(): Record<string, string> | undefined {
  if (typeof window === 'undefined') return undefined;
  const KEY = 'site-utm';
  try {
    const q = new URLSearchParams(window.location.search);
    const fresh: Record<string, string> = {};
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
      const v = q.get(k);
      if (v) fresh[k] = v.slice(0, 120);
    }
    if (Object.keys(fresh).length) {
      window.sessionStorage.setItem(KEY, JSON.stringify(fresh));
      return fresh;
    }
    const saved = window.sessionStorage.getItem(KEY);
    return saved ? (JSON.parse(saved) as Record<string, string>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A website form built in the dashboard (workstream D) → a lead with the form's routing.
 * The words are the tenant's own (labels, button, thank-you); fixed hints stay short English.
 */
export function SiteForm({
  subdomain,
  path,
  form,
  preview,
  linkBase = '',
}: {
  subdomain: string;
  path: string;
  form: PublicSiteForm;
  preview?: boolean;
  linkBase?: string;
}) {
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [thanks, setThanks] = useState<string | null>(null);

  useEffect(() => {
    readUtm();
  }, []);

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (preview) {
      setThanks(form.thankYouMessage);
      setState('done');
      return;
    }
    const data = new FormData(e.currentTarget);
    const answers: Record<string, string | boolean> = {};
    for (const f of form.fields) {
      if (f.type === 'checkbox') answers[f.key] = data.get(f.key) === 'on';
      else answers[f.key] = String(data.get(f.key) ?? '');
    }
    setState('sending');
    setFieldErrors({});
    try {
      const click = readMetaClick();
      // M5: the Lead event id and the page's pixel consent go with the form (no personal data to Meta).
      const pixel = pixelFormFields();
      const res = await fetch(
        `${browserApiBase()}/public/sites/${encodeURIComponent(subdomain)}/forms/${encodeURIComponent(form.id)}/submit`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            answers,
            path,
            website: String(data.get('website') ?? ''),
            ...(readUtm() ? { utm: readUtm() } : {}),
            ...(click ? { click: { ...click, ...pixel } } : {}),
          }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        message?: string | string[];
        errors?: Record<string, string>;
        thankYouMessage?: string | null;
        redirectUrl?: string | null;
      };
      if (!res.ok) {
        if (body.errors) setFieldErrors(body.errors);
        throw new Error(Array.isArray(body.message) ? body.message.join(', ') : body.message || 'Could not send');
      }
      trackPixelLead(pixel);
      const to = body.redirectUrl ?? form.redirectUrl;
      if (to) {
        window.location.assign(to.startsWith('/') ? `${linkBase}${to}` : to);
        return;
      }
      setThanks(body.thankYouMessage ?? form.thankYouMessage);
      setState('done');
    } catch (err) {
      setError((err as Error).message);
      setState('error');
    }
  };

  if (state === 'done') {
    return (
      <p className={styles.success} role="status">
        {thanks || 'Thanks! We have your details and will get back to you soon.'}
      </p>
    );
  }

  return (
    <form className={styles.form} onSubmit={onSubmit} noValidate={false}>
      {form.fields.map((f) => {
        const id = `f-${form.id.slice(0, 8)}-${f.key}`;
        const err = fieldErrors[f.key];
        const common = {
          id,
          name: f.key,
          required: f.required,
          'aria-invalid': err ? true : undefined,
          'aria-describedby': err || f.help ? `${id}-note` : undefined,
        };
        if (f.type === 'checkbox') {
          return (
            <div key={f.key} className={styles.formField}>
              <label className={styles.formCheck} htmlFor={id}>
                <input type="checkbox" {...common} />
                <span>{f.label}</span>
              </label>
              {(err || f.help) && (
                <span id={`${id}-note`} className={err ? styles.fieldError : styles.formHelp}>
                  {err || f.help}
                </span>
              )}
            </div>
          );
        }
        return (
          <div key={f.key} className={styles.formField}>
            <label className={styles.formLabel} htmlFor={id}>
              {f.label}
              {f.required ? ' *' : ''}
            </label>
            {f.type === 'textarea' ? (
              <textarea className={styles.input} rows={4} maxLength={2000} placeholder={f.placeholder} {...common} />
            ) : f.type === 'select' ? (
              <select className={styles.input} defaultValue="" {...common}>
                <option value="" disabled>
                  {f.placeholder || 'Choose…'}
                </option>
                {(f.options ?? []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className={styles.input}
                type={f.type === 'phone' ? 'tel' : f.type === 'number' ? 'text' : f.type}
                inputMode={f.type === 'phone' ? 'tel' : f.type === 'number' ? 'decimal' : undefined}
                autoComplete={f.type === 'phone' ? 'tel' : f.type === 'email' ? 'email' : f.key === 'name' ? 'name' : undefined}
                maxLength={300}
                placeholder={f.placeholder}
                {...common}
              />
            )}
            {(err || f.help) && (
              <span id={`${id}-note`} className={err ? styles.fieldError : styles.formHelp}>
                {err || f.help}
              </span>
            )}
          </div>
        );
      })}
      {/* Honeypot: hidden from people, filled by bots. */}
      <div className={styles.honeypot} aria-hidden="true">
        <label>
          Website <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <button className={styles.btn} type="submit" disabled={state === 'sending'}>
        {state === 'sending' ? 'Sending…' : form.submitLabel}
      </button>
      {state === 'error' && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
