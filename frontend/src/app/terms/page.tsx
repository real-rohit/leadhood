import type { Metadata } from 'next';
import { canonical } from '@/lib/marketing-origin';
import Link from 'next/link';
import { LEGAL_ENTITY, LegalPage, SUPPORT_EMAIL } from '@/components/marketing/LegalPage';

export const metadata: Metadata = {
  title: 'Terms of Service',
  description: 'The terms that govern use of Leadhood, the AI WhatsApp sales platform for businesses.',
  alternates: canonical('/terms'),
};

const LAST_UPDATED = '11 November 2026';

export default function TermsOfServicePage() {
  return (
    <LegalPage
      title="Terms of Service"
      lastUpdated={LAST_UPDATED}
      lead={
        <>
          These Terms of Service (&quot;Terms&quot;) govern your use of Leadhood&apos;s website, web
          dashboard, and mobile applications (the &quot;Service&quot;). Leadhood is operated by{' '}
          {LEGAL_ENTITY.name}, {LEGAL_ENTITY.constitution}{' '}(&quot;we&quot;, &quot;us&quot;). By
          creating an account or using the Service, you agree to these Terms on behalf of yourself
          and the business you represent.
        </>
      }
    >
      <section className="mkt-legal-section">
        <h2>1. The Service</h2>
        <p>
          Leadhood is an AI platform for sales teams that lets a business manage WhatsApp and other messaging
          conversations, leads, follow-ups, products, and reports, with optional AI-assisted
          replies and automation. Features may change over time as we improve the Service.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>2. Accounts</h2>
        <ul>
          <li>You must be at least 18 and authorised to act for the business that signs up.</li>
          <li>
            You are responsible for the accuracy of your account details, for keeping login
            credentials secure, and for everything done under your workspace.
          </li>
          <li>
            Workspace admins decide which teammates get access and with which roles. Tell us
            promptly at <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> if you suspect
            unauthorised use.
          </li>
        </ul>
      </section>

      <section className="mkt-legal-section">
        <h2>3. Connecting WhatsApp and other Meta products</h2>
        <p>
          When you connect a WhatsApp Business Account, Facebook Page, Instagram account, or ad
          account to Leadhood, you authorise us to access it through Meta&apos;s APIs on your behalf,
          only to provide the Service to you. You remain the owner of those assets and can
          disconnect them at any time.
        </p>
        <p>
          Depending on what you connect and switch on, this includes reading and replying to
          messages and comments, publishing your posts, reading your lead forms, ads and insights,
          creating, boosting or pausing ads in your ad account, syncing your products to your Meta
          catalog, and sending lead results and hashed customer phone numbers to your own Meta
          datasets and custom audiences. Ad spend is charged by Meta to your ad account. You are
          responsible for the content you publish, for your ads following Meta&apos;s Advertising
          Standards, and for having your customers&apos; permission where their details are used
          for your ads.
        </p>
        <p>
          Your use of WhatsApp through Leadhood is also subject to Meta&apos;s terms, including the{' '}
          <a
            href="https://www.whatsapp.com/legal/business-terms"
            target="_blank"
            rel="noopener noreferrer"
          >
            WhatsApp Business Terms of Service
          </a>{' '}
          and the{' '}
          <a
            href="https://business.whatsapp.com/policy"
            target="_blank"
            rel="noopener noreferrer"
          >
            WhatsApp Business Messaging Policy
          </a>
          . Meta may charge your business for conversations or messages according to its pricing;
          those charges are separate from Leadhood&apos;s fees unless we agree otherwise in writing.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>4. Acceptable use</h2>
        <p>You agree that you will not use the Service to:</p>
        <ul>
          <li>
            message people who have not opted in to hear from your business, or keep messaging
            people who have asked you to stop;
          </li>
          <li>send spam, misleading content, or anything unlawful, abusive, or infringing;</li>
          <li>
            sell or promote goods and services that Meta&apos;s Commerce Policy or Indian law
            prohibits;
          </li>
          <li>
            collect sensitive data (such as payment card numbers or government ID numbers) over
            chat in ways that break applicable law or Meta policy;
          </li>
          <li>
            attempt to break, overload, reverse engineer, or gain unauthorised access to the
            Service or to other customers&apos; data.
          </li>
        </ul>
        <p>
          We may suspend a workspace that puts the Service, other customers, or a connected
          WhatsApp number at risk, and will tell you why where we reasonably can.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>5. Your data</h2>
        <p>
          You own the data you and your customers put into Leadhood. You give us permission to host,
          process, and display it only as needed to run the Service for you, as described in our{' '}
          <Link href="/privacy">Privacy Policy</Link>. You are responsible for having a lawful basis
          to collect and message the contacts you store in Leadhood.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>6. AI features</h2>
        <p>
          AI-generated replies, summaries, and suggestions can be wrong. You decide which AI
          features are switched on and remain responsible for messages sent from your business,
          including messages the AI sends automatically under rules you configure. Review the
          AI&apos;s settings and outputs regularly.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>7. Fees</h2>
        <p>
          Paid plans are billed in advance, monthly or yearly, as agreed at signup or in your order.
          For businesses in India, fees are in Indian Rupees and exclusive of applicable taxes
          (including GST). For businesses in every other country, fees are in US dollars and no GST
          is added. Subscriptions renew automatically until cancelled, and online payments are
          processed by Razorpay. Payments are not refundable; you can cancel at any time and the
          plan runs to the end of the paid period. If payment is overdue, we may limit the
          workspace after giving notice. Cancellations follow our{' '}
          <Link href="/refund-policy">Refund &amp; Cancellation Policy</Link>.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>8. Availability and changes</h2>
        <p>
          We work to keep the Service available but do not guarantee it will be uninterrupted or
          error-free. Third-party services the Service depends on — including Meta&apos;s APIs —
          may change or become unavailable, which can affect features.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>9. Termination</h2>
        <p>
          You can stop using the Service and close your workspace at any time. We may end or
          suspend access for a serious or repeated breach of these Terms. After closure, we delete
          workspace data as described in our <Link href="/data-deletion">Data Deletion</Link> page.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>10. Disclaimers and limitation of liability</h2>
        <p>
          The Service is provided &quot;as is&quot;. To the extent permitted by law, we are not
          liable for indirect or consequential losses, lost profits, or lost business, and our total
          liability for any claim is limited to the fees you paid us for the Service in the three
          months before the claim arose.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>11. Governing law</h2>
        <p>
          These Terms are governed by the laws of India. Courts at Ajmer, Rajasthan have exclusive
          jurisdiction over any dispute arising from them.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>12. Changes to these Terms</h2>
        <p>
          We may update these Terms from time to time. We will post the new version on this page
          and revise the &quot;Last updated&quot; date; for material changes we will also notify
          workspace admins. Continued use after changes means you accept the updated Terms.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>13. Contact</h2>
        <p>
          {LEGAL_ENTITY.name} (Leadhood)
          <br />
          {LEGAL_ENTITY.address}
          <br />
          Email: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
        </p>
      </section>
    </LegalPage>
  );
}
