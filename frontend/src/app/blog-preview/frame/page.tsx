'use client';

import { useEffect, useState } from 'react';
import { SiteRenderer } from '@/components/site/SiteRenderer';
import type { PublicPageResponse } from '@/lib/site-public';

/**
 * G10.5: the editor's live preview runs in this frame, so the site's phone layout really applies.
 * The editor (same origin only) sends the page to show; nothing is fetched here.
 */
export default function BlogPreviewFrame() {
  const [data, setData] = useState<{ page: PublicPageResponse; linkBase: string } | null>(null);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== 'vq-blog-preview') return;
      setData({ page: e.data.page as PublicPageResponse, linkBase: String(e.data.linkBase ?? '') });
    };
    window.addEventListener('message', onMessage);
    window.parent?.postMessage({ type: 'vq-blog-preview-ready' }, window.location.origin);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  if (!data) return null;
  return <SiteRenderer data={{ ...data.page, preview: true }} linkBase={data.linkBase} />;
}
