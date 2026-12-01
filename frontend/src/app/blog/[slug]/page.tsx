import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PlatformBlog, platformBlogMetadata } from '@/components/marketing/PlatformBlog';
import { fetchPlatformBlog } from '@/lib/platform-blog';

export const revalidate = 300;

type Props = { params: Promise<{ slug: string }> };

const path = async (params: Props['params']) => `/blog/${encodeURIComponent((await params).slug)}`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return platformBlogMetadata(await fetchPlatformBlog(await path(params)));
}

export default async function BlogPostPage({ params }: Props) {
  const data = await fetchPlatformBlog(await path(params));
  if (!data) notFound();
  return <PlatformBlog data={data} />;
}
