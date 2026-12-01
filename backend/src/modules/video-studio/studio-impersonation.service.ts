import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { STUDIO_OPS, studioAiDryRun } from './studio.types.js';
import {
  IMPERSONATION_AI_SCHEMA,
  IMPERSONATION_AI_SYSTEM,
  STUDIO_IMPERSONATION_BLOCKED,
  STUDIO_IMPERSONATION_CODE,
  firstPassImpersonation,
  impersonationAiPrompt,
  looksLikeImpersonation,
  type ImpersonationInput,
} from './studio-impersonation.util.js';

/**
 * FR-30: blocks AI videos that would show, voice or speak as a real celebrity or politician.
 * Called before anything is spent (presenter clip, AI edit of an avatar / pure-AI video, AI clip
 * or picture of a scene), so a blocked video costs nothing. Applies to every org.
 */
@Injectable()
export class StudioImpersonationService {
  private readonly logger = new Logger(StudioImpersonationService.name);

  constructor(
    @Optional()
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai?: AiCoreService,
  ) {}

  /** Throws 400 `studio_impersonation_blocked` when the video would impersonate a real person. */
  async assertAllowed(orgId: string, input: ImpersonationInput): Promise<void> {
    const first = firstPassImpersonation(input);
    if (first.blocked) this.block(orgId, first.names, 'visual');
    if (!first.askAi) return;
    const script = (input.speech ?? []).filter(Boolean).join('\n');
    let impersonates: boolean | null = null;
    if (this.ai && !studioAiDryRun()) {
      try {
        const out = await this.ai.generateStructured<{
          impersonates?: boolean;
        }>(
          orgId,
          STUDIO_OPS.script,
          impersonationAiPrompt(script, first.names),
          IMPERSONATION_AI_SCHEMA,
          IMPERSONATION_AI_SYSTEM,
          'low',
        );
        if (typeof out?.impersonates === 'boolean')
          impersonates = out.impersonates;
      } catch (err) {
        this.logger.warn(
          `Look-alike check (AI) skipped for org ${orgId}: ${(err as Error).message}`,
        );
      }
    }
    // No AI answer: the cue words decide (a name next to "I am", "voice of", "jaisa", ...).
    if (impersonates ?? looksLikeImpersonation(script))
      this.block(orgId, first.names, 'speech');
  }

  private block(orgId: string, names: string[], reason: string): never {
    this.logger.log(
      `Studio look-alike blocked for org ${orgId} (${reason}): ${names.join(', ')}`,
    );
    throw new BadRequestException({
      message: STUDIO_IMPERSONATION_BLOCKED,
      code: STUDIO_IMPERSONATION_CODE,
      names,
    });
  }
}
