'use client';

import '@/app/marketing-sections/finale.css';
import { useMkt } from '../context';
import { Button, Container, Horizon, Section } from '../primitives';

/** Finale (#mkt-finale): the dawn horizon rises under the closing line. Four CTAs, all honest. */
export default function Finale() {
  const { t, whatsappUrl } = useMkt();
  return (
    <Section id="mkt-finale" labelledBy="mkt-h-finale" className="mkt-finale">
      <Horizon variant="sunrise" />
      <Container>
        <div className="mkt-finale-inner">
          <h2 id="mkt-h-finale" className="mkt-display-2 mkt-gradient-text">
            {t('empFinaleTitle')}
          </h2>
          <p className="mkt-finale-sub">{t('empFinaleSub')}</p>
          <div className="mkt-finale-ctas">
            <Button variant="primary" size="lg" href="/register?plan=growth" arrow>
              {t('empHeroCta')}
            </Button>
            <Button variant="wa" size="lg" href={whatsappUrl}>
              {t('whatsappUs')}
            </Button>
          </div>
        </div>
      </Container>
    </Section>
  );
}
