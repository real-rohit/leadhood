'use client';

import './employees.css';
import { useEffect, useState } from 'react';
import { Badge } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import getSocket from '@/utils/socket';
import { useT } from '@/i18n/app';
import { AiEmployeesService, EMPLOYEE_KEYS, type EmployeeCard } from '@/services/ai-employees.service';
import { EmployeeAvatar } from './EmployeeAvatar';
import { EmployeeThreadDrawer } from './EmployeeThread';

/**
 * The AI team strip on the AI Agent screen: the AI employees that work with this person (they
 * report to them or look after them). Tap one → its own thread. Hidden when there are none.
 */
export function AiTeamStrip() {
  const { t } = useT();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: EMPLOYEE_KEYS.team, queryFn: () => AiEmployeesService.team(), staleTime: 60_000, retry: false });
  const [openId, setOpenId] = useState<string | null>(null);

  // A check-in or report arrived: the badge and an open thread refresh (no sound).
  useEffect(() => {
    const socket = getSocket();
    const onEmployee = (payload?: { employeeId?: string }) => {
      void qc.invalidateQueries({ queryKey: EMPLOYEE_KEYS.team });
      if (payload?.employeeId) void qc.invalidateQueries({ queryKey: EMPLOYEE_KEYS.thread(payload.employeeId) });
    };
    socket.on('assistant:employee', onEmployee);
    return () => {
      socket.off('assistant:employee', onEmployee);
    };
  }, [qc]);

  const cards: EmployeeCard[] = data?.employees ?? [];
  if (!cards.length) return null;
  const open = cards.find((c) => c.id === openId) ?? null;
  return (
    <>
      <nav className="vq-aiteam" aria-label={t('webEmployees.team.title')}>
        <span className="vq-aiteam__label">{t('webEmployees.team.title')}</span>
        {cards.map((c) => (
          <button
            key={c.id}
            type="button"
            className={c.unread ? 'vq-aiteam__item is-unread' : 'vq-aiteam__item'}
            onClick={() => setOpenId(c.id)}
            aria-label={`${t('webEmployees.team.open', { name: c.name })}${c.unread ? ` (${t('webEmployees.team.unread', { n: c.unread })})` : ''}`}
          >
            <EmployeeAvatar avatar={c.avatar} size={30} paused={c.status === 'paused'} employee={c} />
            <span>
              <span className="vq-aiteam__name">{c.name}</span>
              {c.title ? (
                <>
                  <br />
                  <span className="vq-aiteam__title">{c.title}</span>
                </>
              ) : null}
            </span>
            {c.unread ? (
              <Badge size="sm" circle>
                {c.unread}
              </Badge>
            ) : null}
          </button>
        ))}
      </nav>
      <EmployeeThreadDrawer employee={open} opened={Boolean(open)} onClose={() => setOpenId(null)} />
    </>
  );
}
