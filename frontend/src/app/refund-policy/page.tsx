import type { Metadata } from 'next';
import { canonical } from '@/lib/marketing-origin';
import Link from 'next/link';
import { BILLING_EMAIL, LEGAL_ENTITY, LegalPage, MailOrContact, SUPPORT_EMAIL } from '@/components/marketing/LegalPage';

export const metadata: Metadata = {
  title: 'Refund & Cancellation Policy',
  description: 'Leadhood payments are not refundable. How subscriptions are cancelled and when a wrong charge is returned.',
  alternates: canonical('/refund-policy'),
};

const LAST_UPDATED = '24 November 2026';

export default function RefundPolicyPage() {
  return (
    <LegalPage
      title="Refund & Cancellation Policy"
      lastUpdated={LAST_UPDATED}
      lead={
        <>
          This policy explains how you can cancel a paid Leadhood plan and what happens to payments
          you have made. Leadhood is operated by {LEGAL_ENTITY.name}, {LEGAL_ENTITY.constitution}.
        </>
      }
    >
      <section className="mkt-legal-section">
        <h2>1. Payments are not refundable</h2>
        <p>
          Payments for Leadhood plans and AI credit packs are not refundable, in India or in any
          other country. Every new workspace gets a free trial, so please try Leadhood before you
          pay. You can cancel a plan at any time (section 3): cancelling stops future charges, and
          the plan keeps working until the end of the period you have already paid for.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>2. Subscriptions</h2>
        <ul>
          <li>
            Paid plans are billed in advance, monthly or yearly. Businesses in India pay in Indian
            Rupees (INR) plus GST. Businesses in every other country pay in US dollars (USD); no
            GST is added.
          </li>
          <li>
            A subscription renews automatically at the end of each billing period until you cancel
            it. We remind workspace admins before a renewal is charged.
          </li>
          <li>Payments are processed securely by Razorpay. We do not store your card details.</li>
        </ul>
      </section>

      <section className="mkt-legal-section">
        <h2>3. Cancelling your plan</h2>
        <ul>
          <li>
            The workspace owner can cancel at any time from the web dashboard (Settings → Plan &amp;
            Billing → Cancel plan).
          </li>
          <li>
            Cancellation stops the next renewal straight away. Your plan stays active until the end
            of the month or year you have already paid for, and you will not be charged again. The
            payment for that period is not returned.
          </li>
          <li>
            Changed your mind? Press Resume plan before the paid period ends; nothing extra is
            charged.
          </li>
          <li>
            After the paid period ends, the workspace moves to a limited state. You can export or
            delete your data as described in our <Link href="/data-deletion">Data Deletion</Link>{' '}
            page.
          </li>
        </ul>
      </section>

      <section className="mkt-legal-section">
        <h2>4. Wrong charges and plan upgrades</h2>
        <p>Money is returned only to correct a charge that should not have happened:</p>
        <ul>
          <li>
            you were charged twice for the same period, or charged after you cancelled: the extra
            charge is returned automatically, no request needed;
          </li>
          <li>
            you upgrade to a bigger plan: the unused days of your old plan are returned
            automatically, so you never pay twice for the same days.
          </li>
        </ul>
        <p>
          Apart from these cases, payments are not returned, including for unused days, seats or
          AI credits. If the Service was unavailable for a long time because of a fault on our
          side, write to us and we will review a fair service credit.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>5. Contact</h2>
        <p>
          {LEGAL_ENTITY.name} (Leadhood)
          <br />
          {LEGAL_ENTITY.address}
          <br />
          {BILLING_EMAIL || SUPPORT_EMAIL ? (
            <>
              Billing: <MailOrContact email={BILLING_EMAIL} /> · Support:{' '}
              <MailOrContact email={SUPPORT_EMAIL} /> · <Link href="/contact">All contact details</Link>
            </>
          ) : (
            <Link href="/contact">All contact details</Link>
          )}
        </p>
      </section>
    </LegalPage>
  );
}
