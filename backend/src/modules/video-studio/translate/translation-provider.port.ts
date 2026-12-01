import type { StudioTranslationProviderId } from './studio-translate.util.js';

export interface TranslationStartRequest {
  /** A short-lived https link the provider downloads the video from. */
  videoUrl: string;
  /** The provider's language name or code (HeyGen "English", ElevenLabs "en"). */
  targetLanguage: string;
  /** Our code of the spoken language, when known ("hi"). */
  sourceLanguage?: string | null;
  lipSync: boolean;
  title: string;
  seconds: number;
}

export interface TranslationStartResult {
  jobId: string;
}

export type TranslationPollResult =
  | { done: false }
  | { done: true; error: string }
  /** The finished file: a local temp path (caller deletes it) or an https link to download. */
  | {
      done: true;
      file?: { path: string; mime: string };
      url?: string;
      costUsd?: number;
    };

/**
 * One way to translate a finished video. `start` is never retried by the caller (a second call
 * could bill a second video); `poll` is safe to call again.
 */
export interface StudioTranslationProvider {
  readonly id: StudioTranslationProviderId;
  /** Lip sync (the mouth is redrawn) or voice only. */
  readonly lipSync: boolean;
  isAvailable(orgId: string): Promise<boolean>;
  /** Language names the account can use; null when it cannot say. */
  languages(orgId: string): Promise<string[] | null>;
  start(orgId: string, req: TranslationStartRequest): Promise<TranslationStartResult>;
  poll(orgId: string, jobId: string, targetLanguage: string): Promise<TranslationPollResult>;
}
