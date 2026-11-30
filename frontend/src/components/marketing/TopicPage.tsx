import type { ReactNode } from 'react';
import Link from 'next/link';
import '@/app/marketing.css';
import { mktFontVars } from '@/app/marketing-fonts';
import { LEGAL_ENTITY } from '@/components/marketing/LegalPage';
import { SiteLanguage } from '@/components/marketing/SiteLanguage';
import { SUPPORT_PHONE_DIGITS } from '@/components/marketing/config';
import { TopicVideos } from '@/components/marketing/TopicVideos';
import { MARKETING_ORIGIN } from '@/lib/marketing-origin';
import { FEATURE_PAGES, INDUSTRY_PAGES, type MarketingTopic } from '@/lib/marketing-pages';

export type TopicKind = 'features' | 'industries';

const HUB: Record<TopicKind, { name: string; path: string }> = {
  features: { name: 'Features', path: '/features' },
  industries: { name: 'Industries', path: '/industries' },
};

const waUrl = (message: string) => `https://wa.me/${SUPPORT_PHONE_DIGITS}?text=${encodeURIComponent(message)}`;

/** JSON-LD with "<" escaped, so page text can never close the script tag. */
const ld = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c');

export function MarketingShell({ children }: { children: ReactNode }) {
  return (
    <div className={`mkt mkt-legal ${mktFontVars}`}>
      <header className="mkt-nav">
        <div className="mkt-shell mkt-nav-inner">
          <Link href="/" className="mkt-brand">
            <span className="mkt-brand-mark">
              { }
              <img src="/brand/leadhood-logo.svg" alt="" width={36} height={36} />
            </span>
            <span className="mkt-brand-text">
              Venta<span>IQ</span>
            </span>
          </Link>
          <div className="mkt-nav-cta">
            <SiteLanguage />
            <Link href="/features" className="mkt-btn mkt-btn-ghost mkt-topic-navlink">
              Features
            </Link>
            <Link href="/blog" className="mkt-btn mkt-btn-ghost mkt-topic-navlink">
              Blog
            </Link>
            <Link href="/login" className="mkt-btn mkt-btn-primary">
              Login
            </Link>
          </div>
        </div>
      </header>
      <main className="mkt-legal-main">{children}</main>
      <footer className="mkt-footer" style={{ maxWidth: 800 }}>
        <div>
          <Link href="/">Home</Link> · <Link href="/features">Features</Link> · <Link href="/industries">Industries</Link> ·{' '}
          <Link href="/tools">Free tools</Link> ·{' '}
          <Link href="/blog">Blog</Link> · <Link href="/contact">Contact Us</Link>
          <br />
          <Link href="/privacy">Privacy Policy</Link> · <Link href="/terms">Terms of Service</Link>
          <br />© {new Date().getFullYear()} Leadhood · a product of {LEGAL_ENTITY.name}
        </div>
      </footer>
    </div>
  );
}

function Cta({ message }: { message: string }) {
  return (
    <div className="mkt-topic-cta">
      <Link href="/register?plan=growth" className="mkt-btn mkt-btn-primary">
        Start free trial
      </Link>
      <a href={waUrl(message)} className="mkt-btn mkt-btn-ghost" target="_blank" rel="noopener noreferrer">
        Ask on WhatsApp
      </a>
    </div>
  );
}

