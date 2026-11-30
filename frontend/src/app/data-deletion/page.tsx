import type { Metadata } from 'next';
import Link from 'next/link';
import { LEGAL_ENTITY, LegalPage, PRIVACY_EMAIL } from '@/components/marketing/LegalPage';

export const metadata: Metadata = {
  title: 'Data Deletion Instructions',
  description: 'How to remove Leadhood access and request deletion of your data.',
};

const LAST_UPDATED = '11 November 2026';

export default function DataDeletionPage() {
  return (
    <LegalPage
      title="Data Deletion Instructions"
      lastUpdated={LAST_UPDATED}
      lead={
        <>
          This page explains how to disconnect Leadhood from your WhatsApp, Facebook, or Instagram
          assets and how to ask us to delete the data we hold about you or your business.
        </>
      }
    >
      <section className="mkt-legal-section">
        <h2>Delete your account in the app</h2>
        <p>
          In the Leadhood mobile app, open <strong>Settings</strong>, tap{' '}
          <strong>Delete account</strong>, and enter your password to confirm. Your login,
          name and email are removed immediately and you are signed out everywhere. If you are the
          only member of your workspace, the workspace is closed with your account. If you are the
          only owner of a workspace that still has other members, make another member an owner (or
          remove the others) first. To also remove a workspace&apos;s business data, use the
          request process below.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>1. Disconnect Leadhood from your Meta assets</h2>
        <p>You can remove Leadhood&apos;s access at any time, in any of these places:</p>
        <ul>
          <li>
            <strong>In Leadhood</strong> — an owner or admin opens Social Media → Settings → Meta
            connection and presses <strong>Disconnect</strong>. This removes the Facebook sign-in
            used for ads, lead forms, catalog and Conversions API. To remove a Facebook Page, an
            Instagram account or a WhatsApp number, delete it in its own tab (Social Media →
            Facebook / Instagram / WhatsApp numbers); its access token is deleted with it.
          </li>
          <li>
            <strong>Meta Business Settings</strong> — go to{' '}
            <a href="https://business.facebook.com/settings" target="_blank" rel="noopener noreferrer">
              business.facebook.com/settings
            </a>{' '}
            → Integrations → Connected apps, select <strong>Leadhood</strong>, and remove it.
          </li>
          <li>
            <strong>Your Facebook account</strong>{' '}— go to Settings &amp; privacy → Settings →
            Apps and websites (Business integrations), find <strong>Leadhood</strong>, and click{' '}
            <strong>Remove</strong>.
          </li>
        </ul>
        <p>
          Once access is removed, we can no longer read or send messages, posts, comments, ads,
          lead forms or catalog data for that account, and we delete the stored access tokens.
          Data already saved in your workspace (chats, leads, ad reports) stays until you ask us to
          delete it as described below.
        </p>
        <p>
          Product catalogs, custom audiences and conversion events that Leadhood created in your own
          Meta account at your request stay in your Meta account. You can delete them in Meta
          Commerce Manager, Ads Manager → Audiences, and Events Manager.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>2. Ask us to delete your data</h2>
        <p>
          Email <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a> with the subject{' '}
          <strong>&quot;Data deletion request&quot;</strong> and include:
        </p>
        <ul>
          <li>your business name and the email or phone number used on Leadhood;</li>
          <li>
            the WhatsApp number, Facebook Page, Instagram account, or ad account the request is
            about, if any;
          </li>
          <li>whether you want the whole workspace deleted or only specific contacts or data.</li>
        </ul>
        <p>
          We will confirm receipt within 3 business days and may ask you to verify that you control
          the account before we act.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>3. What we delete and when</h2>
        <ul>
          <li>
            <strong>Within 30 days</strong> of a confirmed request we delete, from our active
            systems, the workspace&apos;s conversations and media (WhatsApp, Messenger and
            Instagram), comments, contacts and leads, lead form submissions, ad and insights
            reports, business records, uploaded files, connected-account tokens, and user accounts.
          </li>
          <li>
            <strong>Within 90 days</strong> those records also expire from our backups.
          </li>
          <li>
            We may keep a minimal record that the request was completed, and invoices or other
            records we must keep under Indian tax or other law, for as long as that law requires.
          </li>
        </ul>
        <p>We will email you once the deletion is complete.</p>
      </section>

      <section className="mkt-legal-section">
        <h2>4. If you are a customer of a business using Leadhood</h2>
        <p>
          If you chatted with a business that uses Leadhood, that business controls your
          conversation data. Please ask that business to delete it; you can also email us at{' '}
          <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a> with the business name and your
          phone number, and we will pass the request on and help the business complete it.
        </p>
      </section>

      <section className="mkt-legal-section">
        <h2>5. More information</h2>
        <p>
          See our <Link href="/privacy">Privacy Policy</Link> for how we handle data, or contact{' '}
          {LEGAL_ENTITY.name} (Leadhood), {LEGAL_ENTITY.address}.
        </p>
      </section>
    </LegalPage>
  );
}
