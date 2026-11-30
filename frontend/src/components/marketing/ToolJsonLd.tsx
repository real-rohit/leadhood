import { MARKETING_ORIGIN } from '@/lib/marketing-origin';

/** WebApplication data for a free tool page (G9.A3); "<" escaped so text can't close the tag. */
export function ToolJsonLd({ name, description, path }: { name: string; description: string; path: string }) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name,
    description,
    url: `${MARKETING_ORIGIN}${path}`,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Any',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' },
    publisher: { '@type': 'Organization', name: 'Leadhood', url: `${MARKETING_ORIGIN}/` },
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}
