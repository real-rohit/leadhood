import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PlatformBlog, platformBlogMetadata } from '@/components/marketing/PlatformBlog';
import { fetchPlatformBlog } from '@/lib/platform-blog';

// Rendered on request (data cached 5 minutes), so a build never needs the API.
export const dynamic = 'force-dynamic';

/** Leadhood's own blog (G9.A1). */
export async function generateMetadata(): Promise<Metadata> {
  return platformBlogMetadata(await fetchPlatformBlog('/blog'));
}

export default async function BlogPage() {
  const data = await fetchPlatformBlog('/blog');
  if (!data) notFound();
  return <PlatformBlog data={data} />;
}
