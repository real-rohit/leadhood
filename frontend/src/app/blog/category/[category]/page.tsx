import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PlatformBlog, platformBlogMetadata } from '@/components/marketing/PlatformBlog';
import { fetchPlatformBlog } from '@/lib/platform-blog';

export const revalidate = 300;

type Props = { params: Promise<{ category: string }> };

const path = async (params: Props['params']) => `/blog/category/${encodeURIComponent((await params).category)}`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // Category pages are lists: crawled for links, kept out of results.
  const meta = platformBlogMetadata(await fetchPlatformBlog(await path(params)));
  return { ...meta, robots: { index: false, follow: true } };
}

export default async function BlogCategoryPage({ params }: Props) {
  const data = await fetchPlatformBlog(await path(params));
  if (!data) notFound();
  return <PlatformBlog data={data} />;
}
