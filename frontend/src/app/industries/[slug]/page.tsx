import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { canonical } from '@/lib/marketing-origin';
import { INDUSTRY_PAGES, findTopic } from '@/lib/marketing-pages';
import { TopicPage } from '@/components/marketing/TopicPage';

/** G9.A2: one page per topic, built at deploy time; other addresses are 404. */
export const dynamicParams = false;
export const generateStaticParams = () => INDUSTRY_PAGES.map((p) => ({ slug: p.slug }));

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = findTopic(INDUSTRY_PAGES, (await params).slug);
  if (!page) return {};
  const path = `/industries/${page.slug}`;
  return {
    title: page.title,
    description: page.description,
    alternates: canonical(path),
    openGraph: { title: page.title, description: page.description, type: 'website', url: canonical(path).canonical },
  };
}

export default async function Page({ params }: Props) {
  const page = findTopic(INDUSTRY_PAGES, (await params).slug);
  if (!page) notFound();
  return <TopicPage kind="industries" page={page} />;
}
