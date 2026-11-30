import type { Metadata } from 'next';
import { canonical } from '@/lib/marketing-origin';
import Link from 'next/link';
import { LEGAL_ENTITY, LegalPage, PRIVACY_EMAIL } from '@/components/marketing/LegalPage';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'How Leadhood collects, uses, and protects data in our AI WhatsApp sales platform for businesses.',
  alternates: canonical('/privacy'),
};

const LAST_UPDATED = '11 November 2026';

export default function PrivacyPolicyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      lastUpdated={LAST_UPDATED}
      lead={
        <>
          This Privacy Policy explains how Leadhood (&quot;we&quot;, &quot;us&quot;, or &quot;our&quot;)
          collects, uses, stores, and shares information when you use our website, web dashboard,
          and mobile applications (together, the &quot;Service&quot;).
        </>
      }
    >
      <section className="mkt-legal-section">
        <h2>1. Who we are</h2>
        <p>
          Leadhood is an AI platform for sales teams. It helps organizations manage WhatsApp and
          other messaging conversations, leads, tasks, products, and related sales workflows.
        </p>
        <p>
          Leadhood is operated by <strong>{LEGAL_ENTITY.name}</strong>, {LEGAL_ENTITY.constitution},
          with its principal place of business at {LEGAL_ENTITY.address}.
        </p>
        <p>
          For privacy questions, contact us at <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>2. Our role: controller and processor</h2>
        <p>
          For account information about the businesses and people who sign up for Leadhood, we act
          as the data controller.
        </p>
        <p>
          For data that a business customer brings into Leadhood about its own customers and
          leads — for example WhatsApp conversations, contact details, and business records — the
          business customer is the controller and we process that data on its behalf and on its
          instructions, only to provide the Service to that business.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>3. Information we collect</h2>
        <p>Depending on how you use the Service, we may collect:</p>
        <ul>
          <li>
            <strong>Account information</strong> — name, email, phone number, role, organization
            details, and authentication credentials.
          </li>
          <li>
            <strong>Business data</strong> — leads, customers, notes, tasks, products,
            catalogues, pipeline stages, and similar records you or your team enter.
          </li>
          <li>
            <strong>Messaging content</strong> — messages, media, labels, and conversation metadata
            from channels you connect (for example the WhatsApp Business Platform).
          </li>
          <li>
            <strong>Call-related data (mobile)</strong> — if you enable call-recording features, we
            may process call metadata and audio files you import or auto-upload, and match them to
            leads or chats. Recordings used as internal notes are not sent to customers unless you
            explicitly choose to share them.
          </li>
          <li>
            <strong>Device &amp; usage data</strong> — app version, device type, approximate
            diagnostics, crash logs, and IP address needed to operate and secure the Service.
          </li>
          <li>
            <strong>Permissions you grant</strong> — on mobile, permissions such as notifications,
            microphone, camera, media/files, phone state, or call log only when needed for features
            you enable (for example attaching media or importing call recordings).
          </li>
        </ul>
      </section>

      <section className="mkt-legal-section">
        <h2>4. Data we receive from Meta (WhatsApp, Facebook, Instagram)</h2>
        <p>
          Leadhood is a technology provider on the Meta platform. When a business connects its
          WhatsApp Business Account, Facebook Page, Instagram account, or ad account to Leadhood (for
          example through Meta&apos;s Embedded Signup or Facebook Login for Business), and grants
          the requested permissions, we receive through Meta&apos;s APIs:
        </p>
        <ul>
          <li>
            Business asset identifiers — business portfolio ID and name, WhatsApp Business Account
            ID, phone number ID, display name, Page, Instagram and ad account IDs, and the access
            tokens needed to call the APIs.
          </li>
          <li>
            Messages and media sent to and from the connected WhatsApp number, delivery and read
            statuses, and the contact&apos;s WhatsApp profile name and phone number.
          </li>
          <li>Message templates, their approval status, and quality / messaging-limit signals.</li>
          <li>
            <strong>Facebook Pages and Messenger</strong> — the Pages the business chose, messages
            and media people send to the Page, the sender&apos;s Page-scoped ID, name and profile
            picture, comments on the Page&apos;s posts, and the posts the business publishes from
            Leadhood.
          </li>
          <li>
            <strong>Instagram</strong> — the professional account&apos;s ID, username and profile,
            direct messages and story replies sent to it, comments on its posts, the posts, reels
            and stories the business publishes from Leadhood, and account and post insights (reach,
            views, interactions, follower counts).
          </li>
          <li>
            <strong>Public Instagram content</strong> — where the business switches these features
            on, public posts for hashtags it follows and the public profile and recent posts of
            competitor business accounts it names (caption, like and comment counts, link). We do
            not receive who posted a hashtag post or any private content.
          </li>
          <li>
            <strong>Ads</strong> — the ad accounts the business chose, its campaigns, ad sets and
            ads, their spend and results, and the ad a chat or lead came from.
          </li>
          <li>
            <strong>Lead forms</strong> — the Page&apos;s instant forms and each submission (for
            example name, phone number, email, city and the answers to the form&apos;s questions).
          </li>
          <li>
            <strong>Catalogs and datasets</strong> — the IDs and names of the product catalogs and
            datasets (pixels) the business chose.
          </li>
        </ul>
        <p>We use data received from Meta only to provide the Service to the business that connected it:</p>
        <ul>
          <li>to send and receive WhatsApp messages and templates on that business&apos;s behalf;</li>
          <li>
            to show Messenger and Instagram messages and comments in that business&apos;s inbox, and
            send the replies its team or its AI assistant writes;
          </li>
          <li>to publish and schedule the posts, reels and stories the business creates;</li>
          <li>
            to turn lead form submissions and ad chats into leads in that business&apos;s Leadhood workspace and
            send the first reply it has set up;
          </li>
          <li>
            to show ad spend, cost per lead and results per campaign, and to create, boost or pause
            ads in the business&apos;s own ad account when it asks us to;
          </li>
          <li>
            to show conversations, leads, and reports inside that business&apos;s own Leadhood
            workspace;
          </li>
          <li>to run the AI-assisted replies and follow-ups the business has switched on.</li>
        </ul>
        <p>
          <strong>Data we send to Meta for a business.</strong> When a business switches these
          features on, we send to that business&apos;s own Meta assets: its product names, photos
          and prices (catalog sync); lead and order results such as &quot;qualified&quot; or
          &quot;purchase&quot; with the order value, the Meta lead or click ID, and a hashed phone
          number or email (Conversions API); and hashed phone numbers of its own leads and
          customers for its custom audiences (to find similar people or to keep existing customers
          out of its ads). Phone numbers and emails are hashed with SHA-256 before they leave
          Leadhood. The business is responsible for having its customers&apos; permission for this
          use. These features are off until the business turns them on.
        </p>
        <p>
          We do <strong>not</strong> sell data received from Meta, use it for our own advertising
          or to build profiles for any other customer, or share it with any other business. One
          business&apos;s data is never visible to another business on Leadhood. Our use of
          information received from Meta complies with the{' '}
          <a href="https://developers.facebook.com/terms" target="_blank" rel="noopener noreferrer">
            Meta Platform Terms
          </a>{' '}
          and{' '}
          <a
            href="https://developers.facebook.com/devpolicy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Developer Policies
          </a>
          .
        </p>
        <p>
          A business can disconnect Leadhood at any time — in Leadhood (Social Media → Settings →
          Meta connection → Disconnect, and remove a Page, Instagram account or WhatsApp number in
          its own settings), or from Meta Business Settings → Integrations / Connected apps. When
          it does, we stop calling Meta&apos;s APIs for that asset and delete its stored access
          token. See our <Link href="/data-deletion">Data Deletion Instructions</Link>.
        </p>
      </section>

      <section className="mkt-legal-section" id="browser-extension">
        <h2>4A. Leadhood Capture browser extension</h2>
        <p>
          Leadhood Capture is our Chrome extension. It works only for a signed-in member of a
          Leadhood organization and only does what that person starts or approves from its side
          panel.
        </p>
        <ul>
          <li>
            <strong>What it reads:</strong> the content of the page you ask it to work on (for
            example a supplier page, a list you capture, an IndiaMART BuyLeads page, a LinkedIn
            profile or a social post), the address and title of that tab, and the text you type in
            the side panel.
          </li>
          <li>
            <strong>What it sends to Leadhood:</strong> the rows, supplier or lead details and
            BuyLead cards you capture; your chat messages and the page context needed to answer
            them; and, when you use Browser hands, the steps taken and screenshots of the page,
            with text fields blurred. Screenshots are kept for 30 days.
          </li>
          <li>
            <strong>What it does not collect:</strong> your browsing history, pages you do not ask
            it to work on, passwords, or payment details. It never works on banking, payment, mail,
            password-manager or government-ID sites.
          </li>
          <li>
            <strong>Sign-in:</strong> it stores a Leadhood sign-in token and a device key in the
            extension&apos;s own storage so your browser can prove it is yours.
          </li>
          <li>
            <strong>Use and sharing:</strong> the data is used only to provide these features to
            your organization. It is not sold, not used for advertising, and not used to decide
            creditworthiness. Text may be processed by our AI providers (see Section 6) only to
            answer your request. Our use of information received from the extension follows the
            Chrome Web Store User Data Policy, including the Limited Use requirements.
          </li>
          <li>
            <strong>Control:</strong> disconnect the browser in the side panel or in Leadhood
            (Browser hands), or remove the extension. Data already saved follows Sections 7 and 8.
          </li>
        </ul>
      </section>

      <section className="mkt-legal-section">
        <h2>5. How we use information</h2>
        <p>We use information to:</p>
        <ul>
          <li>Provide, maintain, and improve the sales and messaging features</li>
          <li>Power AI-assisted replies, summaries, lead intelligence, and related tools</li>
          <li>Authenticate users, enforce roles, and secure accounts</li>
          <li>Send product notifications, reminders, and service communications</li>
          <li>Provide customer support and investigate abuse or security issues</li>
          <li>Comply with legal obligations</li>
        </ul>
        <p>
          Conversation content sent to AI model providers is used only to generate output for the
          business that owns it, under those providers&apos; paid API terms.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>6. Sharing of information</h2>
        <p>We do not sell your personal information. We may share data with:</p>
        <ul>
          <li>
            <strong>Service providers</strong> — hosting, storage, email, analytics, and AI
            processing vendors who process data on our instructions and under confidentiality
            obligations
          </li>
          <li>
            <strong>Messaging / channel providers</strong> — such as Meta (WhatsApp, Facebook,
            Instagram), as needed to send and receive messages
          </li>
          <li>
            <strong>Your organization</strong> — administrators and authorized teammates in your
            workspace can access business and conversation data according to their roles
          </li>
          <li>
            <strong>Legal authorities</strong> — when required by law or to protect rights, safety,
            and security
          </li>
        </ul>
      </section>

      <section className="mkt-legal-section">
        <h2>7. Data retention</h2>
        <p>
          We retain account and business data for as long as your organization uses the Service. When a
          business closes its workspace or asks us to delete its data, we delete it from our active
          systems within 30 days, and from backups within 90 days, unless we must keep certain
          records longer to meet a legal obligation.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>8. Data deletion</h2>
        <p>
          You can ask us to delete your data at any time. See our{' '}
          <Link href="/data-deletion">Data Deletion Instructions</Link> for the steps, or email{' '}
          <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>. If you are a customer of a
          business that uses Leadhood, please contact that business first; we will assist it with
          your request.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>9. Security</h2>
        <p>
          We use industry-standard measures such as encryption in transit, role-based access
          controls, and authenticated APIs. No method of
          transmission or storage is 100% secure; please use strong passwords and limit access
          within your organization. If we become aware of a breach affecting your data, we will
          notify affected businesses without undue delay.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>10. Your choices and rights</h2>
        <p>Depending on applicable law, you may request to:</p>
        <ul>
          <li>Access or update account profile information</li>
          <li>Export or delete business records (via product features or by contacting us)</li>
          <li>Disconnect WhatsApp, Facebook, or Instagram assets from Leadhood</li>
          <li>Revoke mobile permissions in your device settings</li>
          <li>Disable optional features such as auto-upload of call recordings</li>
        </ul>
        <p>
          Organization admins control teammate access and connected channels. Contact{' '}
          <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a> for privacy requests.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>11. Children</h2>
        <p>
          The Service is intended for business use and is not directed to children under 16. We do
          not knowingly collect personal information from children.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>12. International processing</h2>
        <p>
          Data may be processed and stored in India and/or other countries where we or our
          providers operate. By using the Service, you understand that your information may be
          transferred to those locations.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>13. Changes to this policy</h2>
        <p>
          We may update this Privacy Policy from time to time. We will post the updated version on
          this page and revise the &quot;Last updated&quot; date. Continued use of the Service after
          changes means you accept the updated policy.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>14. Contact</h2>
        <p>
          {LEGAL_ENTITY.name} (Leadhood) — Privacy inquiries
          <br />
          {LEGAL_ENTITY.address}
          <br />
          Email: <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>
        </p>
      </section>
    </LegalPage>
  );
}
