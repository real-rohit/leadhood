'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { studioAgentClient } from './studio-agent.client';
import { DEFAULT_STUDIO_AGENT_PERSONA, type StudioAgentPersona } from './studio-agent.types';

export const STUDIO_AGENT_PERSONA_KEY = ['video-studio', 'agent', 'persona'] as const;

/**
 * The org's studio agent (name, role, colour, prop); the default until it loads. The default
 * persona's name ("Leadhood · Your AI Employee") is shown in the reader's language; a name the
 * owner chose is shown as written.
 */
export function useStudioAgentPersona(): StudioAgentPersona {
  const { t } = useT();
  const { data } = useQuery({
    queryKey: STUDIO_AGENT_PERSONA_KEY,
    queryFn: () => studioAgentClient.persona(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const persona = data ?? DEFAULT_STUDIO_AGENT_PERSONA;
  const defaultName = t('webStudioAgentApi.persona.name');
  return useMemo(
    () => (persona.isDefault ? { ...persona, name: defaultName } : persona),
    [persona, defaultName],
  );
}

export const STUDIO_AGENT_PROJECTS_KEY = ['video-studio', 'agent', 'projects'] as const;

/** Ids of the projects that have an agent chat (null until known / when the server has no list). */
export function useStudioAgentProjectIds(): Set<string> | null {
  const { data } = useQuery({
    queryKey: STUDIO_AGENT_PROJECTS_KEY,
    queryFn: () => studioAgentClient.agentProjectIds(),
    staleTime: 60_000,
    retry: false,
  });
  return data ?? null;
}
