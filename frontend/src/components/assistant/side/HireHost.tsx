'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import {
  AiEmployeesService,
  EMPLOYEE_KEYS,
} from '@/services/ai-employees.service';
import { V2_KEYS, type EmployeeRole } from '@/services/ai-employees-v2.service';
import { HireWizard } from '@/components/assistant/employees/v2/HireWizard';
import { useV2Status } from '@/components/assistant/employees/v2/v2Util';

export type HirePrefill = { role?: EmployeeRole; name?: string | null };

/** The existing v2 hire wizard, opened from the AI Agent page (panel button or chat). Owner / admin only. */
export function HireHost({
  opened,
  prefill,
  onClose,
}: {
  opened: boolean;
  prefill: HirePrefill | null;
  onClose: () => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const me = useAuthStore((s) => s.userProfile?.id ?? '');
  const { status, on } = useV2Status();
  const canManage = on && !!status?.canManage;
  const people = useQuery({
    queryKey: EMPLOYEE_KEYS.people,
    queryFn: () => AiEmployeesService.people(),
    enabled: canManage && opened,
    staleTime: 60_000,
  });
  if (!canManage) return null;
  return (
    <HireWizard
      opened={opened}
      onClose={onClose}
      onHired={(name) => {
        notifications.show({
          color: 'success',
          message: t('webEmployeesV2.hire.done', { name }),
        });
        void qc.invalidateQueries({ queryKey: EMPLOYEE_KEYS.list });
        void qc.invalidateQueries({ queryKey: EMPLOYEE_KEYS.team });
        void qc.invalidateQueries({ queryKey: V2_KEYS.summaries });
      }}
      people={people.data}
      me={me}
      isOwner={!!status?.isOwner}
      actLikeMeLive={!!status?.actLikeMeLive}
      prefill={prefill}
    />
  );
}
