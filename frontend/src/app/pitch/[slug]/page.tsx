import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { PitchPublic } from '@/components/pitch/PitchPublic';
import { serverApiBase } from '@/lib/site-public';
import type { PublicPitch } from '@/services/pitch.service';

type Props = { params: Promise<{ slug: string }> };

// A pitch changes rarely; status changes (live → draft) show within half a minute.
export const revalidate = 30;

async function load(params: Props['params']): Promise<PublicPitch | null> {
  const { slug } = await params;
  const fwd = (await headers()).get('x-forwarded-for');
  const res = await fetch(`${serverApiBase()}/pitches/public/${encodeURIComponent(slug.toLowerCase())}`, {
    headers: { Accept: 'application/json', ...(fwd ? { 'x-forwarded-for': fwd } : {}) },
    next: { revalidate: 30 },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Pitch API ${res.status}`);
  return (await res.json()) as PublicPitch;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const pitch = await load(params);
  if (!pitch) return { title: { absolute: 'Not found' }, robots: { index: false } };
  const hero = pitch.blocks.find((b) => b.type === 'hero');
  // An HTML pitch: its own <meta name="description">.
  const metaDesc = pitch.html?.match(/<meta\s+name=["']description["']\s+content=["']([^"']*)["']/i)?.[1];
  const raw = metaDesc ?? (typeof hero?.subtitle === 'string' ? hero.subtitle : '');
  const sub = raw.replace(/\s+/g, ' ').trim();
  const description = sub ? (sub.length > 155 ? `${sub.slice(0, 152).replace(/\s+\S*$/, '')}…` : sub) : undefined;
  return {
    title: { absolute: pitch.title },
    description,
    openGraph: { title: pitch.title, ...(description ? { description } : {}), siteName: pitch.from, type: 'website' },
    // Private sales pages: never in search results.
    robots: { index: false, follow: false },
  };
}

export default async function PitchPage({ params }: Props) {
  const pitch = await load(params);
  if (!pitch) notFound();
  return <PitchPublic pitch={pitch} />;
}
