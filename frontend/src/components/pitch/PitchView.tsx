'use client';

import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useT } from '@/i18n/app';
import type { PitchBlock, PitchTheme } from '@/services/pitch.service';
import './pitch-view.css';

type Rec = Record<string, unknown>;

const s = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const arr = <T = Rec,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const ACCENT_RE = /^#[0-9a-f]{6}$/i;

/** Plain text with its line breaks; a blank line starts a new paragraph. */
function Paras({ text, className }: { text: string; className?: string }) {
  if (!text) return null;
  return (
    <>
      {text.split(/\n{2,}/).map((p, i) => (
        <p key={i} className={className}>{p}</p>
      ))}
    </>
  );
}

function Link({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  if (!href) return null;
  const external = /^https?:/i.test(href);
  return (
    <a href={href} className={className} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
      {children}
    </a>
  );
}

function money(value: number, currency: string): string {
  const abs = Math.abs(value).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  return `${value < 0 ? '−' : ''}${currency}${abs}`;
}

function qtyText(value: number): string {
  return value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function BlockHead({ b }: { b: PitchBlock }) {
  const eyebrow = s(b.eyebrow);
  const title = s(b.title);
  const intro = s(b.intro);
  if (!eyebrow && !title && !intro) return null;
  return (
    <header className="pv-head">
      {eyebrow && <p className="pv-eyebrow">{eyebrow}</p>}
      {title && <h2 className="pv-title">{title}</h2>}
      {intro && <Paras text={intro} className="pv-intro" />}
    </header>
  );
}

function Hero({ b, clientName }: { b: PitchBlock; clientName: string }) {
  const { t } = useT();
  const stats = arr(b.stats);
  const ctas = arr(b.ctas);
  const tags = arr<string>(b.tags);
  return (
    <div className="pv-hero">
      <p className="pv-hero-for">{s(b.preparedFor) || t('webPitch.view.preparedFor', { name: clientName })}</p>
      {tags.length > 0 && (
        <ul className="pv-tags">
          {tags.map((tag, i) => <li key={i}>{tag}</li>)}
        </ul>
      )}
      {s(b.eyebrow) && <p className="pv-eyebrow">{s(b.eyebrow)}</p>}
      <h1 className="pv-hero-title">{s(b.title) || clientName}</h1>
      {s(b.subtitle) && <Paras text={s(b.subtitle)} className="pv-hero-sub" />}
      {s(b.intro) && <Paras text={s(b.intro)} className="pv-intro" />}
      {ctas.length > 0 && (
        <div className="pv-ctas">
          {ctas.map((c, i) => (
            <Link key={i} href={s(c.href)} className={i === 0 ? 'pv-btn pv-btn-main' : 'pv-btn'}>{s(c.label)}</Link>
          ))}
        </div>
      )}
      {stats.length > 0 && <Stats items={stats} />}
    </div>
  );
}

function Stats({ items }: { items: Rec[] }) {
  return (
    <dl className="pv-stats">
      {items.map((it, i) => (
        <div key={i} className="pv-stat">
          <dt>{s(it.value)}</dt>
          <dd>{s(it.label)}</dd>
        </div>
      ))}
    </dl>
  );
}

function TextBlock({ b }: { b: PitchBlock }) {
  return (
    <div className="pv-text">
      {arr<string>(b.paragraphs).map((p, i) => <Paras key={i} text={p} />)}
      {s(b.quote) && <blockquote className="pv-quote">{s(b.quote)}</blockquote>}
    </div>
  );
}

function Cards({ b }: { b: PitchBlock }) {
  return (
    <ul className="pv-cards">
      {arr(b.items).map((it, i) => (
        <li key={i} className="pv-card">
          {s(it.tag) && <p className="pv-card-tag">{s(it.tag)}</p>}
          {s(it.title) && <h3 className="pv-card-title">{s(it.title)}</h3>}
          {s(it.body) && <Paras text={s(it.body)} className="pv-card-body" />}
          {s(it.href) && <Link href={s(it.href)} className="pv-card-link">{s(it.linkLabel) || '→'}</Link>}
        </li>
      ))}
    </ul>
  );
}

function Steps({ b }: { b: PitchBlock }) {
  return (
    <ol className="pv-steps">
      {arr(b.items).map((it, i) => (
        <li key={i} className="pv-step">
          <span className="pv-step-label">{s(it.label) || String(i + 1)}</span>
          {s(it.title) && <h3 className="pv-step-title">{s(it.title)}</h3>}
          {s(it.body) && <Paras text={s(it.body)} className="pv-step-body" />}
        </li>
      ))}
    </ol>
  );
}

function Table({ b }: { b: PitchBlock }) {
  const columns = arr<string>(b.columns);
  const rows = arr<string[]>(b.rows);
  const hl = s(b.highlight);
  const bold = (i: number, len: number) => (hl === 'first' && i === 0) || (hl === 'last' && i === len - 1);
  return (
    <div className="pv-table-wrap">
      <table className="pv-table">
        {columns.length > 0 && (
          <thead>
            <tr>{columns.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr>
          </thead>
        )}
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri}>
              {r.map((c, ci) => (ci === 0 ? (
                <th key={ci} scope="row" className={bold(ci, r.length) ? 'pv-strong' : undefined}>{c}</th>
              ) : (
                <td key={ci} className={bold(ci, r.length) ? 'pv-strong' : undefined}>{c}</td>
              )))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Compare({ b }: { b: PitchBlock }) {
  const { t } = useT();
  const before = s(b.beforeLabel) || t('webPitch.view.before');
  const after = s(b.afterLabel) || t('webPitch.view.after');
  return (
    <div className="pv-compare">
      <div className="pv-compare-head" aria-hidden="true">
        <span />
        <span className="pv-compare-before">{before}</span>
        <span className="pv-compare-after">{after}</span>
      </div>
      {arr(b.rows).map((r, i) => (
        <div key={i} className="pv-compare-row">
          <h3 className="pv-compare-area">{s(r.area)}</h3>
          <div className="pv-compare-cell pv-compare-before">
            <span className="pv-compare-label">{before}</span>
            <p>{s(r.before)}</p>
          </div>
          <div className="pv-compare-cell pv-compare-after">
            <span className="pv-compare-label">{after}</span>
            <p>{s(r.after)}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function Calculator({ b }: { b: PitchBlock }) {
  const { t } = useT();
  const items = arr(b.items);
  const adjustments = arr(b.adjustments);
  const currency = s(b.currency) || '₹';
  const showPrev = items.some((it) => n(it.prevQty) !== null);
  const [qty, setQty] = useState<string[]>(() => items.map((it) => String(n(it.qty) ?? 0)));
  const [done, setDone] = useState(false);

  const lines = items.map((it, i) => {
    const q = Number(qty[i]);
    const thisQty = Number.isFinite(q) && q >= 0 ? q : 0;
    const rate = n(it.rate) ?? 0;
    const prev = n(it.prevQty) ?? 0;
    return { thisQty, rate, prev, amount: rate * thisQty };
  });
  const gross = lines.reduce((sum, l) => sum + l.amount, 0);
  const adj = adjustments.map((a) => {
    const value = (gross * (n(a.percent) ?? 0)) / 100;
    return { label: s(a.label), value: s(a.kind) === 'less' ? -value : value };
  });
  const net = gross + adj.reduce((sum, a) => sum + a.value, 0);

  return (
    <div className="pv-calc">
      <div className="pv-table-wrap">
        <table className="pv-table pv-calc-table">
          <thead>
            <tr>
              <th scope="col">{t('webPitch.view.item')}</th>
              <th scope="col">{t('webPitch.view.unit')}</th>
              <th scope="col" className="pv-num">{t('webPitch.view.rate')}</th>
              {showPrev && <th scope="col" className="pv-num">{t('webPitch.view.prevQty')}</th>}
              <th scope="col" className="pv-num">{s(b.qtyLabel) || t('webPitch.view.qty')}</th>
              {showPrev && <th scope="col" className="pv-num">{t('webPitch.view.uptoQty')}</th>}
              <th scope="col" className="pv-num">{t('webPitch.view.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i}>
                <th scope="row">{s(it.name)}</th>
                <td>{s(it.unit)}</td>
                <td className="pv-num">{money(lines[i].rate, currency)}</td>
                {showPrev && <td className="pv-num">{qtyText(lines[i].prev)}</td>}
                <td className="pv-num">
                  <input
                    className="pv-qty"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    value={qty[i]}
                    aria-label={`${s(b.qtyLabel) || t('webPitch.view.qty')}: ${s(it.name)}`}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      setQty((p) => p.map((x, j) => (j === i ? v : x)));
                      setDone(false);
                    }}
                  />
                </td>
                {showPrev && <td className="pv-num">{qtyText(lines[i].prev + lines[i].thisQty)}</td>}
                <td className="pv-num">{money(lines[i].amount, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="pv-calc-sum">
        <div><dt>{t('webPitch.view.gross')}</dt><dd>{money(gross, currency)}</dd></div>
        {adj.map((a, i) => (
          <div key={i}><dt>{a.label}</dt><dd>{a.value < 0 ? `− ${money(-a.value, currency)}` : `+ ${money(a.value, currency)}`}</dd></div>
        ))}
        <div className="pv-calc-net"><dt>{s(b.totalLabel) || t('webPitch.view.net')}</dt><dd>{money(net, currency)}</dd></div>
      </dl>
      {s(b.buttonLabel) && (
        <button type="button" className="pv-btn pv-btn-main" onClick={() => setDone(true)}>{s(b.buttonLabel)}</button>
      )}
      {done && s(b.doneMessage) && (
        <p className="pv-calc-done" role="status">{s(b.doneMessage).replaceAll('{total}', money(net, currency))}</p>
      )}
    </div>
  );
}

function Dashboard({ b }: { b: PitchBlock }) {
  const kpis = arr(b.kpis);
  const [open, setOpen] = useState(0);
  const d = kpis[open];
  const columns = arr<string>(d?.columns);
  const rows = arr<string[]>(d?.rows);
  return (
    <div className="pv-dash">
      <div className="pv-kpis">
        {kpis.map((k, i) => (
          <button
            key={i}
            type="button"
            className={`pv-kpi pv-tone-${s(k.tone) || 'neutral'}`}
            aria-pressed={i === open}
            onClick={() => setOpen(i)}
          >
            <span className="pv-kpi-label">{s(k.label)}</span>
            <span className="pv-kpi-value">{s(k.value)}</span>
            {s(k.sub) && <span className="pv-kpi-sub">{s(k.sub)}</span>}
          </button>
        ))}
      </div>
      {d && (s(d.detailTitle) || s(d.insight) || rows.length > 0 || s(d.action)) && (
        <div className="pv-detail" aria-live="polite">
          {s(d.detailTitle) && <h3 className="pv-detail-title">{s(d.detailTitle)}</h3>}
          {s(d.insight) && <Paras text={s(d.insight)} className="pv-detail-text" />}
          {rows.length > 0 && <Table b={{ id: 'detail', type: 'table', columns, rows }} />}
          {s(d.action) && <p className="pv-detail-action">{s(d.action)}</p>}
        </div>
      )}
    </div>
  );
}

function Roles({ b }: { b: PitchBlock }) {
  const { t } = useT();
  return (
    <div className="pv-roles">
      {arr(b.groups).map((g, gi) => (
        <section key={gi} className="pv-role-group">
          {s(g.name) && <h3 className="pv-role-group-name">{s(g.name)}</h3>}
          <ul className="pv-cards">
            {arr(g.roles).map((r, ri) => (
              <li key={ri} className="pv-card">
                <h4 className="pv-card-title">{s(r.title)}</h4>
                {s(r.does) && <p className="pv-card-body"><strong>{t('webPitch.view.does')}</strong> {s(r.does)}</p>}
                {s(r.gets) && <p className="pv-card-body"><strong>{t('webPitch.view.gets')}</strong> {s(r.gets)}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Timeline({ b }: { b: PitchBlock }) {
  return (
    <ol className="pv-timeline">
      {arr(b.items).map((it, i) => (
        <li key={i}>
          <span className="pv-time">{s(it.time)}</span>
          <div>
            <h3 className="pv-step-title">{s(it.title)}</h3>
            {s(it.body) && <p className="pv-step-body">{s(it.body)}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function List({ b }: { b: PitchBlock }) {
  return (
    <ul className="pv-list">
      {arr(b.items).map((it, i) => (
        <li key={i}>
          <h3 className="pv-step-title">{s(it.title)}</h3>
          {s(it.body) && <Paras text={s(it.body)} className="pv-step-body" />}
        </li>
      ))}
    </ul>
  );
}

function Faq({ b }: { b: PitchBlock }) {
  return (
    <div className="pv-faq">
      {arr(b.items).map((it, i) => (
        <details key={i}>
          <summary>{s(it.q)}</summary>
          <Paras text={s(it.a)} />
        </details>
      ))}
    </div>
  );
}

/** wa.me / tel: / mailto: link of a cta block, in that order of preference. */
export function ctaHref(b: Rec): string {
  if (s(b.href)) return s(b.href);
  const wa = s(b.whatsapp).replace(/\D/g, '');
  if (wa) return `https://wa.me/${wa}`;
  if (s(b.phone)) return `tel:${s(b.phone).replace(/[^\d+]/g, '')}`;
  if (s(b.email)) return `mailto:${s(b.email)}`;
  return '';
}

function Cta({ b }: { b: PitchBlock }) {
  const { t } = useT();
  const wa = s(b.whatsapp).replace(/\D/g, '');
  const phone = s(b.phone);
  const email = s(b.email);
  const main = ctaHref(b);
  return (
    <div className="pv-cta">
      {s(b.body) && <Paras text={s(b.body)} className="pv-intro" />}
      <div className="pv-ctas">
        {main && s(b.buttonLabel) && <Link href={main} className="pv-btn pv-btn-main">{s(b.buttonLabel)}</Link>}
        {wa && main !== `https://wa.me/${wa}` && <Link href={`https://wa.me/${wa}`} className="pv-btn">{t('webPitch.view.whatsapp')}</Link>}
        {phone && <Link href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="pv-btn">{t('webPitch.view.call', { phone })}</Link>}
        {email && <Link href={`mailto:${email}`} className="pv-btn">{email}</Link>}
      </div>
      {s(b.contactName) && <p className="pv-cta-name">{s(b.contactName)}</p>}
    </div>
  );
}

function BlockBody({ b, clientName }: { b: PitchBlock; clientName: string }) {
  switch (b.type) {
    case 'hero': return <Hero b={b} clientName={clientName} />;
    case 'text': return <TextBlock b={b} />;
    case 'cards': return <Cards b={b} />;
    case 'steps': return <Steps b={b} />;
    case 'table': return <Table b={b} />;
    case 'compare': return <Compare b={b} />;
    case 'calculator': return <Calculator b={b} />;
    case 'dashboard': return <Dashboard b={b} />;
    case 'roles': return <Roles b={b} />;
    case 'timeline': return <Timeline b={b} />;
    case 'list': return <List b={b} />;
    case 'stats': return <Stats items={arr(b.items)} />;
    case 'faq': return <Faq b={b} />;
    case 'cta': return <Cta b={b} />;
    default: return null;
  }
}

type Props = {
  title: string;
  clientName: string;
  /** Who sends the pitch (organization name). */
  from: string;
  theme?: PitchTheme;
  blocks: PitchBlock[];
};

/** A digital pitch page: menu from the blocks' nav labels, then each block. Used by the public link and the editor preview. */
export function PitchView({ title, clientName, from, theme, blocks }: Props) {
  const { t } = useT();
  const shown = useMemo(() => blocks.filter((b) => b.hidden !== true), [blocks]);
  const nav = shown.filter((b) => s(b.nav));
  const cta = shown.find((b) => b.type === 'cta');
  const style = (theme?.accent && ACCENT_RE.test(theme.accent) ? { '--pitch-accent': theme.accent } : {}) as CSSProperties;

  return (
    <div className="pv" style={style}>
      <header className="pv-bar">
        <div className="pv-bar-in">
          <span className="pv-brand">{from}</span>
          <span className="pv-bar-for">{t('webPitch.view.preparedFor', { name: clientName })}</span>
          {nav.length > 0 && (
            <nav className="pv-nav" aria-label={title}>
              {nav.map((b) => <a key={b.id} href={`#${b.id}`}>{s(b.nav)}</a>)}
            </nav>
          )}
          {cta && s(cta.buttonLabel) && <a className="pv-btn pv-btn-main pv-bar-cta" href={`#${cta.id}`}>{s(cta.buttonLabel)}</a>}
        </div>
      </header>
      <main>
        {shown.map((b, i) => (
          <section
            key={b.id}
            id={b.id}
            data-pitch-section={s(b.nav) || s(b.title) || b.type}
            className={`pv-block pv-block-${b.type}${i % 2 ? ' pv-alt' : ''}`}
          >
            <div className="pv-in">
              {b.type !== 'hero' && <BlockHead b={b} />}
              <BlockBody b={b} clientName={clientName} />
              {s(b.note) && <p className="pv-note">{s(b.note)}</p>}
            </div>
          </section>
        ))}
      </main>
      <footer className="pv-foot">
        <div className="pv-in">{t('webPitch.view.footer', { from, name: clientName })}</div>
      </footer>
    </div>
  );
}
