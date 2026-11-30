'use client';

import '@/app/marketing-sections/employee.css';
import { useEffect, useState } from 'react';
import { browserApiBase } from '@/lib/site-public';
import { useMkt } from '../../context';
import { Container, Section, reveal } from '../../primitives';

/*
 * "Work report" (#proof): real 30-day numbers from businesses on Leadhood, from
 * GET /public/landing-proof (backend landing-proof.service.ts, cached 6 h). Workspaces qualify on
 * their own once their AI does enough work; only ones a super admin named show their name
 * (System Console → Website proof). Nothing to show, or the request fails → the section is not
 * rendered at all: the page never shows made-up or empty numbers.
 */

type ProofItem = {
  label: string;
  named: boolean;
  industry: string | null;
  aiMessages: number;
  chats: number;
  afterHours: number;
  followups: number;
  medianReplySeconds: number | null;
};

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));

function useProof(): ProofItem[] {
  const [items, setItems] = useState<ProofItem[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch(`${browserApiBase()}/public/landing-proof`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { items?: ProofItem[] } | null) => {
        if (!cancelled && Array.isArray(body?.items)) setItems(body!.items.filter((i) => i && i.chats > 0));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return items;
}

export default function Proof() {
  const { t, locale } = useMkt();
  const items = useProof();
  if (!items.length) return null;

  const num = (n: number) => n.toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN');

  return (
    <Section id="proof" labelledBy="mkt-h-proof" className="mkt-emp-proof">
      <Container>
        <header className="mkt-emp-head">
          <h2 id="mkt-h-proof" className="mkt-h2 mkt-emp-h2">
            {t('empProofTitle')}
          </h2>
          <p className="mkt-lead mkt-emp-lead">{t('empProofLead')}</p>
        </header>

        <ul className="mkt-list mkt-emp-proof-list">
          {items.map((item, i) => {
            const stats = [
              { value: num(item.chats), label: t('empProofChats') },
              { value: num(item.afterHours), label: t('empProofNight') },
              item.medianReplySeconds !== null
                ? { value: fill(t('empProofSeconds'), { n: num(item.medianReplySeconds) }), label: t('empProofReply') }
                : null,
              { value: num(item.followups), label: t('empProofFollowups') },
            ].filter((s): s is { value: string; label: string } => !!s);
            return (
              <li key={`${item.label}-${i}`} className="mkt-emp-proof-card" {...reveal(i)}>
                <div className="mkt-emp-proof-who">
                  <p className="mkt-emp-proof-kind">{t('empProofReportFor')}</p>
                  <h3 className="mkt-emp-proof-name">{item.label}</h3>
                  {item.named && item.industry ? <p className="mkt-emp-proof-industry">{item.industry}</p> : null}
                  <p className="mkt-emp-proof-total">
                    {fill(t('empProofTotal'), { n: num(item.aiMessages) })}
                  </p>
                </div>
                <dl className="mkt-emp-proof-stats">
                  {stats.map((s) => (
                    <div key={s.label} className="mkt-emp-proof-stat">
                      <dt>{s.label}</dt>
                      <dd>{s.value}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            );
          })}
        </ul>
        <p className="mkt-emp-proof-note">{t('empProofNote')}</p>
      </Container>
    </Section>
  );
}
