import api from '@/utils/api';
import type { StudioBuildPreset } from '@/services/video-studio.service';

/** How a brainstorm idea is made: the old modes and Pure AI. */
export type StudioBrainstormMode = Exclude<StudioBuildPreset, 'custom'>;

/**
 * "Brainstorm with AI" for the Video Studio (docs/video-studio/scripts-wave.md §2). Mirrors
 * backend/src/modules/video-studio/studio-brainstorm.util.ts (change both together).
 * Stateless: the client keeps the conversation and sends it back each turn.
 */

/** The server reads at most this many messages, each at most this long. */
export const STUDIO_BRAINSTORM_MAX_MESSAGES = 20;
export const STUDIO_BRAINSTORM_MAX_MESSAGE_CHARS = 2000;

export interface StudioBrainstormMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface StudioBrainstormIdea {
  id: string;
  title: string;
  hook: string;
  angle: string;
  outline: string[];
  /** What the video should say; becomes the project's source.brief. */
  brief: string;
  productIds: string[];
  targetSeconds: number;
  mode: StudioBrainstormMode;
}

export interface StudioBrainstormRequest {
  messages: StudioBrainstormMessage[];
  productIds?: string[];
  offerId?: string;
  /** Leave out to let the AI suggest one per idea. */
  mode?: StudioBrainstormMode;
  /** Leave out to let the AI suggest one per idea. */
  targetSeconds?: number;
  language?: string;
}

export interface StudioBrainstormResult {
  reply: string;
  ideas: StudioBrainstormIdea[];
}

/** The conversation as the server takes it: the last 20 non-empty messages, each clipped. */
export function brainstormMessagesForRequest(messages: StudioBrainstormMessage[]): StudioBrainstormMessage[] {
  return messages
    .map((m) => ({ role: m.role, text: m.text.trim().slice(0, STUDIO_BRAINSTORM_MAX_MESSAGE_CHARS) }))
    .filter((m) => m.text)
    .slice(-STUDIO_BRAINSTORM_MAX_MESSAGES);
}

export const videoStudioBrainstormService = {
  brainstorm: (input: StudioBrainstormRequest) =>
    api.post<StudioBrainstormResult>(
      '/video-studio/brainstorm',
      { ...input, messages: brainstormMessagesForRequest(input.messages) },
      { timeout: 120000 },
    ),
};