/** A feature or industry page (G9.A2): the answer first, then sections, FAQs and related pages. */
export function TopicPage({ kind, page }: { kind: TopicKind; page: MarketingTopic }) {
  const hub = HUB[kind];
  const path = `${hub.path}/${page.slug}`;
  const related = (kind === 'features' ? INDUSTRY_PAGES : FEATURE_PAGES).slice(0, 4);
  const siblings = (kind === 'features' ? FEATURE_PAGES : INDUSTRY_PAGES).filter((p) => p.slug !== page.slug);
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: page.title,
      description: page.description,
      url: `${MARKETING_ORIGIN}${path}`,
      isPartOf: { '@type': 'WebSite', name: 'Leadhood', url: `${MARKETING_ORIGIN}/` },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Leadhood', item: `${MARKETING_ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: hub.name, item: `${MARKETING_ORIGIN}${hub.path}` },
        { '@type': 'ListItem', position: 3, name: page.name, item: `${MARKETING_ORIGIN}${path}` },
      ],
    },
    ...(page.faqs.length
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            mainEntity: page.faqs.map((f) => ({
              '@type': 'Question',
              name: f.q,
              acceptedAnswer: { '@type': 'Answer', text: f.a },
            })),
          },
        ]
      : []),
  ];

  return (
    <MarketingShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld(jsonLd) }} />
      <nav aria-label="Breadcrumb" className="mkt-legal-meta">
        <Link href="/">Leadhood</Link> / <Link href={hub.path}>{hub.name}</Link> / {page.name}
      </nav>
      <p className="mkt-kicker">{page.kicker}</p>
      <h1 className="mkt-legal-title">{page.heading}</h1>
      <p className="mkt-section-lead">{page.lead}</p>
      <Cta message={page.demoMessage} />

      {page.sections.map((s) => (
        <section key={s.heading} className="mkt-legal-section">
          <h2>{s.heading}</h2>
          {s.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
          {s.bullets?.length ? (
            <ul>
              {s.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}

      {page.guideVideoKeys?.length ? <TopicVideos featureKeys={page.guideVideoKeys} /> : null}

      {page.faqs.length ? (
        <section className="mkt-legal-section">
          <h2>Questions</h2>
          {page.faqs.map((f) => (
            <div key={f.q}>
              <p>
                <strong>{f.q}</strong>
              </p>
              <p>{f.a}</p>
            </div>
          ))}
        </section>
      ) : null}

      <section className="mkt-legal-section">
        <h2>See it on your own chats</h2>
        <p>Sign up and connect your WhatsApp. Our setup assistant walks you through the rest, and our team calls you if you get stuck.</p>
        <Cta message={page.demoMessage} />
      </section>

      <section className="mkt-legal-section">
        <h2>{kind === 'features' ? 'Who uses it' : 'What helps most'}</h2>
        <ul>
          {related.map((p) => (
            <li key={p.slug}>
              <Link href={`${kind === 'features' ? '/industries' : '/features'}/${p.slug}`}>{p.name}</Link>
            </li>
          ))}
        </ul>
        <h2>{kind === 'features' ? 'More features' : 'Other industries'}</h2>
        <ul>
          {siblings.map((p) => (
            <li key={p.slug}>
              <Link href={`${hub.path}/${p.slug}`}>{p.name}</Link>
            </li>
          ))}
        </ul>
      </section>
    </MarketingShell>
  );
}

/** The list page of features or industries. */
export function TopicHub({ kind, title, lead }: { kind: TopicKind; title: string; lead: string }) {
  const list = kind === 'features' ? FEATURE_PAGES : INDUSTRY_PAGES;
  const hub = HUB[kind];
  return (
    <MarketingShell>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: ld({
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: title,
            url: `${MARKETING_ORIGIN}${hub.path}`,
            hasPart: list.map((p) => ({ '@type': 'WebPage', name: p.title, url: `${MARKETING_ORIGIN}${hub.path}/${p.slug}` })),
          }),
        }}
      />
      <p className="mkt-kicker">Leadhood</p>
      <h1 className="mkt-legal-title">{title}</h1>
      <p className="mkt-section-lead">{lead}</p>
      {list.map((p) => (
        <section key={p.slug} className="mkt-legal-section">
          <h2>
            <Link href={`${hub.path}/${p.slug}`}>{p.name}</Link>
          </h2>
          <p>{p.description}</p>
        </section>
      ))}
      <section className="mkt-legal-section">
        <Cta message="Hi Leadhood, I have a question" />
      </section>
    </MarketingShell>
  );
}
