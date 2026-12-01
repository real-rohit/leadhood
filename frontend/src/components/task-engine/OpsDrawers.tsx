'use client';

import React, { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { TaskPeekDrawer } from './TaskPeekDrawer';
import { PersonDrawer } from './PersonDrawer';

/**
 * The task drawer and the person drawer for one page: a row opens a task, a name
 * opens that person's work, and a task in their list opens over it.
 * `onChanged` refreshes the page behind after any action.
 */
export function useOpsDrawers(onChanged?: () => void) {
  const queryClient = useQueryClient();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [person, setPerson] = useState<{ userId: string; name: string | null } | null>(null);
  const openTask = useCallback((id: string) => setTaskId(id), []);
  const openPerson = useCallback((userId: string, name: string | null) => setPerson({ userId, name }), []);
  const drawers = (
    <>
      <PersonDrawer person={person} onClose={() => setPerson(null)} onOpenTask={openTask} />
      <TaskPeekDrawer
        taskId={taskId}
        onClose={() => setTaskId(null)}
        onChanged={() => {
          void queryClient.invalidateQueries({ queryKey: ['task-engine-work-of'] });
          onChanged?.();
        }}
        onOpenPerson={(userId, name) => {
          setTaskId(null);
          openPerson(userId, name);
        }}
      />
    </>
  );
  return { openTask, openPerson, drawers };
}
