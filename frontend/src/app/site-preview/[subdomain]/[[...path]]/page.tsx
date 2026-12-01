import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SiteRenderer } from '@/components/site/SiteRenderer';
import { fetchPreviewPage, pathFromSegments } from '@/lib/site-public';

type Props = {
  params: Promise<{ subdomain: string; path?: string[] }>;
  searchParams: Promise<{ token?: string }>;
};

export const metadata: Metadata = {
  title: { absolute: 'Website preview' },
  robots: { index: false, follow: false },
};

/** Draft preview for the dashboard: signed token, never cached, never indexed. */
export default async function SitePreviewPage({ params, searchParams }: Props) {
  const { subdomain, path } = await params;
  const { token } = await searchParams;
  if (!token) notFound();
  const data = await fetchPreviewPage(subdomain.toLowerCase(), pathFromSegments(path), token);
  if (!data) notFound();
  return (
    <SiteRenderer
      data={{ ...data, preview: true }}
      linkBase={`/site-preview/${subdomain.toLowerCase()}`}
      linkQuery={`?token=${encodeURIComponent(token)}`}
    />
  );
}
