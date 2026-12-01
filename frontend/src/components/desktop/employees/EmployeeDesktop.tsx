'use client';

import './employees-desktop.css';
import type { CSSProperties } from 'react';
import { IconChevronLeft } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { EmployeeThreadPanel } from '@/components/assistant/employees/EmployeeThread';
import { EMPLOYEE_COLOR_NAMES } from '@/components/assistant/employees/EmployeeAvatar';
import { EmployeeFace, STATUS_KEY } from './EmployeeSideDock';
import { ActionsWidget, DiaryWidget, ProbationWidget, WaitingWidget, WorkTodayWidget } from './EmployeeWidgets';
import { toCard, useCanSeeEmployees, useEmployeeRoster, type RosterEntry } from './useEmployeeRoster';
import { useNowLine } from './nowLine';
import { AI_EMPLOYEES_HREF, EmployeeHealthNote } from '@/components/assistant/employees/EmployeeHealthNote';

/**
 * Wallpaper tint and accent from the employee's own avatar colour (Mantine theme variables, no
 * literals): a mesh in its colour family over its deepest shade, like the main desktop's wallpaper.
 */
export function accentStyle(color: string): CSSProperties {
  const c = (EMPLOYEE_COLOR_NAMES as readonly string[]).includes(color) ? color : 'primary';
  return {
    ['--de-accent' as string]: `var(--mantine-color-${c}-6)`,
    ['--de-accent-soft' as string]: `var(--mantine-color-${c}-light)`,
    ['--de-wp-a' as string]: `var(--mantine-color-${c}-5)`,
    ['--de-wp-b' as string]: `var(--mantine-color-${c}-3)`,
    ['--de-wp-c' as string]: `var(--mantine-color-${c}-7)`,
    ['--de-wp-base' as string]: `var(--mantine-color-${c}-9)`,
  } as CSSProperties;
}

function NowText({ entry }: { entry: RosterEntry }) {
  return <span className="vq-de-hero__now">{useNowLine(entry)}</span>;
}

function BackPill({ onBack }: { onBack: () => void }) {
  const { t } = useT();
  return (
    <button type="button" className="vq-de-back" onClick={onBack} data-testid="employee-desktop-back">
      <IconChevronLeft size={16} stroke={2.25} />
      {t('desktopEmployees.back')}
    </button>
  );
}

/**
 * One AI employee's own desktop, built like the main one: its own tinted wallpaper, the employee in
 * the centre (face with status ring, name, what it is doing, its chat in a glass panel), and widgets
 * on both sides — Work today (counts and messages sent, no money) · Waiting for you (Approve / Reject) on the left, Report card ·
 * Diary · Last actions (Undo) on the right. Keeps clear of the side dock and the bottom dock.
 * `active` = this desktop is on screen; its data loads only then.
 */
export function EmployeeDesktop({ employeeId, onBack, active = true }: { employeeId: string; onBack: () => void; active?: boolean }) {
  const { t } = useT();
  const allowed = useCanSeeEmployees();
  const { entries, v2On, loading } = useEmployeeRoster(allowed);
  const entry = entries.find((e) => e.employee.id === employeeId) ?? null;
  if (!allowed) return null;
  if (!entry) {
    return (
      <div className="vq-de-desk" data-testid="employee-desktop-missing">
        <div className="vq-de-desk__wallpaper" aria-hidden />
        <div className="vq-de-desk__inner">
          <div className="vq-de-desk__header">
            <BackPill onBack={onBack} />
          </div>
          {!loading ? <p className="vq-de-desk__missing">{t('desktopEmployees.missing')}</p> : null}
        </div>
      </div>
    );
  }
  const e = entry.employee;
  return (
    <div className="vq-de-desk" style={accentStyle(e.avatar.color)} data-status={entry.status} data-testid={`employee-desktop-${e.id}`}>
      <div className="vq-de-desk__wallpaper" aria-hidden />
      <div className="vq-de-desk__inner">
        <div className="vq-de-desk__header">
          <BackPill onBack={onBack} />
        </div>
        <div className="vq-de-desk__grid">
          <div className="vq-de-desk__col">
            <WorkTodayWidget employeeId={e.id} active={active} v2On={v2On} />
            <WaitingWidget employeeId={e.id} active={active} v2On={v2On} />
          </div>

          <div className="vq-de-hero">
            <EmployeeFace avatar={e.avatar} status={entry.status} employee={e} hue={entry.hue} style={{ width: 96, height: 96 }} />
            <h2 className="vq-de-hero__name">{e.name}</h2>
            <div className="vq-de-hero__meta">
              {e.title ? <span className="vq-de-hero__title">{e.title}</span> : null}
              <span className={`vq-de-status is-${entry.status}`}>
                <span className={`vq-de-dot is-${entry.status}`} aria-hidden />
                {t(STATUS_KEY[entry.status])}
              </span>
            </div>
            <NowText entry={entry} />
            {/* Waiting for an OK has its own widget (Approve / Reject) on this desktop. */}
            {entry.health && entry.health.kind !== 'waiting' ? (
              <div className="vq-de-hero__health">
                <EmployeeHealthNote employee={e} health={entry.health} compact onFix={{ budget: () => window.location.assign(AI_EMPLOYEES_HREF) }} />
              </div>
            ) : null}
            <div className="vq-de-chat" aria-label={t('desktopEmployees.chat', { name: e.name })}>
              <EmployeeThreadPanel employee={toCard(e)} active={active} showHolds={false} />
            </div>
          </div>

          <div className="vq-de-desk__col">
            <ProbationWidget employeeId={e.id} active={active} v2On={v2On} />
            <DiaryWidget employeeId={e.id} active={active} v2On={v2On} />
            <ActionsWidget employeeId={e.id} active={active} v2On={v2On} />
          </div>
        </div>
      </div>
    </div>
  );
}
