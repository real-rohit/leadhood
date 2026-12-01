import type { Metadata } from 'next';
import { canonical } from '@/lib/marketing-origin';
import Link from 'next/link';
import { BILLING_EMAIL, LEGAL_ENTITY, LegalPage, MailOrContact } from '@/components/marketing/LegalPage';

export const metadata: Metadata = {
  title: 'Shipping & Delivery Policy',
  description: 'Leadhood is an online service: how and when access is delivered after payment.',
  alternates: canonical('/shipping-policy'),
};

const LAST_UPDATED = '27 October 2026';

export default function ShippingPolicyPage() {
  return (
    <LegalPage
      title="Shipping & Delivery Policy"
      lastUpdated={LAST_UPDATED}
      lead={
        <>
          Leadhood is a software service delivered online. We do not ship any physical goods, and
          no shipping charges apply.
        </>
      }
    >
      <section className="mkt-legal-section">
        <h2>1. How the Service is delivered</h2>
        <p>
          After you sign up, you use Leadhood through the web dashboard at{' '}
          <a href={LEGAL_ENTITY.website}>{LEGAL_ENTITY.website.replace('https://', '')}</a> and our
          mobile apps, with the email or phone number registered on your workspace.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>2. When a paid plan starts</h2>
        <ul>
          <li>
            Your paid plan is switched on automatically as soon as Razorpay confirms the payment,
            usually within a few minutes.
          </li>
          <li>
            A payment receipt and GST invoice are sent to the billing email on the workspace.
          </li>
          <li>
            If your plan is not active within 24 hours of a successful payment, reach us via{' '}
            <MailOrContact email={BILLING_EMAIL} /> with the Razorpay payment ID and
            we will fix it.
          </li>
        </ul>
      </section>

      <section className="mkt-legal-section">
        <h2>3. Setup help</h2>
        <p>
          Where your plan includes onboarding (for example connecting WhatsApp or importing leads),
          our team schedules it with you after payment, usually within 3 working days.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>4. Related policies</h2>
        <p>
          See our <Link href="/refund-policy">Refund &amp; Cancellation Policy</Link>,{' '}
          <Link href="/terms">Terms of Service</Link>, and <Link href="/contact">Contact Us</Link>.
        </p>
      </section>
    </LegalPage>
  );
}
