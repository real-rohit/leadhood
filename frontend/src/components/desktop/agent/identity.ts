'use client';

/**
 * The platform agent's name and character (GET /agent-identity): one name for every workspace,
 * "Veda" by default, changed only by a Leadhood super admin. Every place the agent speaks or is shown
 * reads it here and passes the name to i18n as {agent}; nothing hard-codes it.
 */
import { useQuery } from '@tanstack/react-query';
import { api } from '@/utils/api';
import type { FaceEyes } from '../face/AgentFace';

export interface AgentIdentity {
  name: string;
  hue: string;
  glow: 'soft' | 'bright';
  eyes: FaceEyes;
  persona: string;
  greeting: 'warm' | 'brief' | 'formal';
}

export const DEFAULT_IDENTITY: AgentIdentity = { name: 'Veda', hue: 'primary', glow: 'soft', eyes: 'soft', persona: '', greeting: 'warm' };
export const AGENT_IDENTITY_KEY = ['agent-identity'] as const;

const valid = (r: unknown): r is AgentIdentity => !!r && typeof r === 'object' && !Array.isArray(r) && typeof (r as AgentIdentity).name === 'string' && !!(r as AgentIdentity).name;

export function useAgentIdentity(): AgentIdentity {
  const q = useQuery({
    queryKey: AGENT_IDENTITY_KEY,
    queryFn: () => api.get<AgentIdentity>('/agent-identity'),
    staleTime: 10 * 60_000,
    retry: 1,
  });
  return valid(q.data) ? { ...DEFAULT_IDENTITY, ...q.data } : DEFAULT_IDENTITY;
}
