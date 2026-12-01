import type { ReactNode } from 'react';
import Link from 'next/link';
import '@/app/marketing.css';
import { mktFontVars } from '@/app/marketing-fonts';
import { SiteLanguage } from '@/components/marketing/SiteLanguage';

/** Legal entity behind Leadhood — must match the Meta business verification records. */
export const LEGAL_ENTITY = {
  name: 'STONE EXPERT',
  constitution: 'a partnership firm registered in India',
  address:
    'Khasra No 458, 241/10, Makrana Road, Khatoli, Kalidungri, Kishangarh, Ajmer, Rajasthan 305801, India',
  website: (process.env.NEXT_PUBLIC_MARKETING_ORIGIN || 'https://leadhood-web.onrender.com').replace(/\/+$/, ''),
  gstin: '08AFJFS3254C1Z1',
} as const;

export const PRIVACY_EMAIL = process.env.NEXT_PUBLIC_PRIVACY_EMAIL || '';
export const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || '';
export const BILLING_EMAIL = process.env.NEXT_PUBLIC_BILLING_EMAIL || '';
/** Support phone shown on Contact Us (Razorpay checks it). */
export const SUPPORT_PHONE = process.env.NEXT_PUBLIC_SUPPORT_PHONE || '+91 92570 46210';

export function MailOrContact({
  email,
  label = 'our Contact page',
}: {
  email: string;
  label?: string;
}) {
  if (email) return <a href={`mailto:${email}`}>{email}</a>;
  return <Link href="/contact">{label}</Link>;
}

export function LegalPage({
  title,
  lastUpdated,
  lead,
  children,
}: {
  title: string;
  lastUpdated: string;
  lead: ReactNode;
  children: ReactNode;
}) {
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
              Lead<span>hood</span>
            </span>
          </Link>
          <div className="mkt-nav-cta">
            <SiteLanguage />
            <Link href="/" className="mkt-btn mkt-btn-ghost">
              Home
            </Link>
            <Link href="/login" className="mkt-btn mkt-btn-primary">
              Login
            </Link>
          </div>
        </div>
      </header>

      <main className="mkt-legal-main">
        <p className="mkt-kicker">Legal</p>
        <h1 className="mkt-legal-title">{title}</h1>
        <p className="mkt-legal-meta">Last updated: {lastUpdated}</p>
        <p className="mkt-section-lead">{lead}</p>
        {children}
      </main>

      <footer className="mkt-footer" style={{ maxWidth: 800 }}>
        <div>
          <Link href="/">← Back to home</Link>
          <br />
          <Link href="/privacy">Privacy Policy</Link> · <Link href="/terms">Terms of Service</Link> ·{' '}
          <Link href="/data-deletion">Data Deletion</Link>
          <br />
          <Link href="/refund-policy">Refund &amp; Cancellation</Link> ·{' '}
          <Link href="/shipping-policy">Shipping &amp; Delivery</Link> · <Link href="/contact">Contact Us</Link>
          <br />© {new Date().getFullYear()} Leadhood · a product of {LEGAL_ENTITY.name}
        </div>
      </footer>
    </div>
  );
}
