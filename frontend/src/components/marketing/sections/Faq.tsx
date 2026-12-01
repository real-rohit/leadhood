'use client';

import '@/app/marketing-sections/faq.css';
import { useMkt } from '../context';
import { Button, Container, GlowCard, Section, SectionHeader, reveal } from '../primitives';

/** Spec §3 item 9: the questions people ask about an AI employee (not a CRM). */
const FAQS = [
  { q: 'empFaq1Q', a: 'empFaq1A' },
  { q: 'empFaqSalesQ', a: 'empFaqSalesA' },
  { q: 'empFaq2Q', a: 'empFaq2A' },
  { q: 'empFaq3Q', a: 'empFaq3A' },
  { q: 'empFaq4Q', a: 'empFaq4A' },
  { q: 'empFaq5Q', a: 'empFaq5A' },
  { q: 'empFaq6Q', a: 'empFaq6A' },
  { q: 'empFaq7Q', a: 'empFaq7A' },
  { q: 'empFaq8Q', a: 'empFaq8A' },
  { q: 'empFaq9Q', a: 'empFaq9A' },
] as const;

/**
 * FAQ (#faq), DESIGN_SPEC §4.5. Desktop: a sticky aside (cols 1–4) with the heading and the
 * "Still deciding?" card, and seven native <details> in cols 6–12. Below 960px the aside
 * dissolves (display: contents) so the order is heading → questions → card.
 */
export default function Faq() {
  const { t, whatsappUrl } = useMkt();
  return (
    <Section id="faq" labelledBy="mkt-h-faq" className="mkt-faq">
      <Container>
        <div className="mkt-grid-12 mkt-faq-grid">
          <div className="mkt-faq-aside">
            <SectionHeader id="mkt-h-faq" title={t('empFaqTitle')} className="mkt-faq-head" />
            <GlowCard className="mkt-faq-more" {...reveal(1)}>
              <h3 className="mkt-faq-more-title">{t('faqMoreTitle')}</h3>
              <p className="mkt-faq-more-body">{t('faqMoreBody')}</p>
              <Button variant="wa" href={whatsappUrl} className="mkt-faq-more-cta">
                {t('whatsappUs')}
              </Button>
            </GlowCard>
          </div>

          {/* FAQPage structured data from the same answers (G9.0). */}
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'FAQPage',
                mainEntity: FAQS.map((item) => ({
                  '@type': 'Question',
                  name: t(item.q),
                  acceptedAnswer: { '@type': 'Answer', text: t(item.a) },
                })),
              }).replace(/</g, '\\u003c'),
            }}
          />
          <div className="mkt-faq-list">
            {FAQS.map((item, i) => (
              <details key={item.q} className="mkt-faq-item" open={i === 0} data-track-detail={item.q} {...reveal(i)}>
                <summary className="mkt-faq-q">
                  <span>{t(item.q)}</span>
                  <span className="mkt-faq-plus" aria-hidden="true">
                    <span className="mkt-faq-plus-h" />
                    <span className="mkt-faq-plus-v" />
                  </span>
                </summary>
                <p className="mkt-faq-a">{t(item.a)}</p>
              </details>
            ))}
          </div>
        </div>
      </Container>
    </Section>
  );
}
