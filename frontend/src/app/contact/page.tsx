import type { Metadata } from 'next';
import { canonical } from '@/lib/marketing-origin';
import Link from 'next/link';
import {
  BILLING_EMAIL,
  LEGAL_ENTITY,
  LegalPage,
  PRIVACY_EMAIL,
  SUPPORT_EMAIL,
  SUPPORT_PHONE,
} from '@/components/marketing/LegalPage';

export const metadata: Metadata = {
  title: 'Contact Us',
  description: 'How to reach the Leadhood team for sales, support, billing, and privacy.',
  alternates: canonical('/contact'),
};

const LAST_UPDATED = '27 October 2026';

export default function ContactPage() {
  return (
    <LegalPage
      title="Contact Us"
      lastUpdated={LAST_UPDATED}
      lead={<>Questions about Leadhood, your plan, or a payment? Reach us here.</>}
    >
      <section className="mkt-legal-section">
        <h2>Business details</h2>
        <p>
          <strong>{LEGAL_ENTITY.name}</strong> (operator of Leadhood), {LEGAL_ENTITY.constitution}
          <br />
          {LEGAL_ENTITY.address}
          <br />
          GSTIN: {LEGAL_ENTITY.gstin}
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>Support, sales and billing</h2>
        <ul>
          {SUPPORT_EMAIL ? (
            <li>
              Support and sales: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
            </li>
          ) : null}
          {BILLING_EMAIL ? (
            <li>
              Billing, payments and refunds:{' '}
              <a href={`mailto:${BILLING_EMAIL}`}>{BILLING_EMAIL}</a>
            </li>
          ) : null}
          {SUPPORT_PHONE ? (
            <li>
              Phone / WhatsApp: <a href={`tel:${SUPPORT_PHONE.replace(/\s/g, '')}`}>{SUPPORT_PHONE}</a>
            </li>
          ) : null}
          <li>Hours: Monday to Saturday, 10:00 AM – 7:00 PM IST</li>
        </ul>
      </section>

      <section className="mkt-legal-section">
        <h2>Privacy and data requests</h2>
        <p>
          {PRIVACY_EMAIL ? (
            <>
              Email <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>, or see our{' '}
            </>
          ) : (
            <>See our </>
          )}
          <Link href="/privacy">Privacy Policy</Link> and{' '}
          <Link href="/data-deletion">Data Deletion</Link> page.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>Policies</h2>
        <p>
          <Link href="/terms">Terms of Service</Link> ·{' '}
          <Link href="/refund-policy">Refund &amp; Cancellation Policy</Link> ·{' '}
          <Link href="/shipping-policy">Shipping &amp; Delivery Policy</Link>
        </p>
      </section>
    </LegalPage>
  );
}
