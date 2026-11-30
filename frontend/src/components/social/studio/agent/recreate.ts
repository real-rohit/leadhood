import { videoStudioService, type StudioProject } from '@/services/video-studio.service';
import { studioAgentClient } from './studio-agent.client';

/** Day the chat-first studio shipped: older projects without the server's `agent` flag are "old". */
export const STUDIO_AGENT_SINCE = '2026-11-18T00:00:00Z';

/**
 * An old (pre-agent) project that gets the "Recreate with the new studio" button: not in the server's
 * list of projects with an agent chat (GET agent/projects), or, without that list, made before the
 * chat-first studio shipped.
 */
export function isLegacyStudioProject(p: Pick<StudioProject, 'id' | 'agent' | 'createdAt'>, agentIds?: Set<string> | null): boolean {
  if (typeof p.agent === 'boolean') return !p.agent;
  if (agentIds) return !agentIds.has(p.id) && !!p.createdAt && p.createdAt < STUDIO_AGENT_SINCE;
  return !!p.createdAt && p.createdAt < STUDIO_AGENT_SINCE;
}

/**
 * Old project → a new project in the new studio with the same brief, shape, build and script.
 * Uses the server's recreate route when it has one; otherwise copies with the existing endpoints.
 * The old project stays as it is.
 */
export async function recreateInNewStudio(p: StudioProject): Promise<string> {
  const viaServer = await studioAgentClient.recreate(p.id);
  if (viaServer) return viaServer.projectId;
  const next = await videoStudioService.createProject({
    title: p.title || undefined,
    aspect: p.aspect,
    source: p.source,
    mode: p.mode,
    ...(p.build ? { build: p.build } : {}),
  });
  if (p.script) await videoStudioService.updateProject(next.id, { script: p.script });
  return next.id;
}

const PROMPT_KEY = (projectId: string) => `studioStartPrompt:${projectId}`;

/** The one-prompt start hands its text to the new project's chat (once, this tab only). */
export function leaveStudioStartPrompt(projectId: string, text: string) {
  try {
    window.sessionStorage.setItem(PROMPT_KEY(projectId), text);
  } catch {
    /* storage blocked: the chat simply starts empty */
  }
}
export function takeStudioStartPrompt(projectId: string): string | null {
  try {
    const v = window.sessionStorage.getItem(PROMPT_KEY(projectId));
    if (v !== null) window.sessionStorage.removeItem(PROMPT_KEY(projectId));
    return v;
  } catch {
    return null;
  }
}
