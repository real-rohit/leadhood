'use client';

/**
 * White-label Leadhood: on a business's own app domain (app.company.com) the login page and the app
 * shell show that business's name, logo, favicon and colour instead of Leadhood's.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { env } from '@/config/env.config';
import { useT } from '@/i18n/app';
import {
  absoluteMediaUrl,
  darken,
  fetchAppBranding,
  isVentaiqHost,
  withAlpha,
  type AppBranding,
} from '@/lib/app-host';

/** The page's host, read after mount so the server render and the first client render match. */
function useHost(): string {
  const [host, setHost] = useState('');
  useEffect(() => setHost(window.location.hostname), []);
  return host;
}

/** The branding of the host the app is open on, or null on Leadhood's own addresses. */
export function useAppBranding(): { branding: AppBranding | null; loading: boolean } {
  const host = useHost();
  const onOwnDomain = Boolean(host) && !isVentaiqHost(host);
  const q = useQuery({
    queryKey: ['app-branding', host],
    queryFn: async () => {
      const b = await fetchAppBranding(env.NEXT_PUBLIC_API_URL, host, 5000);
      if (!b) return null;
      return {
        ...b,
        logoUrl: absoluteMediaUrl(b.logoUrl, env.NEXT_PUBLIC_API_URL),
        faviconUrl: absoluteMediaUrl(b.faviconUrl, env.NEXT_PUBLIC_API_URL),
      };
    },
    enabled: onOwnDomain,
    staleTime: 10 * 60_000,
    retry: 1,
  });
  return { branding: q.data ?? null, loading: onOwnDomain && q.isLoading };
}

/** Puts the business's favicon, colour and name on every page (mounted once in Providers). */
export function AppBrandingEffects() {
  const { branding } = useAppBranding();

  useEffect(() => {
    if (!branding?.faviconUrl) return;
    const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]'));
    const saved = links.map((l) => l.href);
    links.forEach((l) => (l.href = branding.faviconUrl as string));
    if (!links.length) {
      const l = document.createElement('link');
      l.rel = 'icon';
      l.href = branding.faviconUrl;
      document.head.appendChild(l);
      return () => l.remove();
    }
    return () => links.forEach((l, i) => (l.href = saved[i]));
  }, [branding?.faviconUrl]);

  useEffect(() => {
    const c = branding?.primaryColor;
    if (!c) return;
    const root = document.documentElement.style;
    const vars: Record<string, string> = {
      '--mantine-primary-color-filled': c,
      '--mantine-primary-color-filled-hover': darken(c),
      '--mantine-primary-color-light': withAlpha(c, 0.12),
      '--mantine-primary-color-light-hover': withAlpha(c, 0.18),
      '--mantine-primary-color-light-color': darken(c, 0.2),
    };
    Object.entries(vars).forEach(([k, v]) => root.setProperty(k, v));
    return () => Object.keys(vars).forEach((k) => root.removeProperty(k));
  }, [branding?.primaryColor]);

  // Page titles say "… | Leadhood": show the business's name instead.
  useEffect(() => {
    const name = branding?.name;
    if (!name) return;
    const swap = () => {
      if (document.title.includes('Leadhood')) document.title = document.title.replace(/Leadhood/g, name);
    };
    swap();
    const title = document.querySelector('title');
    if (!title) return;
    const obs = new MutationObserver(swap);
    obs.observe(title, { childList: true, characterData: true, subtree: true });
    return () => obs.disconnect();
  }, [branding?.name]);

  return null;
}

/** The logo + name in the app header, loading screens and login page. */
export function BrandMark({ size = 34, showName = true, fontSize }: { size?: number; showName?: boolean; fontSize?: string }) {
  const { branding, loading } = useAppBranding();
  const { t } = useT();
  if (loading) return <span style={{ display: 'inline-block', width: size, height: size }} aria-hidden />;
  if (!branding) {
    return (
      <>
        <span className="app-brand-mark" style={size !== 34 ? { width: size, height: size, borderRadius: Math.round(size * 0.27) } : undefined}>
          {}
          <img src="/brand/leadhood-logo.svg" alt="" width={size} height={size} />
        </span>
        {showName ? (
          <span className="app-brand-text" style={fontSize ? { fontSize } : undefined}>
            Lead<em>hood</em>
          </span>
        ) : null}
      </>
    );
  }
  return (
    <>
      {branding.logoUrl ? (
        <span style={{ display: 'inline-flex', width: size, height: size, borderRadius: Math.round(size * 0.27), overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
          {}
          <img src={branding.logoUrl} alt={t('webAppDomain.brand.logoAlt', { name: branding.name })} width={size} height={size} style={{ objectFit: 'contain' }} />
        </span>
      ) : (
        <span
          aria-hidden
          style={{
            display: 'inline-flex',
            width: size,
            height: size,
            borderRadius: Math.round(size * 0.27),
            alignItems: 'center',
            justifyContent: 'center',
            background: branding.primaryColor || 'var(--mantine-primary-color-filled)',
            color: 'var(--color-text-on-primary)',
            fontWeight: 700,
            fontSize: Math.round(size * 0.45),
          }}
        >
          {branding.name.slice(0, 1).toUpperCase()}
        </span>
      )}
      {showName ? (
        <span className="app-brand-text" style={{ fontStyle: 'normal', ...(fontSize ? { fontSize } : {}) }}>
          {branding.name}
        </span>
      ) : null}
    </>
  );
}
