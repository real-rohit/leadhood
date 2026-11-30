import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PlatformBlog, platformBlogMetadata } from '@/components/marketing/PlatformBlog';
import { fetchPlatformBlog } from '@/lib/platform-blog';

export const revalidate = 300;

type Props = { params: Promise<{ tag: string }> };

const path = async (params: Props['params']) => `/blog/tag/${encodeURIComponent((await params).tag)}`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // Tag pages are thin lists: crawled for links, kept out of results.
  const meta = platformBlogMetadata(await fetchPlatformBlog(await path(params)));
  return { ...meta, robots: { index: false, follow: true } };
}

export default async function BlogTagPage({ params }: Props) {
  const data = await fetchPlatformBlog(await path(params));
  if (!data) notFound();
  return <PlatformBlog data={data} />;
}
