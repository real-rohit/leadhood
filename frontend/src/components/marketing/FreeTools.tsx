'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react';

/**
 * G9.A3 free tools. They run in the browser only: nothing typed here is sent anywhere.
 */

/** Indian numbers by default: 10 digits get 91 in front; a leading 0 or + is dropped. */
export function waNumber(input: string): string | null {
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

export function waLink(number: string, message: string): string {
  const text = message.trim();
  return `https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="mkt-tool-field">
      <span className="mkt-tool-label">{label}</span>
      {children}
      {hint ? <span className="mkt-tool-hint">{hint}</span> : null}
    </label>
  );
}

export function WhatsAppLinkTool() {
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('Hi, I saw your ad and would like to know more');
  const [copied, setCopied] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const number = waNumber(phone);
  const link = number ? waLink(number, message) : null;

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  const download = () => {
    const c = canvas.current?.querySelector('canvas');
    if (!c) return;
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = 'whatsapp-qr.png';
    a.click();
  };

  return (
    <div className="mkt-tool-card">
      <Field label="Your WhatsApp number" hint="With or without +91. Other countries: include the country code.">
        <input
          className="mkt-tool-input"
          inputMode="tel"
          autoComplete="tel"
          placeholder="98765 43210"
          value={phone}
          onChange={(e) => setPhone(e.currentTarget.value)}
        />
      </Field>
      <Field label="Message the customer starts with" hint="Customers can change it before sending.">
        <textarea className="mkt-tool-input" rows={3} maxLength={500} value={message} onChange={(e) => setMessage(e.currentTarget.value)} />
      </Field>
      {phone && !number ? <p className="mkt-tool-hint">That does not look like a full phone number yet.</p> : null}
      {link ? (
        <div className="mkt-tool-result">
          <div className="mkt-tool-qr" ref={canvas}>
            <QRCodeSVG value={link} size={180} marginSize={2} level="M" title="WhatsApp QR code" />
            <div hidden>
              <QRCodeCanvas value={link} size={1200} marginSize={4} level="M" />
            </div>
          </div>
          <div className="mkt-tool-out">
            <code className="mkt-tool-link">{link}</code>
            <div className="mkt-topic-cta">
              <button type="button" className="mkt-btn mkt-btn-primary" onClick={copy}>
                {copied ? 'Copied' : 'Copy link'}
              </button>
              <button type="button" className="mkt-btn mkt-btn-ghost" onClick={download}>
                Download QR (PNG)
              </button>
              <a href={link} target="_blank" rel="noopener noreferrer" className="mkt-btn mkt-btn-ghost">
                Test it
              </a>
            </div>
          </div>
        </div>
      ) : null}
      <p className="mkt-tool-note">
        One link tells you nothing about where a customer came from. With Leadhood, each post, ad and QR code gets its own link, and every
        enquiry shows which one it came from. <Link href="/features/offline-qr-tracking">See how</Link>.
      </p>
    </div>
  );
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const num = (v: string) => Math.max(0, Number(v.replace(/[^\d.]/g, '')) || 0);

export function LostLeadsTool() {
  const [enquiries, setEnquiries] = useState('200');
  const [unfollowed, setUnfollowed] = useState('30');
  const [closeRate, setCloseRate] = useState('10');
  const [orderValue, setOrderValue] = useState('25000');

  const result = useMemo(() => {
    const e = num(enquiries);
    const u = Math.min(100, num(unfollowed)) / 100;
    const c = Math.min(100, num(closeRate)) / 100;
    const v = num(orderValue);
    const lostEnquiries = e * u;
    const lostOrders = lostEnquiries * c;
    return { lostEnquiries, lostOrders, lostMonth: lostOrders * v, lostYear: lostOrders * v * 12 };
  }, [enquiries, unfollowed, closeRate, orderValue]);

  return (
    <div className="mkt-tool-card">
      <div className="mkt-tool-grid">
        <Field label="WhatsApp enquiries a month">
          <input className="mkt-tool-input" inputMode="numeric" value={enquiries} onChange={(e) => setEnquiries(e.currentTarget.value)} />
        </Field>
        <Field label="% that never get a follow-up" hint="Be honest: chats nobody replied to twice.">
          <input className="mkt-tool-input" inputMode="decimal" value={unfollowed} onChange={(e) => setUnfollowed(e.currentTarget.value)} />
        </Field>
        <Field label="% of followed-up enquiries that order" hint="Your own close rate.">
          <input className="mkt-tool-input" inputMode="decimal" value={closeRate} onChange={(e) => setCloseRate(e.currentTarget.value)} />
        </Field>
        <Field label="Average order value (₹)">
          <input className="mkt-tool-input" inputMode="numeric" value={orderValue} onChange={(e) => setOrderValue(e.currentTarget.value)} />
        </Field>
      </div>
      <div className="mkt-tool-result mkt-tool-figures" aria-live="polite">
        <div>
          <span className="mkt-tool-big">{Math.round(result.lostEnquiries)}</span>
          <span className="mkt-tool-hint">enquiries a month with no follow-up</span>
        </div>
        <div>
          <span className="mkt-tool-big">{result.lostOrders.toFixed(1)}</span>
          <span className="mkt-tool-hint">orders they could have become</span>
        </div>
        <div>
          <span className="mkt-tool-big">{inr(result.lostMonth)}</span>
          <span className="mkt-tool-hint">a month · {inr(result.lostYear)} a year</span>
        </div>
      </div>
      <p className="mkt-tool-note">
        How it is worked out: enquiries × % with no follow-up × your close rate × average order. It assumes those enquiries would order as often
        as the ones you follow up, so treat it as a rough guide, using your own numbers.
      </p>
      <p className="mkt-tool-note">
        Leadhood makes a lead from every WhatsApp enquiry and reminds the right person to follow up. <Link href="/features/ai-sales-agent">See how</Link>.
      </p>
    </div>
  );
}
