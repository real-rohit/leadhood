'use client';

import '@/app/marketing-sections/employee.css';
import { useMkt } from '../../context';
import { Button, Container, Section } from '../../primitives';

/*
 * The core principle (#promise): "If your business needs it, we build it." Leadhood's one rule is
 * to go beyond any limit to help a business grow with AI, so a missing skill is a request, not a
 * no. Proof is the live skill count ({skillCount}, filled by the landing i18n) and the weekly
 * releases. One CTA: tell us on WhatsApp what you need.
 */
export default function CorePrinciple() {
  const { t, whatsappUrl } = useMkt();
  return (
    <Section id="promise" labelledBy="mkt-h-promise" className="mkt-emp-promise">
      <Container>
        <div className="mkt-emp-promise-band">
          <p className="mkt-emp-promise-kind">{t('empPromiseKind')}</p>
          <h2 id="mkt-h-promise" className="mkt-emp-promise-title">
            {t('empPromiseTitle')}
          </h2>
          <p className="mkt-emp-promise-lead">{t('empPromiseLead')}</p>
          <ol className="mkt-emp-promise-steps">
            {[1, 2, 3].map((n) => (
              <li key={n}>
                <span className="mkt-emp-promise-n" aria-hidden="true">
                  {n}
                </span>
                {t(`empPromiseStep${n}` as 'empPromiseStep1')}
              </li>
            ))}
          </ol>
          <div className="mkt-emp-promise-foot">
            <Button variant="wa" size="lg" href={whatsappUrl}>
              {t('empPromiseCta')}
            </Button>
            <p className="mkt-emp-promise-proof">{t('empPromiseProof')}</p>
          </div>
        </div>
      </Container>
    </Section>
  );
}
