'use client';

import {
  IconArrowBackUp,
  IconCoin,
  IconEye,
  IconHistory,
  IconPlayerPause,
  IconUsers,
} from '@tabler/icons-react';
import '@/app/marketing-sections/employee.css';
import type { LandingKey } from '@/i18n/landing';
import { cx } from '../../config';
import { useMkt } from '../../context';
import { Container, Section, reveal } from '../../primitives';
import { EMPLOYEE_JOBS, type EmployeeJob } from './Jobs';

/*
 * "You stay the boss" (#boss), spec §3 item 5. The autonomy ladder Suggests → Asks → Acts, a
 * per-job ladder showing a typical starting setup, and the four safety rules.
 * The ladder is a real <table> on every width (it is only 3 narrow columns + the job name).
 */

const LEVELS = ['Suggests', 'Asks', 'Acts'] as const;
type Level = (typeof LEVELS)[number];

/** A typical first setup (marketing example, not product defaults). */
const TYPICAL: Record<EmployeeJob, Level> = {
  sales: 'Acts',
  followups: 'Acts',
  social: 'Asks',
  ads: 'Asks',
  studio: 'Suggests',
  operations: 'Suggests',
};

const RULES = [
  { key: 'empBossRule1', Icon: IconEye },
  { key: 'empBossRule2', Icon: IconArrowBackUp },
  { key: 'empBossRule3', Icon: IconPlayerPause },
  { key: 'empBossRule4', Icon: IconUsers },
  { key: 'empBossRule5', Icon: IconCoin },
  { key: 'empBossRule6', Icon: IconHistory },
] as const;

const cap = (j: EmployeeJob) => j.charAt(0).toUpperCase() + j.slice(1);

export default function Autonomy() {
  const { t } = useMkt();
  const levelName = (l: Level) => t(`empBossLevel${l}` as LandingKey);
  return (
    <Section id="boss" labelledBy="mkt-h-boss" className="mkt-emp-boss">
      <Container>
        <div className="mkt-emp-boss-grid">
          <div>
            <header className="mkt-emp-head">
              <h2 id="mkt-h-boss" className="mkt-h2 mkt-emp-h2">
                {t('empBossTitle')}
              </h2>
              <p className="mkt-lead mkt-emp-lead">{t('empBossLead')}</p>
            </header>
            <ol className="mkt-list mkt-emp-levels">
              {LEVELS.map((l, i) => (
                <li key={l} className="mkt-emp-level" {...reveal(i)}>
                  <span className="mkt-emp-level-name">{levelName(l)}</span>
                  <span className="mkt-emp-level-body">
                    {t(`empBossLevel${l}Body` as LandingKey)}
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <div className="mkt-emp-ladder-wrap">
            <table className="mkt-emp-ladder">
              <caption className="mkt-emp-ladder-caption">
                {t('empBossLadderLabel')}
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="mkt-emp-ladder-job">
                    {t('empBossJobCol')}
                  </th>
                  {LEVELS.map((l) => (
                    <th key={l} scope="col">
                      {levelName(l)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {EMPLOYEE_JOBS.map((job) => {
                  const at = LEVELS.indexOf(TYPICAL[job]);
                  return (
                    <tr key={job}>
                      <th scope="row" className="mkt-emp-ladder-job">
                        {t(`empJob${cap(job)}Title` as LandingKey)}
                      </th>
                      {LEVELS.map((l, i) => (
                        <td
                          key={l}
                          className={cx(
                            'mkt-emp-ladder-cell',
                            i < at && 'is-below',
                            i === at && 'is-at',
                          )}
                        >
                          {i === at ? (
                            <span className="mkt-emp-ladder-dot">
                              <span className="mkt-sr-only">
                                {t('empBossSetTo').replace(
                                  '{level}',
                                  levelName(l),
                                )}
                              </span>
                            </span>
                          ) : (
                            <span
                              className="mkt-emp-ladder-rung"
                              aria-hidden="true"
                            />
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <ul className="mkt-list mkt-emp-rules">
          {RULES.map(({ key, Icon }, i) => (
            <li key={key} className="mkt-emp-rule" {...reveal(i)}>
              <Icon
                size={20}
                stroke={1.7}
                aria-hidden="true"
                className="mkt-emp-rule-icon"
              />
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
