'use client';

import { IconRobot } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { EMPLOYEE_KEYS } from '@/services/ai-employees.service';
import { useT } from '@/i18n/app';
import { EmployeeFace, STATUS_KEY } from '../../employees/EmployeeSideDock';
import { EMPLOYEE_OPEN_EVENT, emitDesktop } from '../../employees/employeesBus';
import { useEmployeeRoster, type RosterEntry } from '../../employees/useEmployeeRoster';
import { CountUp, Empty } from '../primitives';
import type { WidgetProps } from '../types';
import { Loadable, rowTap, heroSize } from './shared';
import { FitList } from '../FitList';
import classes from '../widgets.module.css';

/** Waiting for the boss first, then working, ready, asleep. */
const ORDER: Record<RosterEntry['status'], number> = { waiting: 0, working: 1, ready: 2, asleep: 3 };
const TONE: Record<RosterEntry['status'], string> = { waiting: classes.toneWarning, working: classes.toneSuccess, ready: classes.toneInfo, asleep: '' };

export const openDesk = (employeeId: string) => emitDesktop(EMPLOYEE_OPEN_EVENT, { employeeId });

/** The AI employees at a glance: who works, who waits for an OK (holds), who sleeps. A row opens that desk. */
export function AiEmployeesWidget({ size, preview }: WidgetProps) {
  const { t } = useT();
  const qc = useQueryClient();
  const { entries, loading, error } = useEmployeeRoster();
  const sorted = [...entries].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.holds - a.holds);
  const count = (s: RosterEntry['status']) => entries.filter((e) => e.status === s).length;
  const holds = entries.reduce((n, e) => n + e.holds, 0);
  const limit = 8;

  return (
    <Loadable loading={loading} error={error} retry={() => void qc.invalidateQueries({ queryKey: EMPLOYEE_KEYS.list })} rows={3}>
      {entries.length === 0 ? (
        <Empty icon={<IconRobot size={22} />} text={t('webDesktopWidgets.aiEmployees.emptyAction')} tone="neutral" />
      ) : size === 'small' ? (
        <div className={classes.stack} {...(sorted[0] ? rowTap(preview, () => openDesk(sorted[0].employee.id)) : {})}>
          <div className={`${classes.label} ${classes.toneSuccess}`}>{t('webDesktopWidgets.aiEmployees.working')}</div>
          <div className={classes.hero} style={heroSize(52)}>
            <CountUp value={count('working')} />
          </div>
          {holds > 0 ? (
            <span className={`${classes.pill} ${classes.toneWarning} ${classes.stackFoot}`} style={{ alignSelf: 'flex-start' }}>
              <span className={classes.num}>{holds}</span> {t('webDesktopWidgets.aiEmployees.holds')}
            </span>
          ) : (
            <span className={`${classes.sub} ${classes.stackFoot}`}>
              {t('webDesktopWidgets.aiEmployees.asleep')} · <span className={classes.num}>{count('asleep')}</span>
            </span>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
          {size === 'large' && (
            <div className={classes.tiles}>
              {(['working', 'waiting', 'asleep'] as const).map((s) => (
                <div key={s} className={classes.tile}>
                  <div className={`${classes.tileLabel} ${TONE[s]}`}>{t(`webDesktopWidgets.aiEmployees.${s}`)}</div>
                  <div className={classes.tileValue}>
                    <CountUp value={count(s)} />
                  </div>
                </div>
              ))}
            </div>
          )}
          <FitList total={entries.length} more={(n) => t('webDesktopWidgets.aiEmployees.more', { n })}>
            {sorted.slice(0, limit).map((e) => (
              <li key={e.employee.id} className={classes.row} data-testid="employee-row" {...rowTap(preview, () => openDesk(e.employee.id))}>
                <span style={{ width: 22, height: 22, flex: 'none' }}>
                  <EmployeeFace avatar={e.employee.avatar} status={e.status} employee={e.employee} hue={e.hue} />
                </span>
                <span className={classes.rowTitle}>{e.employee.name}</span>
                {e.holds > 0 && (
                  <span className={`${classes.pill} ${classes.toneWarning}`}>
                    <span className={classes.num}>{e.holds}</span> {t('webDesktopWidgets.aiEmployees.holds')}
                  </span>
                )}
                <span className={`${classes.rowMeta} ${TONE[e.status]}`}>{t(STATUS_KEY[e.status])}</span>
              </li>
            ))}
          </FitList>
        </div>
      )}
    </Loadable>
  );
}
