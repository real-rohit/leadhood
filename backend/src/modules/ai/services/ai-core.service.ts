import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { definedOnly } from '../../../shared/utils/defined-only.util.js';
import { AiEmptyResponseError, billedUsageOf, isAiEmptyResponseError } from '../errors/ai-empty-response.error.js';
import { AI_SERVICES, defaultLowEffortModel, defaultMainModel, type AiService } from '../utils/ai-service-routing.util.js';
import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { AiPlatformService } from './ai-platform.service.js';
import { AiCreditsService, type BilledBy } from './ai-credits.service.js';
import {
  AI_PLATFORM_SETTING_KEY,
  MEDIA_VENDORS,
  PLATFORM_AI_FIELDS,
  byokModeForOrg,
  effectiveAiSettings,
  orgMayEditAiKeys,
  pickPlatformFields,
  isPlatformOnlyMediaVendor,
  platformOnlyKeysIn,
  platformOnlyMediaKey,
  type AiKeySource,
  type EffectiveAiSettings,
  type MediaVendor,
} from '../utils/ai-platform.util.js';
import { AGENT_ONBOARDING_OPERATION, creditsForCostUsd, mediaCostUsd as mediaCostFromTable, mediaQuoteUsd as mediaQuoteFromTable } from '../utils/ai-credits.util.js';
import { AiCreditsExhaustedError } from '../utils/ai-spend-cap.util.js';
import type { CreditReservationKind } from '../utils/ai-credit-reservation.util.js';
import { audioMediaParts, estimateTimedOutCostUsd, isTimeoutLikeError, requestSize, type TimedOutEstimate } from '../utils/ai-timeout-cost.util.js';
import type { ReopenGuardSettings } from '../../leads/utils/closed-deal-reopen-guard.util.js';
import {
  loadReopenGuardSettings,
  saveReopenGuardSettings,
} from '../../leads/utils/reopen-guard-settings.query.js';
import {
  loadSegmentClassificationSettings,
  saveSegmentClassificationSettings,
  type SegmentClassificationSettingsView,
} from '../utils/segment-classification-settings.query.js';
import type { SegmentClassificationPatch } from '../utils/segment-classification-settings.util.js';
import {
  loadRuleImprovementSettings,
  saveRuleImprovementSettings,
} from '../utils/rule-improvement-settings.query.js';
import type {
  RuleImprovementPatch,
  RuleImprovementSettings,
} from '../utils/rule-improvement.util.js';
import {
  hasAgentCustomerTurns,
  speakerRoleCheckPrompt,
  SPEAKER_ROLE_CHECK_SCHEMA,
  swapSpeakerLabels,
  transcriptionPrompt,
} from './transcription-prompt.util.js';
import {
  IAIProvider,
  AIProviderConfig,
  AIGenerateResponse,
  type AIMessage,
  type AITool,
} from '../providers/ai-provider.interface.js';
import { OpenAIProvider } from '../providers/openai.provider.js';
import { GeminiProvider } from '../providers/gemini.provider.js';
import {
  ClaudeProvider,
  readClaudeUsage,
} from '../providers/claude.provider.js';
import {
  FakeProvider,
  isFakeProviderEnabled,
} from '../providers/fake.provider.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { eq, and, gte, lte, desc, sql, inArray } from 'drizzle-orm';
import { aiMistakes } from '../../../core/database/schema/ai_training.js';
import * as crypto from 'crypto';
import { organizations } from '../../../core/database/schema/organizations.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { aiUsageLogs } from '../../../core/database/schema/ai.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import {
  resolveFollowupPolicy,
  type FollowupPolicy,
} from '../../followups/utils/resolve-followup-policy.util.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  GEMINI_EMBEDDING_MODEL,
  fetchGeminiMultimodalEmbeddingWithUsage,
  type EmbeddingInputType,
  embeddingCostUsd,
  estimateTextTokens,
  padEmbeddingToStorageDims,
  resolveGeminiApiKeyFromEnv,
} from '../utils/multimodal-embedding.util.js';
import { geminiCallCostUsd, geminiGroundingFeeUsd, readGeminiUsage } from '../utils/gemini-pricing.util.js';
import {
  estimateAudioSeconds,
  openAiEmbeddingCostUsd,
  speechToTextCostUsd,
} from '../utils/openai-pricing.util.js';
import { stripCacheBreak } from '../utils/prompt-cache-split.util.js';
import {
  AiSpendCapExceededError,
  budgetAlertedRedisKey,
  budgetAlertTtlSeconds,
  budgetEventText,
  getMonthlySpendRedisKey,
  getServiceSpendRedisKey,
  getSpendCapRedisKey,
  resolveBudgetSettings,
  hasAnySpendCap,
  spentCreditsFromUsd,
  type AiBudgetSettings,
} from '../utils/ai-spend-cap.util.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { assistantModel, buildAiModelPatch, buildMediaKeysToVerify, buildMediaPatch, photoReadModel, redactSecretArgs, studioImageModel, videoProviderApiKey } from '../utils/ai-model-settings.util.js';
import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  STUDIO_DEFAULT_FACELESS,
  STUDIO_OPS,
  studioAiDryRun,
  studioTimingModel,
  type StudioAspect,
} from '../../video-studio/studio.types.js';
import {
  DEFAULT_VEO_MODEL,
  STUDIO_SEGMENT_SECONDS,
  VEO_ASPECTS,
  dryRunColor,
  dryRunOperationName,
  dryRunPng,
  dryRunSize,
  estimateVeoCostUsd,
  isDryRunOperation,
  isGeminiOperationName,
  isVeoModel,
  mergeSegmentWords,
  parseDryRunOperation,
  segmentHint,
  segmentOffsets,
  snapVeoSeconds,
  spendPreflight,
  spreadWordsEvenly,
  geminiImageCallCostUsd,
  geminiImageEstimateUsd,
  veoModelFromOperation,
  veoUsdPerSecond,
  type WordTiming,
} from '../utils/ai-studio-media.util.js';
import {
  DEFAULT_CLAUDE_EFFORT,
  type ClaudeEffort,
  PROVIDER_DEFAULT_MODEL,
  type AiProvider,
  type VideoKeyProvider,
  providerApiKey,
  selfHostedBaseUrl,
  serviceForOperation,
  serviceRoute,
} from '../utils/ai-service-routing.util.js';
import { abortSignalContext } from './abort-context.js';
import {
  buildVeoRequestBody,
  isVeoMode,
  isVeoVideoUri,
  veoModeMismatch,
  veoModeSeconds,
  type VeoMode,
} from '../../video-studio/providers/veo-modes.util.js';
import { textCallCostUsd } from '../utils/ai-call-cost.util.js';
import { currentAiCallContext } from './ai-call-context.js';
import { GEMINI_FALLBACK_CHAINS, geminiModelChain, geminiModelRegistry, listedModelsOfKind, runWithGeminiModelFallback, wordTimingsTimeoutFallback } from '../utils/gemini-model-fallback.util.js';
import { isModelForJob, providerOfModel, STUDIO_MODEL_JOB_UNITS, studioModelJobForOperation, studioModelJobUsd, studioModelPick, type StudioModelJob } from '../../video-studio/studio-models.util.js';
import { ttsModels } from '../../video-studio/tts/tts-price-table.js';
import {
  AI_PRICING_VERSION,
  pct,
  promptForLog,
  responseForLog,
  toolsHashOf,
} from '../utils/ai-usage-log.util.js';
import { messages } from '../../../core/database/schema/conversations.js';
import {
  loadOrgTimezone,
  rangeBoundary,
} from '../../../shared/utils/org-timezone.util.js';

/** Per model call on generateForService; the agent's per-turn signal is combined with it. */
export const DEFAULT_SERVICE_CALL_TIMEOUT_MS = 60_000;

/** generateForService: the per-call (or the caller's turn) AbortSignal fired before the provider answered. */
export class AiCallTimeoutError extends Error {
  readonly operationType: string;
  readonly timeoutMs: number;
  constructor(operationType: string, timeoutMs: number) {
    super(`AI call took too long (${operationType}, ${timeoutMs} ms)`);
    this.name = 'AiCallTimeoutError';
    this.operationType = operationType;
    this.timeoutMs = timeoutMs;
  }
}

export interface GenerateForServiceOptions {
  tools?: AITool[];
  /** Ask for one JSON object (Claude: system instruction; Gemini: JSON mime unless tools). */
  forceJson?: boolean;
  /** The member this call is for → ai_usage_logs.user_id. */
  userId?: string;
  /** Time for this one model call (default 60 s). */
  timeoutMs?: number;
  /** The caller's signal (e.g. one AI Agent turn); the context's signal is used when absent. */
  abortSignal?: AbortSignal;
  /** 'none': keep the tools declared (history has tool calls) but the model must answer in text. */
  toolChoice?: 'auto' | 'none';
}

/**
 * assertStudioSpendAllowed: the job's estimated cost would take spend past a cap, so it was
 * refused BEFORE anything was generated. Nothing is paused (unlike a cap that was really crossed).
 * A kind of AiSpendCapExceededError, so existing "budget reached" handling also covers it.
 */
export class AiSpendEstimateExceededError extends AiSpendCapExceededError {
  readonly estimateUsd: number;
  readonly preflight = true;
  constructor(
    organizationId: string,
    capUsd: number,
    spentUsd: number,
    estimateUsd: number,
    scope: string,
  ) {
    super(organizationId, capUsd, spentUsd, false, scope);
    this.estimateUsd = estimateUsd;
    // Fixed sentences (translated on web and phone); the amounts stay on the error's fields.
    this.message =
      scope === 'day'
        ? 'This would go past the daily AI budget. Nothing was generated. Raise the budget in Settings → AI or try again later.'
        : scope === 'month'
          ? 'This would go past the monthly AI budget. Nothing was generated. Raise the budget in Settings → AI or try again later.'
          : 'This would go past the daily AI budget for this kind of AI work. Nothing was generated. Raise the budget in Settings → AI or try again later.';
  }
}

/** A studio image reference: a data: / http(s) URL, or the bytes. */
export type StudioImageReference = string | { data: Buffer; mimeType: string };

/** Longest recording transcribeWordTimingsLong accepts (pieces of about 60 s each). */
const WORD_TIMINGS_MAX_SEGMENTS = 30;
/** How long one word-timings call may take before it is given up. */
const WORD_TIMINGS_TIMEOUT_MS = 120_000;
/** The Flash retry of a timed-out Pro word-timings call. */
const WORD_TIMINGS_FALLBACK_TIMEOUT_MS = 90_000;

/** A Veo clip larger than this is not loaded (clips are a few MB). */
const VEO_MAX_CLIP_BYTES = 100 * 1024 * 1024;
const VEO_OP_TTL_SECONDS = 24 * 60 * 60;
const MEDIA_TOOL_TIMEOUT_MS = 5 * 60 * 1000;

/** ffmpeg / ffprobe: output collected, stopped after a time limit. */
function runMediaTool(
  cmd: 'ffmpeg' | 'ffprobe',
  args: string[],
  timeoutMs = MEDIA_TOOL_TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} took too long`));
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else {
        const tail = err.split('\n').filter(Boolean).slice(-2).join(' ');
        reject(new Error(`${cmd} failed (${code}): ${tail}`.slice(0, 400)));
      }
    });
  });
}

async function probeDurationSec(file: string): Promise<number> {
  const out = await runMediaTool(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=nw=1:nk=1',
      file,
    ],
    60_000,
  );
  const d = parseFloat(out.trim());
  return Number.isFinite(d) && d > 0 ? d : 0;
}

/** A private temp folder for one media job, always cleared afterwards. */
async function withTempDir<T>(
  prefix: string,
  work: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await work(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

const MEDIA_EXT: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

export type GenerateForServiceResult = AIGenerateResponse & {
  /** The provider and model that answered. */
  provider: string;
  model: string;
};

/** The model the project's edit quality sets for this Studio job (High / Medium / Fast), if any. */
function studioQualityModel(job: StudioModelJob): string | null {
  if (job === 'timings') return null;
  const m = currentAiCallContext()?.studioModels?.[job];
  return typeof m === 'string' && isModelForJob(job, m) ? m.trim() : null;
}

@Injectable()
export class AiCoreService {
  private readonly logger = new Logger(AiCoreService.name);
  private readonly monitoringCache = new Map<
    string,
    { at: number; value: unknown }
  >();
  private static readonly MONITORING_TTL_MS = 15_000;

  /**
   * Sync hint only (env). Prefer canUseMultimodalEmbedding(orgId) for accuracy.
   */
  isMultimodalEmbeddingEnabled(): boolean {
    return !!resolveGeminiApiKeyFromEnv();
  }

  constructor(
    private readonly redis: RedisService,
    private readonly db: DatabaseService,
    private readonly eventEmitter: EventEmitter2,
    private readonly notifications: NotificationsService,
    // Optional so unit tests that build AiCoreService by hand keep working (no platform = org keys).
    @Optional() private readonly aiPlatform?: AiPlatformService,
    @Optional() private readonly aiCredits?: AiCreditsService,
  ) {}

  /**
   * The org's AI settings as its calls run them: behaviour from the org, keys + models from the
   * platform (System Console → AI platform) unless BYOK is on for the org and it has its own key.
   */
  private async effectiveFor(
    organizationId: string,
    orgSettings?: Record<string, any> | null,
  ): Promise<EffectiveAiSettings & { orgSettings: Record<string, any> }> {
    let settings = orgSettings;
    if (settings === undefined) {
      const [org] = await this.db.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId));
      settings = (org?.settings || {}) as Record<string, any>;
    }
    const all = (settings || {}) as Record<string, any>;
    const own = (all.aiSettings || {}) as Record<string, any>;
    if (!this.aiPlatform) return { settings: own, source: 'org', byokMode: 'off', byokKeyMissing: false, orgSettings: all };
    const eff = effectiveAiSettings(own, await this.aiPlatform.platform(), organizationId);
    return { ...eff, orgSettings: all };
  }

  /** Which key a call by this org runs on, without reading the org when the answer is fixed. */
  private async keySourceFor(organizationId: string): Promise<AiKeySource> {
    if (!this.aiPlatform) return 'org';
    const p = await this.aiPlatform.platform();
    if (!p.enabled) return 'org';
    if (byokModeForOrg(p, organizationId) === 'off') return 'platform';
    return (await this.effectiveFor(organizationId)).source;
  }

  /**
   * Credit checks before a paid call (System Console → AI platform → Credits). BYOK required with no
   * key → AI off for the org. Credits used up → AiCreditsExhaustedError (named like a spend cap so
   * every caller stops quietly and does not retry).
   */
  /** An AI Agent onboarding turn for an org still onboarding (free, no caps). */
  private async agentOnboarding(organizationId: string, operationType?: string | null): Promise<boolean> {
    if (operationType !== AGENT_ONBOARDING_OPERATION || !this.aiCredits) return false;
    return this.aiCredits.agentOnboardingOpen(organizationId);
  }

  private async assertCreditsAvailable(
    organizationId: string,
    estimateCredits = 0,
    operationType?: string,
    /** Reserve in the same atomic step ('call' / 'job'); omitted = only check (aiStopReason). */
    reserve?: CreditReservationKind,
    reservationId?: string,
  ): Promise<void> {
    if (!this.aiPlatform || !this.aiCredits) return;
    const eff = await this.effectiveFor(organizationId);
    // Agent onboarding runs on Leadhood's keys even for an org that must bring its own (it has none yet).
    if (eff.byokKeyMissing && !(await this.agentOnboarding(organizationId, operationType)))
      throw new AiCreditsExhaustedError(organizationId, 0, 0, 'byok_key');
    // operationType: onboarding work Leadhood pays for (§9.1) still runs when the org is out of credits.
    await this.aiCredits.assertCanSpend(organizationId, eff.source, eff.orgSettings, estimateCredits, operationType, reserve, reservationId);
  }

  /**
   * Why AI is off for the org right now, or null: 'credits' (used up) / 'byok_key' (must use its own
   * key, none saved). For jobs that would otherwise send a non-AI fallback (follow-ups) or start work.
   */
  async aiStopReason(organizationId: string): Promise<'credits' | 'byok_key' | null> {
    try {
      await this.assertCreditsAvailable(organizationId);
      return null;
    } catch (err) {
      if (err instanceof AiCreditsExhaustedError) return err.scope as 'credits' | 'byok_key';
      throw err;
    }
  }

  /**
   * For expensive jobs (Video Studio, batch photo runs): throws AiCreditsExhaustedError before the
   * job starts when the org cannot afford about `estimatedUsd` of real cost. Also runs the USD caps.
   */
  async assertCreditsFor(organizationId: string, estimatedUsd: number, operationType?: string, reservationId?: string): Promise<void> {
    const credits = this.aiPlatform ? creditsForCostUsd(estimatedUsd, await this.aiPlatform.credits()) : 0;
    // The estimate is reserved atomically (drawn down as the job's calls are logged), so parallel
    // jobs cannot both spend the same last credits.
    await this.assertCreditsAvailable(organizationId, credits, operationType, credits > 0 ? 'job' : 'call', credits > 0 ? reservationId : undefined);
    await this.assertSpendCapNotExceeded(organizationId, operationType, { creditsChecked: true });
  }

  /**
   * Frees the credits a studio job held with assertStudioSpendAllowed({ reservationId }) when the
   * job failed before it cost anything (nothing is charged for a failed clip, and the hold must
   * not make the next try look like "credits used up"). Never throws.
   */
  async releaseStudioReservation(organizationId: string, operationType: string, reservationId: string): Promise<void> {
    await this.aiCredits?.releaseReservation(organizationId, 'job', operationType, reservationId);
  }

  /** Credits a real cost would take today (for "this video will use about N credits"). */
  async estimateCredits(estimatedUsd: number): Promise<number> {
    if (!this.aiPlatform) return 0;
    return creditsForCostUsd(estimatedUsd, await this.aiPlatform.credits());
  }

  /**
   * Budget settings with credit caps turned into USD at today's platform rate (the rate is read
   * only when the org has a cap). The checks stay in USD; the owner's credit number is kept.
   */
  async budgetSettingsFor(aiSettings: Record<string, any> | null | undefined): Promise<AiBudgetSettings> {
    const rate = hasAnySpendCap(aiSettings) ? await this.estimateCredits(1).catch(() => 0) : 0;
    return resolveBudgetSettings(aiSettings, rate);
  }

  /** The org's credit balance (Plan & Billing, MCP, banners). */
  async creditStatus(organizationId: string) {
    if (!this.aiCredits) return null;
    const eff = await this.effectiveFor(organizationId);
    return this.aiCredits.status(organizationId, { settings: eff.orgSettings, source: eff.source });
  }

  /**
   * Key of a voice / video vendor (ElevenLabs, Kling, Runway, Luma, fal, Replicate) for this org:
   * the platform's, or the org's own under BYOK. Null = no key, the vendor is not available.
   * Env fallback: <VENDOR>_API_KEY (e.g. ELEVENLABS_API_KEY).
   */
  async resolveMediaKey(organizationId: string, vendor: MediaVendor): Promise<string | null> {
    if (!MEDIA_VENDORS.includes(vendor)) return null;
    // Higgsfield / HeyGen: only Leadhood's platform key, whatever the platform switch or BYOK says.
    if (isPlatformOnlyMediaVendor(vendor)) {
      const platform = this.aiPlatform ? await this.aiPlatform.platform() : null;
      return platformOnlyMediaKey(platform, vendor) || process.env[`${vendor.toUpperCase()}_API_KEY`]?.trim() || null;
    }
    const eff = await this.effectiveFor(organizationId);
    const key = eff.settings?.mediaKeys?.[vendor];
    if (typeof key === 'string' && key.trim()) return key.trim();
    if (eff.byokKeyMissing || eff.source === 'byok') return null;
    return process.env[`${vendor.toUpperCase()}_API_KEY`]?.trim() || null;
  }

  /** The org's chosen voice / video models (mediaModels), from the platform or its own under BYOK. */
  async mediaModels(organizationId: string): Promise<Record<string, any>> {
    const eff = await this.effectiveFor(organizationId);
    return (eff.settings?.mediaModels || {}) as Record<string, any>;
  }

  /** Real USD cost of a voice / video job from the System Console price table. */
  async mediaCostUsd(
    vendor: string,
    model: string | null | undefined,
    amount: { characters?: number; seconds?: number; calls?: number },
  ): Promise<number> {
    if (!this.aiPlatform) return 0;
    return mediaCostFromTable((await this.aiPlatform.credits()).mediaPrices, vendor, model, amount);
  }

  /**
   * Price of one voice / video job (fal.ai, Replicate, Runway, Higgsfield, ElevenLabs, Gemini voice):
   * a System Console "vendor:model" override row when one exists, else the module's own table price
   * `tableUsd`. Used for the quote before the job AND the cost logged after it.
   */
  async mediaQuoteUsd(
    vendor: string,
    model: string | null | undefined,
    amount: { characters?: number; seconds?: number; calls?: number },
    tableUsd: number,
  ): Promise<number> {
    const prices = this.aiPlatform ? (await this.aiPlatform.credits()).mediaPrices : {};
    return mediaQuoteFromTable(prices, vendor, model, amount, tableUsd);
  }

  /** Price shown before one AI picture is made with the org's Studio image model (1K image). */
  async studioImageEstimateUsd(organizationId: string): Promise<number> {
    return geminiImageEstimateUsd(studioImageModel(await this.getSettings(organizationId)));
  }

  /** Price shown before one AI product photo is made with the org's photo model (1K image). */
  async productImageEstimateUsd(organizationId: string): Promise<number> {
    const settings = await this.getSettings(organizationId);
    const model =
      (typeof settings?.imageModel === 'string' && /^gemini-.*image/i.test(settings.imageModel) ? settings.imageModel : null) ||
      process.env.GEMINI_IMAGE_MODEL ||
      'gemini-2.5-flash-image';
    return geminiImageEstimateUsd(model);
  }

  /**
   * Before a voice / video vendor call: USD caps + credits. Call it right before each paid request
   * (estimatedUsd = the price of that request) so a job stops cleanly when credits run out.
   */
  async assertMediaSpend(organizationId: string, operationType: string, estimatedUsd = 0): Promise<void> {
    // assertCreditsFor runs the USD caps too; one reservation per paid request.
    if (estimatedUsd > 0) await this.assertCreditsFor(organizationId, estimatedUsd, operationType);
    else await this.assertSpendCapNotExceeded(organizationId, operationType);
  }

  /**
   * Log one voice / video vendor call (ElevenLabs characters, generated video seconds…) with its
   * price-table cost, so it is charged in credits like every other AI call. `costUsd` wins when the
   * vendor reported the real cost. Returns the cost logged.
   */
  async logMediaUsage(
    organizationId: string,
    input: {
      operationType: string;
      vendor: string;
      model: string;
      characters?: number;
      seconds?: number;
      calls?: number;
      costUsd?: number;
      latencyMs?: number;
      userId?: string | null;
      metadata?: Record<string, unknown>;
      /** The job ran on a key the org saved itself (videoProviderKeyInfo): logged with 0 credits. */
      ownKey?: boolean;
    },
  ): Promise<number> {
    const cost =
      typeof input.costUsd === 'number' && Number.isFinite(input.costUsd)
        ? input.costUsd
        : await this.mediaCostUsd(input.vendor, input.model, input);
    const provider = ['openai', 'gemini', 'claude', 'self_hosted', 'groq', ...MEDIA_VENDORS].includes(input.vendor)
      ? input.vendor
      : 'self_hosted';
    await this.logUsage(
      organizationId,
      input.operationType,
      { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      input.latencyMs ?? 0,
      provider,
      input.model,
      undefined,
      undefined,
      cost,
      undefined,
      {
        vendor: input.vendor,
        ...(input.characters ? { characters: input.characters } : {}),
        ...(input.seconds ? { seconds: input.seconds } : {}),
        ...(input.metadata ?? {}),
        ...(input.ownKey ? { keySource: 'own' } : {}),
      },
      input.userId ?? null,
    );
    return cost;
  }

  private async getProvider(
    organizationId: string,
    fallback = false,
    effortLevel: 'high' | 'low' = 'high',
    operationType?: string,
    // The caller's Claude effort for this job; an effort the owner saved for the service wins.
    claudeEffort?: ClaudeEffort,
  ): Promise<{
    provider: IAIProvider;
    providerType: string;
    model: string;
    /** Claude thinking depth used for this call (undefined on other providers). */
    effort?: string;
  }> {
    // R10 smoke suite (docs/ai-smoke.md): AI_FAKE_PROVIDER=true outside production replaces every
    // model with a deterministic stub. Logged as self_hosted / fake-deterministic at zero cost.
    if (isFakeProviderEnabled()) {
      return {
        provider: new FakeProvider({
          apiKey: 'fake',
          model: FakeProvider.MODEL,
        }),
        providerType: 'self_hosted',
        model: FakeProvider.MODEL,
      };
    }

    const eff = await this.effectiveFor(organizationId);
    // Agent onboarding runs on Leadhood's keys even for an org that must bring its own (it has none yet).
    if (eff.byokKeyMissing && !(await this.agentOnboarding(organizationId, operationType)))
      throw new AiCreditsExhaustedError(organizationId, 0, 0, 'byok_key');
    const aiSettings = eff.settings;
    // Platform keys / BYOK: no env key fallback for an org that must bring its own key.
    const envKeys = eff.source !== 'byok';

    let providerType = aiSettings.provider || 'openai';

    if (fallback) {
      providerType = aiSettings.fallbackProvider || 'gemini';
    }

    // Current ids only (gemini-1.5-* and llama3-8b-8192 are retired at the providers).
    let model = aiSettings.model || defaultMainModel(providerType);
    if (fallback && aiSettings.fallbackModel) {
      model = aiSettings.fallbackModel;
    } else if (fallback && providerType !== aiSettings.provider) {
      // The main model id means nothing to another provider.
      model = PROVIDER_DEFAULT_MODEL[providerType as AiProvider] || model;
    }

    // A model chosen for this job's service (Settings → AI → Models per service) wins.
    let route = fallback ? null : serviceRoute(aiSettings, operationType);
    // Studio → Settings → AI models: the owner's pick for this Studio job wins over the service route.
    const studioJob = fallback ? null : studioModelJobForOperation(operationType);
    const studioPick = studioJob
      ? (studioQualityModel(studioJob) ?? studioModelPick(eff.orgSettings, studioJob))
      : null;
    const studioProvider = studioPick ? providerOfModel(studioPick) : null;
    if (studioPick && studioProvider) {
      route = {
        service: route?.service ?? 'video_scripts',
        provider: studioProvider,
        model: studioPick,
        effort: route?.effort,
      } as NonNullable<typeof route>;
    }
    // A route whose provider lost its key falls back to the main provider instead of a 401.
    if (
      route &&
      route.provider !== 'self_hosted' &&
      !providerApiKey(aiSettings, route.provider) &&
      !(envKeys && route.provider === 'claude' && process.env.ANTHROPIC_API_KEY)
    ) {
      this.logger.warn(
        `No ${route.provider} key for service ${route.service}; using the main model`,
      );
      route = null;
    }
    if (route) {
      providerType = route.provider;
      model = route.model;
    } else if (
      effortLevel === 'low' &&
      (!fallback || providerType === aiSettings.provider)
    ) {
      // Override for low effort tasks. Not on a fallback of another provider: the main
      // provider's low-effort model id means nothing there.
      if (aiSettings.lowEffortModel) {
        model = aiSettings.lowEffortModel;
      } else {
        // self_hosted keeps the saved model ('' must not reach the API).
        if (providerType !== 'self_hosted')
          model = defaultLowEffortModel(providerType);
      }
    }

    const config: AIProviderConfig = {
      apiKey:
        providerApiKey(aiSettings, providerType) ||
        (envKeys && providerType === 'claude' ? process.env.ANTHROPIC_API_KEY : undefined) ||
        (envKeys ? process.env.AI_API_KEY : undefined) ||
        'dummy_key',
      model,
      effort:
        providerType === 'claude'
          ? route?.effort || claudeEffort || DEFAULT_CLAUDE_EFFORT
          : undefined,
      baseUrl:
        providerType === 'self_hosted'
          ? (fallback ? aiSettings.fallbackBaseUrl : aiSettings.baseUrl) ||
            selfHostedBaseUrl(aiSettings) ||
            'http://localhost:11434/v1'
          : undefined,
    };

    let providerInstance: IAIProvider;
    switch (providerType) {
      case 'groq':
        providerInstance = new OpenAIProvider({
          ...config,
          baseUrl: 'https://api.groq.com/openai/v1',
          model: config.model || defaultLowEffortModel('groq'),
        });
        break;
      case 'openai':
        providerInstance = new OpenAIProvider(config);
        break;
      case 'gemini':
        providerInstance = new GeminiProvider(config);
        break;
      case 'claude':
        providerInstance = new ClaudeProvider(config);
        break;
      case 'self_hosted':
        // Any OpenAI-compatible server (OpenRouter, DeepSeek, Ollama): the OpenAI provider sends
        // the whole conversation and the tools; SelfHostedProvider sent only the last message.
        providerInstance = new OpenAIProvider(config);
        break;
      default:
        providerInstance = new OpenAIProvider(config);
    }

    return {
      provider: providerInstance,
      providerType,
      model,
      effort: config.effort,
    };
  }

  /**
   * The org's AI settings as its calls use them (platform keys/models merged in; see effectiveFor).
   * Includes key values: never send it to a client (use publicAiSettings / publicAiModelSettings).
   */
  async getSettings(organizationId: string) {
    const eff = await this.effectiveFor(organizationId);
    return (
      (Object.keys(eff.settings).length ? eff.settings : null) || {
        provider: 'openai',
        model: 'gpt-4o',
        fallbackEnabled: false,
      }
    );
  }

  /**
   * Does this key work with its provider? Uses only the key given (never a saved one), so a bad
   * new key is not hidden by a good old one. self_hosted cannot be checked here.
   */
  async verifyApiKey(
    provider: string,
    key: string,
    baseUrl?: string | null,
  ): Promise<'ok' | 'failed' | 'unverified'> {
    const urls: Record<
      string,
      { url: string; headers: Record<string, string> }
    > = {
      gemini: {
        url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
        headers: { 'x-goog-api-key': key },
      },
      openai: {
        url: `${(baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '')}/models`,
        headers: { Authorization: `Bearer ${key}` },
      },
      groq: {
        url: 'https://api.groq.com/openai/v1/models',
        headers: { Authorization: `Bearer ${key}` },
      },
      claude: {
        url: 'https://api.anthropic.com/v1/models?limit=1',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      },
    };
    if (baseUrl) {
      urls.self_hosted = {
        url: `${baseUrl.replace(/\/$/, '')}/models`,
        headers: { Authorization: `Bearer ${key}` },
      };
    }
    // Video Studio clip makers. Each check is a cheap read that needs a valid key and makes nothing.
    const videoUrls: Record<
      string,
      { url: string; headers: Record<string, string>; okStatuses?: number[] }
    > = {
      replicate: {
        url: 'https://api.replicate.com/v1/account',
        headers: { Authorization: `Bearer ${key}` },
      },
      runway: {
        url: 'https://api.dev.runwayml.com/v1/organization',
        headers: {
          Authorization: `Bearer ${key}`,
          'X-Runway-Version': '2024-11-06',
        },
      },
      // ElevenLabs (Studio voice): the account read makes nothing and costs nothing.
      elevenlabs: {
        url: 'https://api.elevenlabs.io/v1/user',
        headers: { 'xi-api-key': key },
      },
      // fal has no "who am I" call: the status of a request id that does not exist answers 401 /
      // 403 for a bad key and 404 / 422 for a good one.
      fal: {
        url: 'https://queue.fal.run/fal-ai/fast-sdxl/requests/00000000-0000-4000-8000-000000000000/status',
        headers: { Authorization: `Key ${key}` },
        okStatuses: [404, 405, 422],
      },
      // Higgsfield: the same idea (status of a request that does not exist); key = "ID:SECRET".
      higgsfield: {
        url: 'https://api.higgsfield.ai/requests/00000000-0000-4000-8000-000000000000/status',
        headers: { Authorization: `Key ${key.replace(/^Key\s+/i, '')}` },
        okStatuses: [404, 405, 422],
      },
    };
    const video = videoUrls[provider];
    if (video) {
      try {
        const res = await fetch(video.url, {
          headers: video.headers,
          signal: AbortSignal.timeout(15000),
        });
        if (res.ok || video.okStatuses?.includes(res.status)) return 'ok';
        return res.status === 401 || res.status === 403
          ? 'failed'
          : 'unverified';
      } catch {
        return 'unverified';
      }
    }
    const target = urls[provider];
    if (!target) return 'unverified';
    try {
      const res = await fetch(target.url, {
        headers: target.headers,
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) return 'ok';
      return res.status === 401 || res.status === 403 || res.status === 400
        ? 'failed'
        : 'unverified';
    } catch {
      return 'unverified';
    }
  }

  /**
   * Settings → AI and MCP update_ai_model_settings: build the patch, test each new key with its
   * provider (a rejected key saves nothing), save. Throws BadRequestException with a plain message.
   */
  async applyModelSettings(organizationId: string, args: Record<string, unknown>) {
    // Higgsfield / HeyGen run only on Leadhood's platform account: an org never saves its own key.
    if (args.mediaKeys !== undefined && platformOnlyKeysIn(args.mediaKeys).length) {
      throw new BadRequestException(
        'Higgsfield and HeyGen run on the Leadhood platform account and are charged in credits. A workspace cannot save its own key for them.',
      );
    }
    if (this.aiPlatform) {
      const platform = await this.aiPlatform.platform();
      if (!orgMayEditAiKeys(platform, organizationId)) {
        throw new BadRequestException(
          'AI keys and models are managed by Leadhood for this workspace. Ask Leadhood support to switch on "Use your own AI key" (BYOK) if you want to use your own.',
        );
      }
      if (platform.enabled) {
        // BYOK: edit the org's own keys/models only (never copy the platform's into the org).
        const [org] = await this.db.db
          .select({ settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, organizationId));
        const own = ((org?.settings as any)?.aiSettings || {}) as Record<string, any>;
        return this.applyModelPatch(own, args, (patch) => this.updateSettings(organizationId, patch));
      }
    }
    return this.applyModelPatch(await this.getSettings(organizationId), args, (patch) =>
      this.updateSettings(organizationId, patch),
    );
  }

  /** System Console → AI platform: the keys/models every org without BYOK runs on (super admin). */
  async applyPlatformModelSettings(args: Record<string, unknown>, userId: string | null) {
    if (!this.aiPlatform) throw new BadRequestException('AI platform settings are not available');
    const raw = ((await this.aiPlatform.savedRaw(AI_PLATFORM_SETTING_KEY)) || {}) as Record<string, any>;
    const current = pickPlatformFields(raw.ai);
    return this.applyModelPatch(current, args, async (patch) => {
      const ai = pickPlatformFields({ ...current, ...patch });
      await this.aiPlatform!.save(AI_PLATFORM_SETTING_KEY, { ...raw, ai }, userId);
      return ai;
    });
  }

  private async applyModelPatch(
    current: Record<string, any>,
    args: Record<string, unknown>,
    save: (patch: Record<string, unknown>) => Promise<Record<string, any>>,
  ) {
    let built;
    try {
      built = buildAiModelPatch(args, current, { allowEmpty: args.mediaKeys !== undefined || args.mediaModels !== undefined });
      Object.assign(built.patch, buildMediaPatch(args, current));
      if (!Object.keys(built.patch).length) throw new Error('Nothing to change');
    } catch (err: any) {
      throw new BadRequestException(err?.message || 'Bad settings');
    }
    if (built.embeddingChanged && args.confirmEmbeddingChange !== true) {
      throw new BadRequestException(
        'Changing embeddingModel makes product / knowledge search need a re-embed (costs AI budget). Call again with confirmEmbeddingChange=true to go ahead.',
      );
    }
    const merged = { ...current, ...built.patch };
    const keyChecks: Record<string, string> = {};
    for (const k of built.keysToVerify) {
      const baseUrl =
        k.field === 'apiKey'
          ? merged.baseUrl
          : k.field === 'fallbackApiKey'
            ? merged.fallbackBaseUrl
            : k.provider === 'self_hosted'
              ? selfHostedBaseUrl(merged)
              : null;
      const result = await this.verifyApiKey(
        k.provider,
        k.key,
        baseUrl as string | null,
      );
      if (result === 'failed') {
        throw new BadRequestException(
          `${k.provider} rejected the key (${k.field}). Nothing was saved; check the key and try again.`,
        );
      }
      keyChecks[k.field] =
        result === 'ok' ? 'key works' : 'saved, could not be tested';
    }
    for (const k of buildMediaKeysToVerify(args)) {
      const result = await this.verifyMediaKey(k.vendor, k.key);
      if (result === 'failed') {
        throw new BadRequestException(`${k.vendor} rejected the key. Nothing was saved; check the key and try again.`);
      }
      keyChecks[`mediaKeys.${k.vendor}`] = result === 'ok' ? 'key works' : 'saved, could not be tested';
    }
    const saved = await save(built.patch);
    return { saved, changed: Object.keys(built.patch), keyChecks, embeddingChanged: built.embeddingChanged };
  }

  /** ElevenLabs has a cheap key check; the video vendors are saved untested. */
  private async verifyMediaKey(vendor: MediaVendor, key: string): Promise<'ok' | 'failed' | 'unverified'> {
    if (vendor === 'heygen') {
      try {
        const res = await fetch('https://api.heygen.com/v2/user/remaining_quota', {
          headers: { 'X-Api-Key': key, Accept: 'application/json' },
          signal: AbortSignal.timeout(15000),
        });
        if (res.ok) return 'ok';
        return res.status === 401 || res.status === 403 ? 'failed' : 'unverified';
      } catch {
        return 'unverified';
      }
    }
    if (vendor !== 'elevenlabs') return 'unverified';
    try {
      const res = await fetch('https://api.elevenlabs.io/v1/user', {
        headers: { 'xi-api-key': key },
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) return 'ok';
      return res.status === 401 || res.status === 403 ? 'failed' : 'unverified';
    } catch {
      return 'unverified';
    }
  }

  private isRetiredGeminiModel(name: string): boolean {
    return /gemini-(1\.5|2\.0|2\.5)([.-]|$)/i.test(name);
  }

  /** Gemini models that can make photos (generateImageFromReference accepts gemini-…image… only). */
  private isGeminiImageModel(model: {
    name?: string;
    supportedGenerationMethods?: string[];
  }): boolean {
    const name = String(model.name || '').replace(/^models\//, '');
    // No retired-model filter: the default photo model is gemini-2.5-flash-image.
    if (!/^gemini-.*image/i.test(name)) return false;
    return Boolean(
      model.supportedGenerationMethods?.includes('generateContent'),
    );
  }

  private isGeminiTranscriptionModel(model: {
    name?: string;
    supportedGenerationMethods?: string[];
  }): boolean {
    const name = String(model.name || '').replace(/^models\//, '');
    if (!name.includes('gemini')) return false;
    if (this.isRetiredGeminiModel(name)) return false;
    if (!model.supportedGenerationMethods?.includes('generateContent')) {
      return false;
    }
    return !/embedding|image|tts|robotics|computer-use|native-audio|live/i.test(
      name,
    );
  }

  /**
   * Settings → AI: who manages this org's keys. managedBy 'platform' = Leadhood's keys (page shows
   * models read-only, no key fields); 'byok' = its own keys; 'org' = platform keys switched off.
   */
  async keyAccess(organizationId: string) {
    const eff = await this.effectiveFor(organizationId);
    const platform = this.aiPlatform ? await this.aiPlatform.platform() : null;
    return {
      managedBy: eff.source,
      byokMode: eff.byokMode,
      canEditKeys: !platform || orgMayEditAiKeys(platform, organizationId),
      byokKeyMissing: eff.byokKeyMissing,
    };
  }

  /** System Console: models the platform's key for `provider` can use. */
  async getPlatformModels(provider: string, purpose: 'chat' | 'transcription' | 'image' = 'chat') {
    const platform = this.aiPlatform ? await this.aiPlatform.platform() : null;
    const key = platform ? providerApiKey(platform.ai, provider as AiProvider) : null;
    return this.getAvailableModels('00000000-0000-0000-0000-000000000000', provider, key || undefined, purpose);
  }

  async getAvailableModels(
    organizationId: string,
    provider: string,
    apiKeyOverride?: string,
    purpose: 'chat' | 'transcription' | 'image' = 'chat',
  ) {
    if (provider === 'gemini') {
      try {
        const settings = await this.getSettings(organizationId);
        const mapGeminiModels = (models: any[]) => {
          const listed = (models || [])
            .filter((m: any) =>
              purpose === 'image'
                ? this.isGeminiImageModel(m)
                : this.isGeminiTranscriptionModel(m),
            )
            .map((m: any) => {
              const id = String(m.name || '').replace(/^models\//, '');
              return {
                value: id,
                name: String(m.displayName || '').trim() || id,
              };
            });
          // Google names several ids the same ("Nano Banana Pro" for the preview and the stable
          // model) and photo models only by code name, so the id goes next to those names.
          const count = new Map<string, number>();
          for (const m of listed)
            count.set(m.name, (count.get(m.name) || 0) + 1);
          return listed.map((m) => ({
            value: m.value,
            label:
              m.name !== m.value &&
              (purpose === 'image' || (count.get(m.name) || 0) > 1)
                ? `${m.name} (${m.value})`
                : m.name,
          }));
        };

        const fetchModels = async (apiKey: string) => {
          const trimmed = String(apiKey || '').trim();
          if (!trimmed) return null;
          const response = await fetch(
            'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
            { headers: { 'x-goog-api-key': trimmed } },
          );
          if (!response.ok) {
            const body = await response.text().catch(() => '');
            this.logger.warn(
              `Gemini models.list failed (${response.status}): ${body.slice(0, 240)}`,
            );
            return null;
          }
          const data = await response.json();
          return mapGeminiModels(data.models || []);
        };

        // Typed form key first, then saved org keys.
        const seen = new Set<string>();
        const candidates = [
          apiKeyOverride,
          providerApiKey(settings, 'gemini'),
          settings.apiKey,
          settings.fallbackApiKey,
          // Photos use whichever saved key is a Gemini key (see generateImageFromReference).
          purpose === 'image'
            ? await this.resolveGeminiApiKey(organizationId)
            : null,
        ].filter((candidate): candidate is string => {
          const trimmed = String(candidate || '').trim();
          if (!trimmed || seen.has(trimmed)) return false;
          seen.add(trimmed);
          return true;
        });

        for (const candidate of candidates) {
          const listed = await fetchModels(candidate);
          if (listed && listed.length > 0) return listed;
        }

        return [];
      } catch (error) {
        this.logger.warn(
          `Gemini models.list threw: ${error instanceof Error ? error.message : error}`,
        );
        return [];
      }
    }

    if (provider === 'groq') {
      try {
        let key = apiKeyOverride;
        if (!key) {
          const settings = await this.getSettings(organizationId);
          key = providerApiKey(settings, 'groq') || settings.apiKey;
        }

        const fallbackModels = [
          { value: 'llama3-8b-8192', label: 'llama3-8b-8192' },
          { value: 'llama3-70b-8192', label: 'llama3-70b-8192' },
          { value: 'mixtral-8x7b-32768', label: 'mixtral-8x7b-32768' },
        ];

        if (!key) return fallbackModels;

        const response = await fetch('https://api.groq.com/openai/v1/models', {
          headers: {
            Authorization: `Bearer ${key}`,
          },
        });

        if (!response.ok) return fallbackModels;

        const data = await response.json();
        return data.data
          .filter((m: any) => m.id && !m.id.includes('whisper'))
          .sort((a: any, b: any) => b.created - a.created)
          .map((m: any) => ({
            value: m.id,
            label: m.id,
          }));
      } catch (error) {
        return [{ value: 'llama3-8b-8192', label: 'llama3-8b-8192' }];
      }
    }

    if (provider === 'claude' || provider === 'self_hosted') {
      return this.listCompatibleModels(
        organizationId,
        provider,
        apiKeyOverride,
      );
    }

    if (provider !== 'openai') {
      return [];
    }

    try {
      let key = apiKeyOverride;
      if (!key) {
        const settings = await this.getSettings(organizationId);
        key = providerApiKey(settings, 'openai') || settings.apiKey;
      }

      if (!key) {
        return [];
      }

      const response = await fetch('https://api.openai.com/v1/models', {
        headers: {
          Authorization: `Bearer ${key}`,
        },
      });

      if (!response.ok) {
        this.logger.error(
          `Failed to fetch OpenAI models: ${response.statusText}`,
        );
        return [];
      }

      const data = await response.json();

      const chatModels = data.data
        .filter(
          (m: any) =>
            m.id.startsWith('gpt') ||
            m.id.startsWith('o1') ||
            m.id.startsWith('o3'),
        )
        .sort((a: any, b: any) => b.created - a.created)
        .map((m: any) => ({ value: m.id, label: m.id }));

      return chatModels;
    } catch (error: any) {
      this.logger.error(`Failed to fetch available models: ${error.message}`);
      return [];
    }
  }

  /**
   * Chat models from Anthropic's model list, or from an OpenAI-compatible server's /models
   * (OpenRouter, DeepSeek, Ollama), with the typed key or the provider's saved key.
   */
  private async listCompatibleModels(
    organizationId: string,
    provider: 'claude' | 'self_hosted',
    apiKeyOverride?: string,
  ): Promise<Array<{ value: string; label: string }>> {
    const settings = await this.getSettings(organizationId);
    const key = String(
      apiKeyOverride || providerApiKey(settings, provider) || '',
    ).trim();
    try {
      if (provider === 'claude') {
        if (!key) return [];
        const response = await fetch(
          'https://api.anthropic.com/v1/models?limit=100',
          {
            headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
            signal: AbortSignal.timeout(15000),
          },
        );
        if (!response.ok) return [];
        const data = await response.json();
        return (data.data || []).map((m: any) => ({
          value: String(m.id),
          label: m.display_name ? `${m.display_name} (${m.id})` : String(m.id),
        }));
      }
      const baseUrl = selfHostedBaseUrl(settings);
      if (!baseUrl) return [];
      const response = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) return [];
      const data = await response.json();
      return (data.data || [])
        .filter((m: any) => m?.id)
        .map((m: any) => ({
          value: String(m.id),
          label: String(m.name || m.id),
        }));
    } catch (error: any) {
      this.logger.warn(
        `${provider} models list failed: ${error?.message || error}`,
      );
      return [];
    }
  }

  /**
   * Closed-deal reopen guard settings (aiSettings.reopenGuard): on/off, greeting and requirement
   * word lists, Greeting Sender threshold + window. Read by conversation.resolver; edited on the
   * AI Orchestration page and via get/update_ai_orchestration_settings.
   */
  async getReopenGuardSettings(
    organizationId: string,
  ): Promise<ReopenGuardSettings> {
    return loadReopenGuardSettings(this.db.db, organizationId);
  }

  async updateReopenGuardSettings(
    organizationId: string,
    patch: Parameters<typeof saveReopenGuardSettings>[2],
  ): Promise<ReopenGuardSettings> {
    return saveReopenGuardSettings(this.db.db, organizationId, patch);
  }

  /**
   * Self-improving rules: always-on rule budget (maxCoreRules) and auto-approve limits
   * (aiSettings.ruleAutoApprove, off by default). Edited on the AI Orchestration page and via
   * get/update_ai_orchestration_settings.
   */
  async getRuleImprovementSettings(
    organizationId: string,
  ): Promise<RuleImprovementSettings> {
    return loadRuleImprovementSettings(this.db.db, organizationId);
  }

  async updateRuleImprovementSettings(
    organizationId: string,
    patch: RuleImprovementPatch,
  ): Promise<RuleImprovementSettings> {
    return saveRuleImprovementSettings(this.db.db, organizationId, patch);
  }

  /** Customer type classification thresholds / cadence (aiSettings.segmentClassification). */
  async getSegmentClassificationSettings(
    organizationId: string,
  ): Promise<SegmentClassificationSettingsView> {
    return loadSegmentClassificationSettings(this.db.db, organizationId);
  }

  async updateSegmentClassificationSettings(
    organizationId: string,
    patch: SegmentClassificationPatch,
  ): Promise<SegmentClassificationSettingsView> {
    return saveSegmentClassificationSettings(this.db.db, organizationId, patch);
  }

  async updateSettings(organizationId: string, aiSettings: any) {
    // Platform keys on and no BYOK for this org: its key/model fields are not its to change.
    if (this.aiPlatform && aiSettings && typeof aiSettings === 'object') {
      const platform = await this.aiPlatform.platform();
      if (platform.enabled && !orgMayEditAiKeys(platform, organizationId)) {
        const kept: Record<string, unknown> = { ...aiSettings };
        for (const f of PLATFORM_AI_FIELDS) delete kept[f];
        aiSettings = kept;
      }
    }
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));

    const currentSettings = org?.settings || {};
    const updatedSettings = {
      ...currentSettings,
      aiSettings: {
        ...(currentSettings.aiSettings || {}),
        ...aiSettings,
      },
    };

    await this.db.db
      .update(organizations)
      .set({
        settings: updatedSettings,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));

    return updatedSettings.aiSettings;
  }

  /**
   * Partial update of the org's follow-up policy (§10i) — merges onto the resolved current
   * policy (not a raw shallow merge) so an MCP/UI caller can patch a single field (e.g. just
   * maxAttempts) without wiping the others.
   */
  async updateFollowupPolicy(
    organizationId: string,
    patch: Partial<FollowupPolicy>,
  ): Promise<FollowupPolicy> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));

    const currentPolicy = resolveFollowupPolicy(
      org?.settings as Record<string, unknown>,
    );
    const mergedPolicy: FollowupPolicy = {
      ...currentPolicy,
      ...definedOnly(patch),
    };

    await this.updateSettings(organizationId, { followupPolicy: mergedPolicy });

    return mergedPolicy;
  }

  /**
   * Credits used up / key rejected: remember it (first seen + last seen) so Agent Watch can tell
   * the owner at once instead of the bot going quiet. A successful call clears it (logUsage).
   */
  async noteProviderFailure(organizationId: string, error: unknown) {
    const msg = String((error as Error)?.message || error);
    const kind = /prepayment credits|\b402\b|billing|quota/i.test(msg)
      ? 'credits'
      : /api key not valid|API_KEY_INVALID|permission denied|PERMISSION_DENIED|unauthorized|\b401\b|\b403\b/i.test(
            msg,
          )
        ? 'key'
        : null;
    if (!kind) return;
    const key = `ai:health:${organizationId}`;
    try {
      const prev = JSON.parse((await this.redis.get(key)) || 'null') as {
        since?: string;
      } | null;
      const now = new Date().toISOString();
      await this.redis.set(
        key,
        JSON.stringify({ kind, since: prev?.since || now, last: now }),
        6 * 3600,
      );
    } catch {
      /* health flag is best effort */
    }
  }

  /** The org's AI health flag (null = calls are going through). */
  async providerHealth(
    organizationId: string,
  ): Promise<{ kind: 'credits' | 'key'; since: string; last: string } | null> {
    try {
      return JSON.parse(
        (await this.redis.get(`ai:health:${organizationId}`)) || 'null',
      );
    } catch {
      return null;
    }
  }

  private async logUsage(
    organizationId: string,
    operationType: string,
    usage: AIGenerateResponse['usage'],
    latencyMs: number,
    providerType: string,
    model: string,
    promptData?: any,
    responseData?: any,
    costOverrideUsd?: number,
    /** Claude thinking depth of this call (metadata.effort). */
    effort?: string,
    extraMetadata?: Record<string, unknown>,
    userId?: string | null,
  ) {
    // A call went through: AI is healthy again.
    void this.redis.del(`ai:health:${organizationId}`).catch(() => undefined);
    let loggedCredits = 0;
    try {
      // Who the call was for (R2): set once per customer turn by AiAgentService, read here so the
      // ~40 call sites stay untouched. Empty outside a wrapped flow.
      const ctx = currentAiCallContext();
      const ctxMatches =
        !ctx?.organizationId || ctx.organizationId === organizationId;
      // Estimate Cost
      const promptTok = usage.promptTokens || 0;
      const compTok = usage.completionTokens || 0;
      const cachedTok = usage.cachedTokens || 0;
      // Per-provider price tables; OpenAI / Groq / OpenRouter are priced too (they logged $0 or a
      // flat guess before), an unknown model above every listed price.
      let cost = textCallCostUsd(providerType, model, usage);
      // Callers that know the exact per-modality price (embeddings, §10af) pass it directly.
      if (
        typeof costOverrideUsd === 'number' &&
        Number.isFinite(costOverrideUsd)
      ) {
        cost = costOverrideUsd;
      }
      // Credits: whose key ran the call, and what it costs in credits at today's margin.
      let billedBy: BilledBy = 'org';
      let credits = 0;
      if (this.aiCredits) {
        try {
          billedBy = await this.aiCredits.billedBy(organizationId, await this.keySourceFor(organizationId));
          // Agent onboarding of an org that must bring its own key but has none yet ran on
          // Leadhood's key (generateTextWithGeminiModel): Leadhood's cost, never a $0 BYOK row.
          if (
            billedBy === 'byok' &&
            operationType === AGENT_ONBOARDING_OPERATION &&
            (await this.effectiveFor(organizationId)).byokKeyMissing &&
            (await this.agentOnboarding(organizationId, operationType))
          ) {
            billedBy = 'platform';
          }
          // A voice / video call made with a key the org saved itself (videoProviderKeyInfo): the
          // org pays the vendor, so no credits, whatever key runs its text AI.
          if (extraMetadata?.keySource === 'own' && billedBy !== 'org') billedBy = 'byok';
          // The reverse: a reused platform-library clip, or a Higgsfield / HeyGen job (only ever
          // Leadhood's account), is Leadhood's cost even when the org brings its own text-AI key.
          else if (
            billedBy === 'byok' &&
            extraMetadata?.keySource !== 'own' &&
            (!!extraMetadata?.libraryReuse ||
              isPlatformOnlyMediaVendor(typeof extraMetadata?.externalProvider === 'string' ? extraMetadata.externalProvider : ''))
          ) {
            billedBy = 'platform';
          }
          credits = await this.aiCredits.creditsFor(cost, billedBy);
          // A platform-library clip reused for this org (no vendor cost): charged the credits the clip
          // cost when first made, and never less than what making it again would cost today.
          const reuse = extraMetadata?.libraryReuse as
            | { credits?: unknown; floorUsd?: unknown }
            | undefined;
          if (reuse && billedBy !== 'byok') {
            const fixed = Number(reuse.credits);
            const floor = await this.aiCredits.creditsFor(Math.max(0, Number(reuse.floorUsd) || 0), billedBy);
            credits = Math.max(credits, Number.isFinite(fixed) && fixed > 0 ? fixed : 0, floor);
          }
          // A media job whose vendor sent no exact price: never fewer credits than its quote.
          const floorUsd = Number(extraMetadata?.creditsFloorUsd);
          if (!reuse && Number.isFinite(floorUsd) && floorUsd > cost && billedBy !== 'byok') {
            credits = Math.max(credits, await this.aiCredits.creditsFor(floorUsd, billedBy));
          }
          // The vendor billed Leadhood but the org got nothing (the finished clip could not be
          // saved): the cost is recorded for the platform, the org pays no credits.
          if (extraMetadata?.platformAbsorbed === true) credits = 0;
          // Onboarding work in the org's first days: Leadhood pays, up to the cap (§9.1).
          billedBy = await this.aiCredits.claimOnboarding(organizationId, operationType, credits, billedBy);
        } catch (creditErr) {
          this.logger.warn(`Credit pricing failed for ${organizationId}: ${creditErr}`);
        }
      }

      const logEntry = await this.db.db
        .insert(aiUsageLogs)
        .values({
          organizationId,
          // The member whose AI Agent turn / draft this was (per-member cost on the Impact page).
          ...(userId ? { userId } : {}),
          provider: providerType as any,
          model,
          operationType,
          promptTokens: promptTok,
          completionTokens: compTok,
          totalTokens: usage.totalTokens || promptTok + compTok,
          cachedTokens: cachedTok,
          cacheCreatedTokens: usage.cacheCreatedTokens || 0,
          latencyMs,
          costEstimate: cost.toFixed(6),
          leadId: ctxMatches ? (ctx?.leadId ?? null) : null,
          conversationId: ctxMatches ? (ctx?.conversationId ?? null) : null,
          turnId: ctxMatches ? (ctx?.turnId ?? null) : null,
          language: ctxMatches ? (ctx?.language ?? null) : null,
          employeeId: ctxMatches ? (ctx?.employeeId ?? null) : null,
          runId: ctxMatches ? (ctx?.runId ?? null) : null,
          service: serviceForOperation(operationType),
          finishReason: usage.finishReason
            ? String(usage.finishReason).slice(0, 40)
            : null,
          pricingVersion: AI_PRICING_VERSION,
          credits: credits.toFixed(4),
          billedBy,
          toolsHash: toolsHashOf(promptData?.tools),
          metadata: {
            prompt: promptForLog(operationType, promptData),
            response: responseForLog(operationType, responseData),
            ...(providerType === 'claude' && effort ? { effort } : {}),
            ...(ctxMatches && ctx?.studioRunId ? { studioRunId: ctx.studioRunId } : {}),
            ...(extraMetadata ?? {}),
          },
        })
        .returning();

      if (logEntry && logEntry.length > 0) {
        this.eventEmitter.emit('ai.usage.logged', {
          organizationId,
          log: logEntry[0],
          // Flat fields for counters (AssistantBudgetService): who, what, how much.
          userId:
            logEntry[0].userId ??
            (extraMetadata?.userId as string | undefined) ??
            null,
          operationType,
          costUsd: cost,
          credits,
          billedBy,
        });
        if (this.aiCredits && credits > 0) await this.aiCredits.record(organizationId, credits, billedBy);
        loggedCredits = billedBy === 'platform' ? credits : 0;
      }

      if (cost > 0) {
        try {
          const client = this.redis.getClient();
          const key = getSpendCapRedisKey(organizationId);
          await client.incrbyfloat(key, cost);
          // 30h TTL — outlives the UTC day it's tracking, rolls over naturally next day.
          await client.expire(key, 30 * 60 * 60);
          // R4: monthly total (35 days) and today's total per service (budget caps + alerts).
          const monthKey = getMonthlySpendRedisKey(organizationId);
          await client.incrbyfloat(monthKey, cost);
          await client.expire(monthKey, 35 * 24 * 60 * 60);
          const service = serviceForOperation(operationType);
          if (service) {
            const svcKey = getServiceSpendRedisKey(organizationId, service);
            await client.incrbyfloat(svcKey, cost);
            await client.expire(svcKey, 30 * 60 * 60);
          }
        } catch (redisErr) {
          this.logger.warn(`Failed to update spend-cap counter: ${redisErr}`);
        }
      }
    } catch (err) {
      this.logger.error(`Failed to log AI usage: ${err}`);
    }
    // The call is done: its credit reservation is released (the real credits are now in the counter).
    if (this.aiCredits) await this.aiCredits.settleReservation(organizationId, operationType, loggedCredits);
  }

  /**
   * Org-level daily spend cap enforcement (ai-orchestration-redesign/06-...md §10w/§10-billing-cutoff).
   * Called at the top of every method that actually calls out to a paid provider — NOT wired through
   * getProvider() alone, since generateMultimodalEmbedding/transcribeAudio resolve their own API key
   * and bypass getProvider() entirely (confirmed by reading both before wiring this in). No cap
   * configured (dailySpendCapUsd unset/0) is a no-op — this only ever restricts orgs that opted in.
   */
  private async assertSpendCapNotExceeded(
    organizationId: string,
    operationType?: string,
    opts: { creditsChecked?: boolean } = {},
  ): Promise<void> {
    // Credits (System Console → AI platform): out of credits / BYOK without a key stops AI first.
    // The check also reserves this call's credits atomically (released when the call is logged).
    if (!opts.creditsChecked) await this.assertCreditsAvailable(organizationId, 0, operationType, 'call');
    // AI Agent onboarding: no spend caps while the org is being set up (Leadhood pays).
    if (await this.agentOnboarding(organizationId, operationType)) return;

    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));

    const aiSettings = ((org?.settings as any)?.aiSettings || {}) as Record<
      string,
      any
    >;
    const budget = await this.budgetSettingsFor(aiSettings);
    const service = serviceForOperation(operationType);
    // Video scripts share the marketing daily cap until they get their own.
    const serviceCap = service
      ? (budget.serviceDailyCapUsd[service] ??
        (service === 'video_scripts'
          ? budget.serviceDailyCapUsd.marketing
          : undefined))
      : undefined;
    if (!budget.dailySpendCapUsd && !budget.monthlySpendCapUsd && !serviceCap)
      return;

    if (aiSettings.spendCapPausedAt) {
      const month = aiSettings.spendCapPausedScope === 'month';
      throw new AiSpendCapExceededError(
        organizationId,
        (month ? budget.monthlySpendCapUsd : budget.dailySpendCapUsd) || 0,
        null,
        true,
        aiSettings.spendCapPausedScope || 'day',
        month ? budget.monthlySpendCapCredits : budget.dailySpendCapCredits,
      );
    }

    const client = this.redis.getClient();
    const [dayStr, monthStr, svcStr] = await Promise.all([
      budget.dailySpendCapUsd
        ? client.get(getSpendCapRedisKey(organizationId))
        : null,
      budget.monthlySpendCapUsd
        ? client.get(getMonthlySpendRedisKey(organizationId))
        : null,
      service && serviceCap
        ? client.get(getServiceSpendRedisKey(organizationId, service))
        : null,
    ]);
    const day = dayStr ? parseFloat(dayStr) : 0;
    const month = monthStr ? parseFloat(monthStr) : 0;
    const svc = svcStr ? parseFloat(svcStr) : 0;

    if (budget.dailySpendCapUsd && day >= budget.dailySpendCapUsd) {
      await this.tripSpendCap(
        organizationId,
        budget.dailySpendCapUsd,
        day,
        'day',
        budget.dailySpendCapCredits,
      );
      throw new AiSpendCapExceededError(
        organizationId,
        budget.dailySpendCapUsd,
        day,
        false,
        'day',
        budget.dailySpendCapCredits,
      );
    }
    if (budget.monthlySpendCapUsd && month >= budget.monthlySpendCapUsd) {
      await this.tripSpendCap(
        organizationId,
        budget.monthlySpendCapUsd,
        month,
        'month',
        budget.monthlySpendCapCredits,
      );
      throw new AiSpendCapExceededError(
        organizationId,
        budget.monthlySpendCapUsd,
        month,
        false,
        'month',
        budget.monthlySpendCapCredits,
      );
    }
    // A service at its own daily cap pauses only itself (no org-wide flag): the counter resets
    // with the UTC day, so customer replies never stop because a marketing or tasks job ran away.
    if (service && serviceCap && svc >= serviceCap) {
      const serviceCapCredits =
        budget.serviceDailyCapCredits[service] ??
        (service === 'video_scripts' && !budget.serviceDailyCapUsd[service]
          ? budget.serviceDailyCapCredits.marketing
          : undefined) ??
        null;
      await this.alertServiceCap(organizationId, service, serviceCap, svc, serviceCapCredits);
      throw new AiSpendCapExceededError(
        organizationId,
        serviceCap,
        svc,
        false,
        service,
        serviceCapCredits,
      );
    }
  }

  /** One in-app alert per service per day when its cap stops it (the watch adds WhatsApp). */
  private async alertServiceCap(
    organizationId: string,
    service: AiService,
    capUsd: number,
    spentUsd: number,
    capCredits: number | null = null,
  ): Promise<void> {
    try {
      const key = budgetAlertedRedisKey(organizationId, `service:${service}`);
      const first = await this.redis
        .getClient()
        .set(key, '1', 'EX', 30 * 60 * 60, 'NX');
      if (first !== 'OK') return;
      this.logger.warn(
        `[SpendCap] ${service} paused for today in org ${organizationId}: $${spentUsd.toFixed(4)} >= $${capUsd}.`,
      );
      const text = budgetEventText({
        kind: 'service_budget_crossed',
        scope: service,
        key: `service:${service}`,
        spentUsd: Math.round(spentUsd * 100) / 100,
        capUsd,
        capCredits,
        ratio: Math.round((spentUsd / capUsd) * 10000) / 100,
      }, await this.estimateCredits(1).catch(() => 0));
      await this.notifyOwnersAndAdmins(
        organizationId,
        text.title,
        text.body,
        'ai_budget_alert',
        {
          service,
          capUsd,
          capCredits,
          spentUsd,
        },
      );
    } catch (err) {
      this.logger.warn(`Service cap alert failed: ${err}`);
    }
  }

  private async notifyOwnersAndAdmins(
    organizationId: string,
    title: string,
    body: string,
    type: 'ai_spend_cap_exceeded' | 'ai_budget_alert',
    data: Record<string, unknown>,
  ): Promise<void> {
    const admins = await this.db.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
        ),
      );
    await Promise.all(
      admins.map((m) =>
        this.notifications.createNotification(
          organizationId,
          m.userId,
          title,
          body,
          type,
          data,
        ),
      ),
    );
  }

  /**
   * Pauses AI org-wide (writes the flag AiAgentService/getProvider-adjacent callers check via
   * assertSpendCapNotExceeded) and alerts every owner/admin — in-app notification + realtime push,
   * best-effort. The pause itself (the DB write, awaited before this returns) is the safety-critical
   * part; a failed notification never blocks it.
   */
  private async tripSpendCap(
    organizationId: string,
    capUsd: number,
    spentUsd: number,
    scope: 'day' | 'month' = 'day',
    capCredits: number | null = null,
  ): Promise<void> {
    const pausedAt = new Date().toISOString();
    await this.updateSettings(organizationId, {
      spendCapPausedAt: pausedAt,
      spendCapPausedScope: scope,
    });
    this.logger.warn(
      `[SpendCap] AI paused for org ${organizationId}: spent $${spentUsd.toFixed(4)} >= ${scope} cap $${capUsd}.`,
    );

    try {
      // The budget watch sends the same event once a day: mark it sent so the owner gets one alert.
      await this.redis
        .getClient()
        .set(
          budgetAlertedRedisKey(organizationId, `${scope}:100`),
          '1',
          'EX',
          budgetAlertTtlSeconds(`${scope}:100`),
        )
        .catch(() => null);
      const text = budgetEventText({
        kind: 'budget_crossed',
        scope,
        key: `${scope}:100`,
        spentUsd: Math.round(spentUsd * 100) / 100,
        capUsd,
        capCredits,
        ratio: 100,
      }, await this.estimateCredits(1).catch(() => 0));
      await this.notifyOwnersAndAdmins(
        organizationId,
        text.title,
        text.body,
        'ai_spend_cap_exceeded',
        {
          capUsd,
          capCredits,
          spentUsd,
          pausedAt,
          scope,
        },
      );
    } catch (notifyErr) {
      this.logger.error(
        `Failed to notify admins of spend-cap trip: ${notifyErr}`,
      );
    }
  }

  /**
   * For the settings UI and MCP — today's / this month's spend, every cap, and the pause state.
   * Caps and spend come in credits (caps as the owner set them) and in USD (screens show the USD
   * only to owners / super admins, as a small hint; MCP turns it into credits for customers).
   */
  async getSpendCapStatus(organizationId: string): Promise<{
    dailySpendCapUsd: number | null;
    dailySpendCapCredits: number | null;
    spentTodayUsd: number;
    spentTodayCredits: number;
    pausedAt: string | null;
    pausedScope: 'day' | 'month' | null;
    monthlySpendCapUsd: number | null;
    monthlySpendCapCredits: number | null;
    spentThisMonthUsd: number;
    spentThisMonthCredits: number;
    softAlertPcts: number[];
    serviceDailyCapUsd: AiBudgetSettings['serviceDailyCapUsd'];
    serviceDailyCapCredits: AiBudgetSettings['serviceDailyCapCredits'];
    serviceSpentTodayUsd: Partial<Record<AiService, number>>;
    serviceSpentTodayCredits: Partial<Record<AiService, number>>;
    anomalyMultiplier: number;
    alertChannel: AiBudgetSettings['alertChannel'];
  }> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));

    const aiSettings = ((org?.settings as any)?.aiSettings || {}) as Record<
      string,
      any
    >;
    const rate = await this.estimateCredits(1).catch(() => 0);
    const budget = resolveBudgetSettings(aiSettings, rate);
    const spend = await this.readSpendCounters(organizationId);
    const used = (usd: number) => spentCreditsFromUsd(usd, rate);
    return {
      dailySpendCapUsd: budget.dailySpendCapUsd,
      dailySpendCapCredits: budget.dailySpendCapCredits,
      spentTodayUsd: spend.day,
      spentTodayCredits: used(spend.day),
      pausedAt: aiSettings.spendCapPausedAt || null,
      pausedScope: aiSettings.spendCapPausedAt
        ? aiSettings.spendCapPausedScope || 'day'
        : null,
      monthlySpendCapUsd: budget.monthlySpendCapUsd,
      monthlySpendCapCredits: budget.monthlySpendCapCredits,
      spentThisMonthUsd: spend.month,
      spentThisMonthCredits: used(spend.month),
      softAlertPcts: budget.softAlertPcts,
      serviceDailyCapUsd: budget.serviceDailyCapUsd,
      serviceDailyCapCredits: budget.serviceDailyCapCredits,
      serviceSpentTodayUsd: spend.services,
      serviceSpentTodayCredits: Object.fromEntries(
        Object.entries(spend.services).map(([k, v]) => [k, used(v || 0)]),
      ) as Partial<Record<AiService, number>>,
      anomalyMultiplier: budget.anomalyMultiplier,
      alertChannel: budget.alertChannel,
    };
  }


  /** The Redis running totals (day, month, per service) — the budget watch reads the same ones. */
  async readSpendCounters(
    organizationId: string,
    at = new Date(),
  ): Promise<{
    day: number;
    month: number;
    services: Partial<Record<AiService, number>>;
  }> {
    const client = this.redis.getClient();
    const keys = [
      getSpendCapRedisKey(organizationId, at),
      getMonthlySpendRedisKey(organizationId, at),
      ...AI_SERVICES.map((s) => getServiceSpendRedisKey(organizationId, s, at)),
    ];
    const vals = await client
      .mget(...keys)
      .catch(() => [] as (string | null)[]);
    const num = (v: string | null | undefined) => (v ? parseFloat(v) || 0 : 0);
    const services: Partial<Record<AiService, number>> = {};
    AI_SERVICES.forEach((s, i) => {
      const v = num(vals[i + 2]);
      if (v > 0) services[s] = v;
    });
    return { day: num(vals[0]), month: num(vals[1]), services };
  }

  /**
   * Core text generation with caching, retries, and usage logging
   */
  async generateText(
    organizationId: string,
    operationType: string,
    prompt: string | any[],
    systemPrompt?: string,
    useCache = true,
    effortLevel: 'high' | 'low' = 'high',
    tools?: any[],
    forceJson?: boolean,
    userId?: string,
    /**
     * R1: 'none' = send the same tools (keeps the cached prefix) but let the model only write text.
     * ClaudeProvider sends tool_choice {type:'none'}; GeminiProvider drops the tools for that call.
     */
    toolChoice?: 'auto' | 'none',
  ): Promise<{
    text: string;
    toolCalls?: any[];
    usage?: AIGenerateResponse['usage'];
  }> {
    await this.assertSpendCapNotExceeded(organizationId, operationType);
    const promptKey = Array.isArray(prompt) ? JSON.stringify(prompt) : prompt;
    const cacheKey = `ai:cache:${crypto
      .createHash('sha256')
      .update(
        promptKey +
          (systemPrompt || '') +
          (tools ? JSON.stringify(tools) : '') +
          (toolChoice || ''),
      )
      .digest('hex')}`;

    if (useCache) {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        this.logger.debug(`Cache hit for ${operationType}`);
        // No model call: free the credit reservation made by the check above.
        if (this.aiCredits) await this.aiCredits.settleReservation(organizationId, operationType, 0);
        return JSON.parse(cached);
      }
    }

    let attempted: { providerType: string; model: string; start: number } | null = null;
    try {
      const { provider, providerType, model, effort } = await this.getProvider(
        organizationId,
        false,
        effortLevel,
        operationType,
      );
      const start = Date.now();
      attempted = { providerType, model, start };
      // Gemini and Claude use the prompt-cache marker (§10ai); others get it stripped.
      const response = await provider.generateText(
        prompt as any,
        providerType === 'gemini' || providerType === 'claude'
          ? systemPrompt
          : stripCacheBreak(systemPrompt),
        tools,
        forceJson,
        toolChoice,
      );
      const latency = Date.now() - start;

      await this.logUsage(
        organizationId,
        operationType,
        response.usage,
        latency,
        providerType,
        model,
        {
          prompt,
          systemPrompt,
          tools,
          forceJson,
          ...(toolChoice ? { toolChoice } : {}),
        },
        response,
        undefined,
        effort,
        undefined,
        userId,
      );

      if (useCache && !response.toolCalls) {
        await this.redis.set(cacheKey, JSON.stringify(response), 3600); // 1 hour cache
      }

      return response;
    } catch (error: any) {
      this.logger.error(`AI generation failed: ${error.message}`);
      void this.noteProviderFailure(organizationId, error);
      // A refused 200 was billed: log its cost (never charged) before any fallback try.
      if (attempted && billedUsageOf(error)) {
        await this.logFailure(organizationId, operationType, attempted.providerType, attempted.model, error, Date.now() - attempted.start);
      } else if (attempted && isTimeoutLikeError(error)) {
        // Timed out / aborted after the request went out: the vendor may have billed it.
        await this.logTimedOut(
          organizationId,
          operationType,
          attempted.providerType,
          attempted.model,
          error,
          Date.now() - attempted.start,
          requestSize(prompt, systemPrompt, tools ? JSON.stringify(tools) : null),
        );
      }
      const settings = await this.getSettings(organizationId);
      if (!settings.fallbackEnabled) {
        // logFailure / logTimedOut already freed the reservation; any other failure frees it here.
        if (this.aiCredits && !(attempted && (billedUsageOf(error) || isTimeoutLikeError(error)))) {
          await this.aiCredits.settleReservation(organizationId, operationType, 0);
        }
        throw error;
      }
      // Retry with fallback provider
      this.logger.log(`Retrying with fallback provider...`);
      const {
        provider: fallbackProvider,
        providerType: fallbackType,
        model: fallbackModel,
        effort: fallbackEffort,
      } = await this.getProvider(organizationId, true, effortLevel);
      const startFallback = Date.now();
      const response = await fallbackProvider.generateText(
        prompt as any,
        fallbackType === 'gemini' || fallbackType === 'claude'
          ? systemPrompt
          : stripCacheBreak(systemPrompt),
        tools,
        forceJson,
        toolChoice,
      );
      const latency = Date.now() - startFallback;
      await this.logUsage(
        organizationId,
        operationType,
        response.usage,
        latency,
        fallbackType,
        fallbackModel,
        {
          prompt,
          systemPrompt,
          tools,
          forceJson,
          ...(toolChoice ? { toolChoice } : {}),
        },
        response,
        undefined,
        fallbackEffort,
        undefined,
        userId,
      );
      return response;
    }
  }

  /**
   * One Gemini call on a fixed model (AI Agent staff assistant: gemini-3.1-flash-lite), with the
   * org's Gemini key. Same spend cap and usage log as generateText; no response cache. The
   * system prompt may carry the §10ai cache-break marker (static part + tools get cached).
   */
  async generateTextWithGeminiModel(
    organizationId: string,
    operationType: string,
    model: string,
    prompt: any[],
    systemPrompt?: string,
    tools?: any[],
    userId?: string,
  ): Promise<AIGenerateResponse> {
    await this.assertSpendCapNotExceeded(organizationId, operationType);
    const apiKey =
      (await this.resolveGeminiApiKey(organizationId)) ??
      // Agent onboarding: an org that must bring its own key has none yet; Leadhood's key sets it up.
      ((await this.agentOnboarding(organizationId, operationType)) ? resolveGeminiApiKeyFromEnv() : null);
    if (!apiKey) throw new Error('A Gemini API key is needed for the AI Agent');
    const provider = new GeminiProvider({ apiKey, model });
    const start = Date.now();
    let response: AIGenerateResponse;
    try {
      response = await provider.generateText(
        prompt as any,
        systemPrompt,
        tools,
      );
    } catch (error) {
      // generateForService's per-call signal (or the turn's) fired, or the SDK timed out: the
      // request was sent and may be billed, so it is logged with an estimated Leadhood-paid cost.
      const signal = abortSignalContext.getStore();
      if (billedUsageOf(error)) {
        await this.logFailure(organizationId, operationType, 'gemini', model, error, Date.now() - start);
      } else if (isTimeoutLikeError(error, signal)) {
        await this.logTimedOut(
          organizationId,
          operationType,
          'gemini',
          model,
          error,
          Date.now() - start,
          requestSize(prompt, systemPrompt, tools ? JSON.stringify(tools) : null),
        );
      } else if (this.aiCredits) {
        await this.aiCredits.settleReservation(organizationId, operationType, 0);
      }
      throw error;
    }
    await this.logUsage(
      organizationId,
      operationType,
      response.usage,
      Date.now() - start,
      'gemini',
      model,
      { prompt, systemPrompt, tools },
      response,
      undefined,
      undefined,
      undefined,
      userId,
    );
    return response;
  }

  /**
   * One model call for a job routed by its service (Settings → AI → Models per service), for
   * the AI Agent (staff assistant) first (owner request 2026-11-03: the agent on Claude Haiku
   * 5.5 when the org chooses it, Gemini as before otherwise).
   *
   * - Saved route for the job's service → that provider + model + effort with its saved key,
   *   resolved exactly like generateText (a route whose key is gone falls back to the main
   *   provider). The response cache is not used (chats and tool loops never repeat).
   * - No saved route and the job belongs to the "assistant" service → the Gemini shim: the same
   *   generateTextWithGeminiModel(assistantModel(settings)) call the agent made before, whether
   *   or not a Claude key exists.
   * - No saved route for any other service → the main provider (generateText without cache).
   *
   * Timeout in one layer: each provider call runs under its own fresh AbortSignal (`timeoutMs`,
   * default 60 s) combined with the caller's (`abortSignal` or the one already in
   * abortSignalContext, e.g. the agent's per-turn signal), so a fallback try gets the full
   * `timeoutMs` again while the turn signal still bounds the whole call. Providers stop their own
   * retries once it aborts; this method never retries, it only tries the configured fallback
   * provider once (fallbackEnabled) and then throws. The Gemini shim runs under the same timeout
   * (the one deliberate change from the agent's old unbounded call). On the routed path no prompt
   * or reply bodies are logged (rule 13), only their size and hash in metadata.
   */
  async generateForService(
    organizationId: string,
    operationType: string,
    prompt: string | AIMessage[],
    systemPrompt?: string,
    options: GenerateForServiceOptions = {},
  ): Promise<GenerateForServiceResult> {
    const {
      tools,
      forceJson,
      userId,
      timeoutMs = DEFAULT_SERVICE_CALL_TIMEOUT_MS,
      toolChoice,
    } = options;
    const outer = options.abortSignal ?? abortSignalContext.getStore();
    // One fresh per-call timeout per attempt (the fallback try must not inherit an elapsed one).
    const attemptSignal = () =>
      AbortSignal.any([
        AbortSignal.timeout(timeoutMs),
        ...(outer ? [outer] : []),
      ]);
    const under = <T>(signal: AbortSignal, fn: () => Promise<T>) =>
      abortSignalContext.run(signal, fn);

    const settings = await this.getSettings(organizationId);
    const service = serviceForOperation(operationType);
    if (service === 'assistant' && !serviceRoute(settings, operationType)) {
      // Gemini shim: the same generateTextWithGeminiModel(assistantModel) call the agent made
      // before the service route existed, now under the per-call timeout like every other service
      // (a slow Gemini call or a long 429 back-off aborts instead of hanging the turn).
      const model = assistantModel(settings as Record<string, any>);
      const shimSignal = attemptSignal();
      let res: Awaited<
        ReturnType<AiCoreService['generateTextWithGeminiModel']>
      >;
      try {
        res = await under(shimSignal, () =>
          this.generateTextWithGeminiModel(
            organizationId,
            operationType,
            model,
            Array.isArray(prompt)
              ? prompt
              : [{ role: 'user', content: prompt, raw: true }],
            systemPrompt,
            toolChoice === 'none' ? undefined : tools,
            userId,
          ),
        );
      } catch (error) {
        if (shimSignal.aborted)
          throw new AiCallTimeoutError(operationType, timeoutMs);
        throw error;
      }
      return { ...res, provider: 'gemini', model };
    }

    await this.assertSpendCapNotExceeded(organizationId, operationType);
    const promptChars =
      (Array.isArray(prompt) ? JSON.stringify(prompt) : prompt).length +
      (systemPrompt?.length || 0);
    const promptSha256 = crypto
      .createHash('sha256')
      .update(
        (Array.isArray(prompt) ? JSON.stringify(prompt) : prompt) +
          (systemPrompt || ''),
      )
      .digest('hex');
    const call = async (
      fallback: boolean,
    ): Promise<GenerateForServiceResult> => {
      const { provider, providerType, model } = await this.getProvider(
        organizationId,
        fallback,
        'high',
        operationType,
      );
      const start = Date.now();
      const signal = attemptSignal();
      let response: AIGenerateResponse;
      try {
        response = await under(signal, () =>
          provider.generateText(
            prompt,
            providerType === 'gemini' || providerType === 'claude'
              ? systemPrompt
              : stripCacheBreak(systemPrompt),
            tools,
            forceJson,
            toolChoice,
          ),
        );
      } catch (error) {
        // A refused 200 was billed: log its cost (never charged to the customer).
        if (billedUsageOf(error)) {
          await this.logFailure(organizationId, operationType, providerType, model, error, Date.now() - start, { service });
        } else if (isTimeoutLikeError(error, signal)) {
          // Our timeout / the turn's signal / an SDK timeout: the vendor may still bill the request.
          await this.logTimedOut(
            organizationId,
            operationType,
            providerType,
            model,
            error,
            Date.now() - start,
            requestSize(prompt, systemPrompt, tools ? JSON.stringify(tools) : null),
            { service, ...(fallback ? { fallback: true } : {}) },
          );
        }
        if (signal.aborted)
          throw new AiCallTimeoutError(operationType, timeoutMs);
        throw error;
      }
      await this.logUsage(
        organizationId,
        operationType,
        response.usage,
        Date.now() - start,
        providerType,
        model,
        undefined,
        undefined,
        undefined,
        undefined,
        {
          service,
          promptChars,
          promptSha256,
          ...(fallback ? { fallback: true } : {}),
        },
        userId,
      );
      return { ...response, provider: providerType, model };
    };
    try {
      return await call(false);
    } catch (error: any) {
      // A timeout (own or the caller's turn signal) is final: no fallback try.
      if (error instanceof AiCallTimeoutError || outer?.aborted) throw error;
      this.logger.error(
        `AI generation failed (${operationType}): ${error?.message || error}`,
      );
      void this.noteProviderFailure(organizationId, error);
      if (!settings.fallbackEnabled) {
        // logFailure / logTimedOut already freed the reservation; any other failure frees it here.
        if (this.aiCredits && !billedUsageOf(error) && !isTimeoutLikeError(error)) {
          await this.aiCredits.settleReservation(organizationId, operationType, 0);
        }
        throw error;
      }
      this.logger.log(
        `Retrying ${operationType} with the fallback provider...`,
      );
      return call(true);
    }
  }

  /**
   * Chat brain v3 (P4): one raw Claude Messages call on the model v3 chose, with the body v3 built
   * (strict tools, output_config.effort, cached system prefix). Same spend cap, credit reservation,
   * key resolution (org key, else the platform / env key) and usage log as generateForService; the
   * turn id comes from aiCallContext. No fallback provider and no response cache: the caller reads
   * stop_reason ("refusal" included) and falls back to the old reply path itself.
   */
  async callClaudeMessages(
    organizationId: string,
    operationType: string,
    body: Record<string, any>,
    options: {
      timeoutMs?: number;
      userId?: string;
      metadata?: Record<string, unknown>;
    } = {},
  ): Promise<{
    data: any;
    usage: AIGenerateResponse['usage'];
    model: string;
    latencyMs: number;
  }> {
    const timeoutMs = options.timeoutMs ?? 90_000;
    await this.assertSpendCapNotExceeded(organizationId, operationType);
    const model = String(body.model || '');
    const eff = await this.effectiveFor(organizationId);
    const envKeys = eff.source !== 'byok';
    const apiKey =
      providerApiKey(eff.settings, 'claude') ||
      (envKeys ? process.env.ANTHROPIC_API_KEY : undefined);
    if (eff.byokKeyMissing || !apiKey || !model) {
      if (this.aiCredits)
        await this.aiCredits.settleReservation(
          organizationId,
          operationType,
          0,
        );
      if (eff.byokKeyMissing)
        throw new AiCreditsExhaustedError(organizationId, 0, 0, 'byok_key');
      throw new Error(
        !model
          ? 'Chat brain v3 sent no model'
          : 'A Claude API key is needed for chat brain v3',
      );
    }
    const provider = new ClaudeProvider({ apiKey, model });
    const outer = abortSignalContext.getStore();
    const signal = AbortSignal.any([
      AbortSignal.timeout(timeoutMs),
      ...(outer ? [outer] : []),
    ]);
    const start = Date.now();
    let data: any;
    try {
      data = await abortSignalContext.run(signal, () =>
        provider.sendMessages(body),
      );
    } catch (error) {
      void this.noteProviderFailure(organizationId, error);
      if (isTimeoutLikeError(error, signal)) {
        await this.logTimedOut(
          organizationId,
          operationType,
          'claude',
          model,
          error,
          Date.now() - start,
          requestSize(
            body.messages,
            JSON.stringify(body.system ?? ''),
            JSON.stringify(body.tools ?? []),
          ),
          { service: 'replies', brainV3: true },
        );
      } else if (this.aiCredits) {
        await this.aiCredits.settleReservation(
          organizationId,
          operationType,
          0,
        );
      }
      if (signal.aborted && !outer?.aborted)
        throw new AiCallTimeoutError(operationType, timeoutMs);
      throw error;
    }
    const latencyMs = Date.now() - start;
    const usage = readClaudeUsage(data?.usage, data?.stop_reason);
    await this.logUsage(
      organizationId,
      operationType,
      usage,
      latencyMs,
      'claude',
      model,
      undefined,
      undefined,
      undefined,
      body.output_config?.effort,
      {
        service: 'replies',
        brainV3: true,
        stopReason: data?.stop_reason ?? null,
        ...(options.metadata ?? {}),
      },
      options.userId,
    );
    return { data, usage, model, latencyMs };
  }
  async generateEmbedding(
    organizationId: string,
    text: string,
  ): Promise<number[]> {
    await this.assertSpendCapNotExceeded(organizationId, 'embedding');
    const settings = await this.getSettings(organizationId);
    const embeddingModel = settings?.embeddingModel || undefined;
    let { provider, providerType } = await this.getProvider(organizationId);
    // Claude and OpenAI-compatible servers make no embeddings: they stay on Gemini, with the
    // org's Gemini key (vectors from another model would not match the saved ones anyway).
    if (
      providerType === 'claude' ||
      providerType === 'self_hosted' ||
      /^gemini-/i.test(String(embeddingModel || ''))
    ) {
      const geminiKey = await this.resolveGeminiApiKey(organizationId);
      if (!geminiKey) throw new Error('Gemini API key required for embeddings');
      provider = new GeminiProvider({ apiKey: geminiKey, model: '' });
      providerType = 'gemini';
    }
    const startMs = Date.now();
    const result = await provider.generateEmbedding(text, embeddingModel);
    const latencyMs = Date.now() - startMs;
    const resolvedModel =
      embeddingModel ||
      (providerType === 'gemini'
        ? 'gemini-embedding-2'
        : 'text-embedding-3-large');
    // The provider interface returns only the vector, so text tokens are estimated (text embedding
    // is $0.20/1M — the estimate's error is negligible). Only Gemini is priced (§10af); other
    // providers keep logging $0 as before.
    const estTokens = estimateTextTokens(text);
    await this.logUsage(
      organizationId,
      'embedding',
      { promptTokens: estTokens, completionTokens: 0, totalTokens: estTokens },
      latencyMs,
      providerType,
      resolvedModel,
      undefined,
      undefined,
      providerType === 'gemini'
        ? embeddingCostUsd({
            textTokens: estTokens,
            imageTokens: 0,
            audioTokens: 0,
            videoTokens: 0,
          })
        : // OpenAI / Groq embeddings were logged at $0.
          openAiEmbeddingCostUsd(resolvedModel, estTokens),
    ).catch(() => {}); // non-blocking — never fail the embedding itself
    return result;
  }

  /**
   * Gemini Embedding 2 multimodal (image and/or text) using the org Gemini key.
   * Same space for photo↔photo and text↔photo. Default 3072-d fits pgvector.
   */
  async generateMultimodalEmbedding(
    organizationId: string,
    input: {
      text?: string;
      image?: string;
      /** Text-only input: a search (query) or a stored text (document). Missing = query (old behaviour). */
      inputType?: EmbeddingInputType;
      /** Document title, e.g. the product name. */
      title?: string | null;
    },
    opts: { model?: string } = {},
  ): Promise<number[]> {
    // This is the method that bypasses getProvider() (resolves its own key via resolveGeminiApiKey)
    // and, per §10w, was the actual primary cost driver in the real incident (280 product-photo
    // embeds draining a queued backlog) — the cap MUST be checked here explicitly, not just in the
    // text-generation paths.
    await this.assertSpendCapNotExceeded(organizationId, 'embedding');
    const text = (input.text || '').trim();
    const image = (input.image || '').trim();
    if (!text && !image) {
      throw new Error('generateMultimodalEmbedding requires text or image');
    }

    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey) {
      throw new Error(
        'Gemini API key required for multimodal product embeddings (org AI settings provider=gemini)',
      );
    }

    const model =
      (opts.model && opts.model.includes('gemini-embedding') ? opts.model : null) ||
      (await this.multimodalEmbeddingModel(organizationId));

    const startMs = Date.now();
    const { values: raw, usage } =
      await fetchGeminiMultimodalEmbeddingWithUsage({
        apiKey,
        model,
        text: text || undefined,
        image: image || undefined,
        inputType: input.inputType,
        title: input.title,
        outputDimensionality: 3072,
      });
    const latencyMs = Date.now() - startMs;

    const inputTokens =
      usage.textTokens +
      usage.imageTokens +
      usage.audioTokens +
      usage.videoTokens;
    await this.logUsage(
      organizationId,
      'embedding',
      {
        promptTokens: inputTokens,
        completionTokens: 0,
        totalTokens: inputTokens,
      },
      latencyMs,
      'gemini',
      model,
      undefined,
      { usage },
      embeddingCostUsd(usage),
    ).catch(() => {});

    return padEmbeddingToStorageDims(raw);
  }

  /**
   * The multimodal embedding model this org's vectors are made with (AI settings embeddingModel when
   * it is a Gemini embedding model, else the default). Product Discovery stores it on every vector,
   * so a model change shows which vectors still need re-indexing.
   */
  async multimodalEmbeddingModel(organizationId: string): Promise<string> {
    const settings = await this.getSettings(organizationId);
    return (
      (typeof settings?.embeddingModel === 'string' &&
      settings.embeddingModel.includes('gemini-embedding')
        ? settings.embeddingModel
        : null) || GEMINI_EMBEDDING_MODEL
    );
  }

  /**
   * Product search crop: one Gemini call finds the main product in a customer photo. Returns its box
   * (0–1000 of height / width, Gemini box_2d order) and whether the photo shows a product at all.
   * The caller embeds the crop as well as the whole photo and keeps the better match.
   */
  async locateProductInPhoto(
    organizationId: string,
    image: string,
    opts: { model?: string } = {},
  ): Promise<{ isProductPhoto: boolean; box: [number, number, number, number] | null }> {
    await this.assertSpendCapNotExceeded(organizationId, 'product_profile');
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey) throw new Error('Gemini API key required to read the customer photo');
    let model = (opts.model && /^gemini-/i.test(opts.model) ? opts.model : null) || photoReadModel(await this.getSettings(organizationId));
    const dataUrl = /^data:([^;]+);base64,(.*)$/s.exec(image);
    let bytes: Buffer;
    if (dataUrl) bytes = Buffer.from(dataUrl[2], 'base64');
    else {
      const res = await fetch(image, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error(`photo fetch failed: ${res.status}`);
      bytes = Buffer.from(await res.arrayBuffer());
    }
    const small = await sharp(bytes)
      .rotate()
      .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
    const started = Date.now();
    const response = await this.geminiPaidFetch({ organizationId, apiKey, operationType: 'product_profile', model, estimate: { promptChars: 400, mediaParts: 1 } }, `Gemini locate product (${model})`, (model) =>
      fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: [
                    'A customer sent this photo to a shop. Find the main product in it (a material, slab, tile, item or the surface they ask about).',
                    'Return its bounding box as box_2d [ymin, xmin, ymax, xmax] on a 0-1000 scale, leaving out background, hands, people, labels and walls.',
                    'Set isProductPhoto to false when the photo shows no product (a person, a greeting, a screenshot of text).',
                  ].join('\n'),
                },
                { inlineData: { mimeType: 'image/jpeg', data: small.toString('base64') } },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: {
                isProductPhoto: { type: 'BOOLEAN' },
                box_2d: { type: 'ARRAY', items: { type: 'INTEGER' } },
              },
              required: ['isProductPhoto'],
            },
          },
        }),
        signal: AbortSignal.timeout(15000),
      }),
    );
    model = this.answeredBy(response, model);
    const body = await response.json();
    const text = (body?.candidates?.[0]?.content?.parts || [])
      .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
      .join('');
    // Output includes thinking tokens (thoughtsTokenCount), billed at the output rate.
    const geminiUsage = readGeminiUsage(body);
    const { promptTokens, completionTokens } = geminiUsage;
    await this.logUsage(
      organizationId,
      'product_profile',
      geminiUsage,
      Date.now() - started,
      'gemini',
      model,
    ).catch(() => {});
    const parsed = JSON.parse(text) as { isProductPhoto?: unknown; box_2d?: unknown };
    const raw = Array.isArray(parsed.box_2d) ? parsed.box_2d.map(Number) : [];
    const box =
      raw.length === 4 && raw.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) && raw[2] > raw[0] && raw[3] > raw[1]
        ? (raw as [number, number, number, number])
        : null;
    return { isProductPhoto: parsed.isProductPhoto !== false, box };
  }

  /** True when this org can call Gemini Embedding 2 with an API key. */
  async canUseMultimodalEmbedding(organizationId: string): Promise<boolean> {
    return !!(await this.resolveGeminiApiKey(organizationId));
  }

  /**
   * The org's Gemini key for media jobs made outside this service (Video Studio Gemini voice).
   * Never returned to a client.
   */
  /**
   * Studio → Settings → AI models: the models the org can pick per Studio job right now (Gemini
   * from the key's live model list, Claude / OpenAI only with a saved key), what "Automatic" runs
   * on today (the first live model of its fallback chain), and the USD of one typical job per
   * model (the web turns it into credits; it never shows money).
   */
  async studioModelOptions(organizationId: string) {
    const eff = await this.effectiveFor(organizationId);
    const ai = eff.settings;
    const envKeys = eff.source !== 'byok';
    const geminiKey = await this.resolveGeminiApiKey(organizationId);
    const listed = geminiKey ? await geminiModelRegistry.listed(geminiKey) : null;
    const picks = (eff.orgSettings?.videoStudio?.models || {}) as Record<string, unknown>;
    type Option = { value: string; label: string; provider: string; usd: number; live: boolean };
    const named = new Map<string, string>(
      (listed?.raw || []).map((m) => [String(m.name || '').replace(/^models\//, ''), String(m.displayName || '').trim()]),
    );
    const gemini = (job: StudioModelJob, ids: string[]): Option[] =>
      [...new Set(ids)]
        .filter((id) => isModelForJob(job, id) && !/exp|latest|transcribe/i.test(id))
        .map((id) => ({
          value: id,
          label: named.get(id) && named.get(id) !== id ? `${named.get(id)} (${id})` : id,
          provider: 'gemini',
          usd: studioModelJobUsd(job, id),
          live: listed ? listed.ids.has(id) && !geminiModelRegistry.isDead(id) : !geminiModelRegistry.isDead(id),
        }));
    const listedText = listed
      ? [...listedModelsOfKind(listed, 'pro'), ...listedModelsOfKind(listed, 'flash'), ...listedModelsOfKind(listed, 'lite')]
      : [...GEMINI_FALLBACK_CHAINS.pro, ...GEMINI_FALLBACK_CHAINS.flash, ...GEMINI_FALLBACK_CHAINS.lite];
    const listedImage = listed ? listedModelsOfKind(listed, 'image') : GEMINI_FALLBACK_CHAINS.image;

    // Text jobs (script, planning) can also run on Claude / OpenAI with a saved key.
    const textOptions = async (job: StudioModelJob): Promise<Option[]> => {
      const out: Option[] = [];
      const claudeKey = providerApiKey(ai, 'claude') || (envKeys ? process.env.ANTHROPIC_API_KEY || '' : '');
      if (claudeKey) {
        const models = await this.getAvailableModels(organizationId, 'claude', claudeKey).catch(() => []);
        for (const m of models.slice(0, 12))
          out.push({ value: m.value, label: m.label, provider: 'claude', usd: studioModelJobUsd(job, m.value), live: true });
      }
      if (providerApiKey(ai, 'openai')) {
        const models = await this.getAvailableModels(organizationId, 'openai').catch(() => []);
        for (const m of models.filter((x: { value: string }) => isModelForJob(job, x.value)).slice(0, 8))
          out.push({ value: m.value, label: m.label, provider: 'openai', usd: studioModelJobUsd(job, m.value), live: true });
      }
      if (geminiKey) out.push(...gemini(job, listedText));
      return out;
    };

    const firstLive = (model: string) => geminiModelChain(model, { listed })[0] || model;
    const textAuto = (op: string) => {
      const route = serviceRoute(ai, op);
      if (route) return route.model;
      const provider = String(ai.provider || 'gemini');
      const model = ai.model || defaultMainModel(provider);
      return provider === 'gemini' ? firstLive(model) : model;
    };
    const job = (
      name: StudioModelJob,
      auto: string,
      options: Option[],
    ) => {
      const pick = isModelForJob(name, picks[name]) ? String(picks[name]).trim() : null;
      // A saved pick that is no longer offered still shows (as not available) so it can be changed.
      if (pick && !options.some((o) => o.value === pick))
        options.push({ value: pick, label: pick, provider: providerOfModel(pick) || 'gemini', usd: studioModelJobUsd(name, pick), live: false });
      return {
        job: name,
        unit: STUDIO_MODEL_JOB_UNITS[name],
        pick,
        auto: { model: auto, usd: studioModelJobUsd(name, auto) },
        options,
      };
    };

    const settings = this.studioFacelessTts(eff.orgSettings);
    const voiceOptions = (['gemini', 'elevenlabs'] as const).flatMap((p) =>
      ttsModels(p).map((m) => ({
        value: m.id,
        label: m.label,
        provider: p,
        // About 1,000 characters are read in a minute.
        usd: m.usdPer1kChars,
        live: true,
      })),
    );
    return {
      jobs: [
        job('script', textAuto(STUDIO_OPS.script), await textOptions('script')),
        job('planning', textAuto(STUDIO_OPS.broll), await textOptions('planning')),
        job('timings', firstLive(studioTimingModel()), gemini('timings', [...GEMINI_FALLBACK_CHAINS.pro, ...listedText])),
        job('image', firstLive(studioImageModel(ai)), gemini('image', [...GEMINI_FALLBACK_CHAINS.image, ...listedImage])),
      ],
      voice: {
        unit: STUDIO_MODEL_JOB_UNITS.voice,
        provider: settings.provider,
        model: settings.model,
        options: voiceOptions,
      },
      geminiKey: !!geminiKey,
      deadModels: geminiModelRegistry.deadModels(),
    };
  }

  /** The faceless narration voice in force (videoStudio.faceless), for the AI models list. */
  private studioFacelessTts(orgSettings: Record<string, any> | null | undefined) {
    const f = orgSettings?.videoStudio?.faceless || {};
    return {
      provider: typeof f.ttsProvider === 'string' ? f.ttsProvider : STUDIO_DEFAULT_FACELESS.ttsProvider,
      model: typeof f.ttsModel === 'string' ? f.ttsModel : STUDIO_DEFAULT_FACELESS.ttsModel,
    };
  }

  async getGeminiKey(organizationId: string): Promise<string | null> {
    return this.resolveGeminiApiKey(organizationId);
  }

  private async resolveGeminiApiKey(
    organizationId: string,
  ): Promise<string | null> {
    const settings = await this.getSettings(organizationId);
    const provider = String(settings?.provider || '').toLowerCase();
    const fallbackProvider = String(
      settings?.fallbackProvider || '',
    ).toLowerCase();

    // The Gemini key saved on its own (Settings → AI → API keys), whatever the chat provider is.
    const ownGeminiKey = providerApiKey(settings, 'gemini');
    if (ownGeminiKey) return ownGeminiKey;
    if (provider === 'gemini' && settings?.apiKey) {
      return String(settings.apiKey).trim() || null;
    }
    if (fallbackProvider === 'gemini' && settings?.fallbackApiKey) {
      return String(settings.fallbackApiKey).trim() || null;
    }
    // Org uses Gemini embedding model with primary key
    if (
      String(settings?.embeddingModel || '').includes('gemini') &&
      settings?.apiKey &&
      !provider
    ) {
      return String(settings.apiKey).trim() || null;
    }
    // Primary key present and provider unset/gemini-ish
    if (settings?.apiKey && (provider === 'gemini' || !provider)) {
      return String(settings.apiKey).trim() || null;
    }
    // An org on its own keys (BYOK) never falls back to Leadhood's env key.
    if ((await this.keySourceFor(organizationId)) === 'byok') return null;
    return resolveGeminiApiKeyFromEnv();
  }

  /**
   * Vision caption for catalog image embeddings. Falls back to empty string
   * when the provider cannot see images — caller should still text-embed metadata.
   */
  async captionProductImage(
    organizationId: string,
    imageUrl: string,
    productHint?: string,
  ): Promise<string> {
    // Deliberately outside the try/catch below (which swallows failures into '' for a single
    // product) — a spend-cap trip should stop the whole embed backlog from grinding through
    // hundreds of products with silently-empty captions, not degrade quietly product by product.
    await this.assertSpendCapNotExceeded(organizationId, 'product_profile');
    const captionStarted = Date.now();
    const hint = (productHint || '').trim().slice(0, 200);
    const prompt = `Describe this product photo for catalog search in under 60 words. Include colour, pattern, material, finish, shape and distinctive visual traits. ${hint ? `Product hint: ${hint}` : ''} Reply with plain text only.`;

    try {
      const { provider, providerType, model } = await this.getProvider(
        organizationId,
        false,
        'low',
      );

      // OpenAI-compatible vision (openai / groq when model supports it)
      if (providerType === 'openai' || providerType === 'groq') {
        const settings = await this.getSettings(organizationId);
        const apiKey = settings.apiKey || process.env.AI_API_KEY || '';
        if (!apiKey) return '';
        const baseUrl =
          providerType === 'groq'
            ? 'https://api.groq.com/openai/v1'
            : 'https://api.openai.com/v1';
        const visionModel = providerType === 'groq' ? model : 'gpt-4o-mini';
        const response = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: visionModel,
            temperature: 0.1,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: prompt },
                  { type: 'image_url', image_url: { url: imageUrl } },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(60000),
        });
        if (!response.ok) {
          const err = await response.text();
          this.logger.warn(
            `captionProductImage vision failed: ${err.slice(0, 200)}`,
          );
          return '';
        }
        const data = await response.json();
        // Metered like every other paid call (it was not logged before 2026-11-11).
        const pt = Number(data?.usage?.prompt_tokens) || 0;
        const ct = Number(data?.usage?.completion_tokens) || 0;
        await this.logUsage(
          organizationId,
          'product_profile',
          { promptTokens: pt, completionTokens: ct, totalTokens: pt + ct },
          Date.now() - captionStarted,
          providerType,
          visionModel,
        );
        return String(data?.choices?.[0]?.message?.content || '').trim();
      }

      // Gemini / others: text-only fallback via generateText (no image)
      const result = await provider.generateText(
        `${prompt}\n(Image URL unavailable to this provider path: ${imageUrl})`,
      );
      if (result.usage) {
        await this.logUsage(organizationId, 'product_profile', result.usage, Date.now() - captionStarted, providerType, model);
      }
      return String(result.text || '').trim();
    } catch (err: any) {
      this.logger.warn(`captionProductImage failed: ${err?.message || err}`);
      return '';
    }
  }

  /**
   * product-discovery #6: look at ONE product photo (+ its specs) and write a short catalog profile —
   * a 1–2 line description and search tags. Gemini only (sees the image inline); the org's photo
   * reading model (see photoReadModel). `image` is a data: URL or an http(s) URL.
   */
  async describeProductPhoto(
    organizationId: string,
    image: string,
    specs: string,
  ): Promise<{ description: string; tags: string[]; model: string }> {
    await this.assertSpendCapNotExceeded(organizationId, 'product_profile');
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey)
      throw new Error('Gemini API key required to describe product photos');
    let model = photoReadModel(await this.getSettings(organizationId));

    let mimeType = 'image/jpeg';
    let data = '';
    const dataUrl = /^data:([^;]+);base64,(.*)$/s.exec(image);
    if (dataUrl) {
      mimeType = dataUrl[1];
      data = dataUrl[2];
    } else {
      const res = await fetch(image, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`product photo fetch failed: ${res.status}`);
      mimeType = (res.headers.get('content-type') || mimeType).split(';')[0];
      data = Buffer.from(await res.arrayBuffer()).toString('base64');
    }

    const prompt = [
      'You write catalog profiles for an Indian business. The item may be any product (stone, furniture, clothing, machinery…) or a service.',
      'Look at the photo and the specs. Reply in JSON:',
      '- description: 1–2 short sentences a salesperson would say about how this item LOOKS and what or where it suits',
      '  (colour, pattern, material, finish, feel; and uses, e.g. flooring, kitchen top / living room / wedding wear).',
      '  Do not invent price, origin, stock, size or specs. No marketing fluff.',
      '- tags: 6–12 lowercase search words/phrases customers might type: base colour, second colour, pattern',
      '  (e.g. "gold veins", "floral", "plain"), material and finish if visible, tone ("warm", "cool"),',
      '  and 2–4 uses. The first tag starts with the base colour. No product names, no brand words.',
      `Specs: ${specs.slice(0, 600)}`,
    ].join('\n');

    const started = Date.now();
    const response = await this.geminiPaidFetch({ organizationId, apiKey, operationType: 'product_profile', model, estimate: { promptChars: prompt.length, mediaParts: 1 } }, 
      `Gemini describe product photo (${model})`,
      (model) =>
        fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [
                {
                  parts: [{ inlineData: { mimeType, data } }, { text: prompt }],
                },
              ],
              generationConfig: {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: 'OBJECT',
                  properties: {
                    description: { type: 'STRING' },
                    tags: { type: 'ARRAY', items: { type: 'STRING' } },
                  },
                  required: ['description', 'tags'],
                },
              },
            }),
            signal: AbortSignal.timeout(60000),
          },
        ),
    );
    model = this.answeredBy(response, model);
    const body = await response.json();
    const text = (body?.candidates?.[0]?.content?.parts || [])
      .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
      .join('');
    // Output includes thinking tokens (thoughtsTokenCount), billed at the output rate.
    const geminiUsage = readGeminiUsage(body);
    const { promptTokens, completionTokens } = geminiUsage;
    await this.logUsage(
      organizationId,
      'product_profile',
      geminiUsage,
      Date.now() - started,
      'gemini',
      model,
    ).catch(() => {});

    let parsed: { description?: unknown; tags?: unknown } = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('describeProductPhoto: model did not return JSON');
    }
    const description =
      typeof parsed.description === 'string' ? parsed.description.trim() : '';
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags.filter((t): t is string => typeof t === 'string')
      : [];
    if (!description)
      throw new Error('describeProductPhoto: empty description');
    return { description, tags, model };
  }

  /**
   * Product search: the AI looks at the customer's photo and the closest catalog photos and ranks
   * them. Models compare far better than they score on a scale, so levels only gate the result.
   * Vector distance alone is fooled by background, light and labels.
   * `candidates` are numbered in the order given; one that cannot be fetched is left out.
   */
  async compareProductPhotos(
    organizationId: string,
    customerImage: string,
    candidates: Array<{ id: string; image: string }>,
    opts: { model?: string } = {},
  ): Promise<{ isProductPhoto: boolean; scores: Map<string, number> }> {
    await this.assertSpendCapNotExceeded(organizationId, 'product_profile');
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey) throw new Error('Gemini API key required to compare product photos');
    // Product Discovery → photo-check model; else the org's photo-reading model.
    let model = (opts.model && /^gemini-/i.test(opts.model) ? opts.model : null) || photoReadModel(await this.getSettings(organizationId));

    // Photos are shrunk before they go to the model: nine full-size slab photos (~0.5 MB each) made
    // the call time out, and 448 px keeps the pattern the model compares.
    const toPart = async (image: string) => {
      const dataUrl = /^data:([^;]+);base64,(.*)$/s.exec(image);
      // Catalog photos are shrunk once and kept for a week: downloading eight full-size photos took
      // most of the 20 s a photo search used to take.
      const thumbKey = dataUrl ? null : `thumb448:${createHash('sha1').update(image).digest('hex')}`;
      if (thumbKey) {
        const hit = await this.redis.getClient().get(thumbKey).catch(() => null);
        if (hit) return { inlineData: { mimeType: 'image/jpeg', data: hit } };
      }
      let bytes: Buffer;
      if (dataUrl) bytes = Buffer.from(dataUrl[2], 'base64');
      else {
        const res = await fetch(image, { signal: AbortSignal.timeout(6000) });
        if (!res.ok) throw new Error(`photo fetch failed: ${res.status}`);
        bytes = Buffer.from(await res.arrayBuffer());
      }
      try {
        const small = await sharp(bytes)
          .rotate()
          .resize({ width: 448, height: 448, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toBuffer();
        const data = small.toString('base64');
        if (thumbKey) await this.redis.getClient().set(thumbKey, data, 'EX', 7 * 86_400).catch(() => null);
        return { inlineData: { mimeType: 'image/jpeg', data } };
      } catch {
        return { inlineData: { mimeType: dataUrl?.[1] || 'image/jpeg', data: bytes.toString('base64') } };
      }
    };

    const customerPart = await toPart(customerImage);
    const loaded = (
      await Promise.all(
        candidates.map(async (c) => {
          try {
            return { id: c.id, part: await toPart(c.image) };
          } catch {
            return null;
          }
        }),
      )
    ).filter((x): x is { id: string; part: Awaited<ReturnType<typeof toPart>> } => !!x);
    if (loaded.length === 0) throw new Error('compareProductPhotos: no candidate photo could be fetched');

    const parts: unknown[] = [
      {
        text: [
          'A customer sent the FIRST photo. The numbered photos after it are products from our catalog.',
          'Rank the numbered products from most to least like the product in the customer photo.',
          'Compare only the product itself: base colour, pattern, texture, material, shape, design. Ignore background, lighting, angle, stickers, labels, price tags and people.',
          'Give each one a level: same (looks like the same product), very_similar, similar (same family, visibly different), different.',
          'Set noneMatch to true when no product is at least similar. Set isProductPhoto to false when the customer photo shows no product (a person, a greeting, a screenshot of text).',
          'CUSTOMER PHOTO:',
        ].join('\n'),
      },
      customerPart,
    ];
    loaded.forEach((c, i) => parts.push({ text: `PRODUCT ${i + 1}:` }, c.part));

    const started = Date.now();
    const response = await this.geminiPaidFetch({ organizationId, apiKey, operationType: 'product_profile', model, estimate: requestSize(parts) }, 
      `Gemini compare product photos (${model})`,
      (model) =>
        fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: 'OBJECT',
                  properties: {
                    isProductPhoto: { type: 'BOOLEAN' },
                    noneMatch: { type: 'BOOLEAN' },
                    ranking: {
                      type: 'ARRAY',
                      items: {
                        type: 'OBJECT',
                        properties: {
                          n: { type: 'INTEGER' },
                          level: { type: 'STRING', enum: ['same', 'very_similar', 'similar', 'different'] },
                        },
                        required: ['n', 'level'],
                      },
                    },
                  },
                  required: ['isProductPhoto', 'noneMatch', 'ranking'],
                },
              },
            }),
            signal: AbortSignal.timeout(30000),
          },
        ),
    );
    model = this.answeredBy(response, model);
    const body = await response.json();
    const text = (body?.candidates?.[0]?.content?.parts || [])
      .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
      .join('');
    // Output includes thinking tokens (thoughtsTokenCount), billed at the output rate.
    const geminiUsage = readGeminiUsage(body);
    const { promptTokens, completionTokens } = geminiUsage;
    await this.logUsage(
      organizationId,
      'product_profile',
      geminiUsage,
      Date.now() - started,
      'gemini',
      model,
    ).catch(() => {});

    const parsed = JSON.parse(text) as { isProductPhoto?: unknown; noneMatch?: unknown; ranking?: unknown };
    const levelScore: Record<string, number> = { same: 10, very_similar: 8, similar: 6, different: 2 };
    const scores = new Map<string, number>();
    if (parsed.noneMatch !== true) {
      (Array.isArray(parsed.ranking) ? parsed.ranking : []).forEach((row: any, position: number) => {
        const c = loaded[Number(row?.n) - 1];
        const score = levelScore[String(row?.level)];
        // Inside one level the model's order decides.
        if (c && score !== undefined && !scores.has(c.id)) scores.set(c.id, score - position / 100);
      });
    }
    return { isProductPhoto: parsed.isProductPhoto !== false, scores };
  }

  /**
   * Make a new photo from a reference photo + instructions (Gemini image model). Used for product
   * application / in-use photos. Model: AI settings imageModel → GEMINI_IMAGE_MODEL →
   * gemini-2.5-flash-image. Counts toward the daily spend cap like every other call.
   */
  async generateImageFromReference(
    organizationId: string,
    /** `extraImages`: more data-URL images sent after the reference (e.g. a material swatch to apply). */
    input: {
      referenceImage: string;
      prompt: string;
      extraImages?: string[];
      /** A specific Gemini image model (e.g. the premium one for a final render); else the org's / default. */
      model?: string;
      /** Output size and shape (Gemini imageConfig), e.g. '2K' and '16:9'. */
      imageSize?: '1K' | '2K' | '4K';
      aspectRatio?: string;
    },
  ): Promise<{ data: Buffer; mimeType: string; model: string }> {
    await this.assertSpendCapNotExceeded(organizationId, 'product_image_generation');
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey)
      throw new Error(
        'A Gemini API key is needed to make photos with AI (AI settings)',
      );
    const settings = await this.getSettings(organizationId);
    let model =
      (input.model && /^gemini-.*image/i.test(input.model)
        ? input.model
        : null) ||
      (typeof settings?.imageModel === 'string' &&
      /^gemini-.*image/i.test(settings.imageModel)
        ? settings.imageModel
        : null) ||
      process.env.GEMINI_IMAGE_MODEL ||
      'gemini-2.5-flash-image';

    let mimeType = 'image/jpeg';
    let data = '';
    const dataUrl = /^data:([^;]+);base64,(.*)$/s.exec(input.referenceImage);
    if (dataUrl) {
      mimeType = dataUrl[1];
      data = dataUrl[2];
    } else {
      const res = await fetch(input.referenceImage, {
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok)
        throw new Error(`reference photo fetch failed: ${res.status}`);
      mimeType = (res.headers.get('content-type') || mimeType).split(';')[0];
      data = Buffer.from(await res.arrayBuffer()).toString('base64');
    }

    const started = Date.now();
    const response = await this.geminiPaidFetch({ organizationId, apiKey, operationType: 'product_image_generation', model, estimate: { costUsd: geminiImageEstimateUsd(model) } }, 
      `Gemini image (${model})`,
      (model) =>
        fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    { inlineData: { mimeType, data } },
                    ...(input.extraImages ?? [])
                      .map((u) => /^data:([^;]+);base64,(.*)$/s.exec(u))
                      .filter((m): m is RegExpExecArray => !!m)
                      .map((m) => ({
                        inlineData: { mimeType: m[1], data: m[2] },
                      })),
                    { text: input.prompt },
                  ],
                },
              ],
              generationConfig: {
                responseModalities: ['TEXT', 'IMAGE'],
                ...(input.imageSize || input.aspectRatio
                  ? {
                      imageConfig: {
                        ...(input.imageSize
                          ? { imageSize: input.imageSize }
                          : {}),
                        ...(input.aspectRatio
                          ? { aspectRatio: input.aspectRatio }
                          : {}),
                      },
                    }
                  : {}),
              },
            }),
            signal: AbortSignal.timeout(120000),
          },
        ),
      2,
    );
    model = this.answeredBy(response, model);
    const body = await response.json();
    const parts: any[] = body?.candidates?.[0]?.content?.parts || [];
    const image = parts.find(
      (p) => p?.inlineData?.data || p?.inline_data?.data,
    );
    const inline = image?.inlineData || image?.inline_data;
    const promptTokens = body?.usageMetadata?.promptTokenCount || 0;
    const completionTokens = body?.usageMetadata?.candidatesTokenCount || 0;
    // Gemini 3 image models think first; those tokens are billed too (at the text rate).
    const thoughtsTokens = body?.usageMetadata?.thoughtsTokenCount || 0;
    // Per-model image prices (2.5 Flash $30, 3.1 Flash $60, 3 Pro $120 per 1M image tokens).
    const costUsd = geminiImageCallCostUsd(
      model,
      { promptTokens, completionTokens, thoughtsTokens },
      !!inline?.data,
    );
    await this.logUsage(
      organizationId,
      'product_image_generation',
      {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      },
      Date.now() - started,
      'gemini',
      model,
      { prompt: input.prompt },
      undefined,
      costUsd,
      undefined,
      {
        media: true,
        images: inline?.data ? 1 : 0,
        ...(thoughtsTokens ? { thoughtsTokens } : {}),
        ...(input.imageSize ? { imageSize: input.imageSize } : {}),
      },
    ).catch(() => {});
    if (!inline?.data) {
      const reason =
        body?.candidates?.[0]?.finishReason ||
        body?.promptFeedback?.blockReason ||
        parts
          .map((p) => p?.text)
          .filter(Boolean)
          .join(' ')
          .slice(0, 200) ||
        'no image returned';
      throw new Error(`The AI did not return a photo (${reason})`);
    }
    return {
      data: Buffer.from(inline.data, 'base64'),
      mimeType: inline.mimeType || inline.mime_type || 'image/png',
      model,
    };
  }

  /**
   * Read text + photos / PDFs together into string fields (WhatsApp group actions: a slip photo, a
   * bill, a handwritten note can fill a form). Gemini only — opts.model (e.g. a group's own), else the
   * org's photo reading model (see photoReadModel). `fields` maps each output key to its description; every value is a string.
   */
  async generateStructuredFromMedia(
    organizationId: string,
    operationType: string,
    prompt: string,
    media: Array<{ mimeType: string; base64: string }>,
    fields: Record<string, string>,
    systemPrompt?: string,
    opts?: { model?: string | null },
  ): Promise<Record<string, string>> {
    await this.assertSpendCapNotExceeded(organizationId, operationType);
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey) throw new Error('Gemini API key required to read photos');
    let model = photoReadModel(
      await this.getSettings(organizationId),
      opts?.model,
    );

    const parts: any[] = media.map((m) => ({
      inlineData: { mimeType: m.mimeType, data: m.base64 },
    }));
    parts.push({ text: prompt });
    const started = Date.now();
    const response = await this.geminiPaidFetch({ organizationId, apiKey, operationType, model, estimate: requestSize(parts, systemPrompt) }, 
      `Gemini read media (${model})`,
      (model) =>
        fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              ...(systemPrompt
                ? { systemInstruction: { parts: [{ text: systemPrompt }] } }
                : {}),
              contents: [{ parts }],
              generationConfig: {
                // Reading, not writing: the same photo should give the same rows every time.
                temperature: 0,
                responseMimeType: 'application/json',
                responseSchema: {
                  type: 'OBJECT',
                  properties: Object.fromEntries(
                    Object.entries(fields).map(([k, d]) => [
                      k,
                      { type: 'STRING', description: d },
                    ]),
                  ),
                  required: Object.keys(fields),
                },
              },
            }),
            signal: AbortSignal.timeout(120000),
          },
        ),
    );
    model = this.answeredBy(response, model);
    const body: any = await response.json();
    const text = (body?.candidates?.[0]?.content?.parts || [])
      .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
      .join('');
    // Output includes thinking tokens (thoughtsTokenCount), billed at the output rate.
    const geminiUsage = readGeminiUsage(body);
    const { promptTokens, completionTokens } = geminiUsage;
    await this.logUsage(
      organizationId,
      operationType,
      geminiUsage,
      Date.now() - started,
      'gemini',
      model,
    ).catch(() => {});
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(fields).map((k) => {
          const v = parsed[k];
          return [k, typeof v === 'string' ? v : ''];
        }),
      );
    } catch {
      throw new Error('generateStructuredFromMedia: model did not return JSON');
    }
  }

  /**
   * Like generateStructuredFromMedia, but with a full Gemini responseSchema (nested objects and
   * arrays) and the parsed object returned as is (Vastu plan reading: rooms with boxes).
   */
  async generateJsonFromMedia<T = unknown>(
    organizationId: string,
    operationType: string,
    prompt: string,
    media: Array<{ mimeType: string; base64: string }>,
    responseSchema: Record<string, any>,
    systemPrompt?: string,
    opts?: { model?: string | null },
  ): Promise<{ data: T; model: string }> {
    await this.assertSpendCapNotExceeded(organizationId, operationType);
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey) throw new Error('Gemini API key required to read photos');
    let model = photoReadModel(
      await this.getSettings(organizationId),
      opts?.model,
    );

    const parts: any[] = media.map((m) => ({
      inlineData: { mimeType: m.mimeType, data: m.base64 },
    }));
    parts.push({ text: prompt });
    const started = Date.now();
    const response = await this.geminiPaidFetch({ organizationId, apiKey, operationType, model, estimate: requestSize(parts, systemPrompt) }, 
      `Gemini read media JSON (${model})`,
      (model) =>
        fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              ...(systemPrompt
                ? { systemInstruction: { parts: [{ text: systemPrompt }] } }
                : {}),
              contents: [{ parts }],
              generationConfig: {
                temperature: 0,
                responseMimeType: 'application/json',
                responseSchema,
              },
            }),
            signal: AbortSignal.timeout(120000),
          },
        ),
    );
    model = this.answeredBy(response, model);
    const body: any = await response.json();
    const text = (body?.candidates?.[0]?.content?.parts || [])
      .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
      .join('');
    // Output includes thinking tokens (thoughtsTokenCount), billed at the output rate.
    const geminiUsage = readGeminiUsage(body);
    const { promptTokens, completionTokens } = geminiUsage;
    await this.logUsage(
      organizationId,
      operationType,
      geminiUsage,
      Date.now() - started,
      'gemini',
      model,
    ).catch(() => {});
    try {
      return { data: JSON.parse(text) as T, model };
    } catch {
      throw new Error('generateJsonFromMedia: model did not return JSON');
    }
  }

  /**
   * Gemini with Google Search grounding (live web facts, e.g. today's local prices). JSON mode cannot be used
   * with the search tool, so the prompt must ask for JSON and the caller parses `text`. Returns the web
   * sources Gemini cited. Gemini only; opts.model else the org's photo reading model. Logged with the search fee.
   */
  async generateGroundedText(
    organizationId: string,
    operationType: string,
    prompt: string,
    opts?: { model?: string | null },
  ): Promise<{
    text: string;
    sources: Array<{ title: string; url: string }>;
    model: string;
  }> {
    await this.assertSpendCapNotExceeded(organizationId, operationType);
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey) throw new Error('Gemini API key required for web search');
    let model = photoReadModel(
      await this.getSettings(organizationId),
      opts?.model,
    );
    const started = Date.now();
    const response = await this.geminiPaidFetch({ organizationId, apiKey, operationType, model, estimate: requestSize(prompt) }, 
      `Gemini grounded (${model})`,
      (model) =>
        fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              tools: [{ google_search: {} }],
              generationConfig: { temperature: 0 },
            }),
            signal: AbortSignal.timeout(120000),
          },
        ),
    );
    model = this.answeredBy(response, model);
    const body: any = await response.json();
    const cand = body?.candidates?.[0];
    const text = (cand?.content?.parts || [])
      .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
      .join('');
    const seen = new Set<string>();
    const sources = ((cand?.groundingMetadata?.groundingChunks || []) as any[])
      .map((c) => ({
        title: String(c?.web?.title || '').slice(0, 160),
        url: String(c?.web?.uri || ''),
      }))
      .filter(
        (s) =>
          /^https?:\/\//.test(s.url) && !seen.has(s.url) && !!seen.add(s.url),
      )
      .slice(0, 12);
    // Output includes thinking tokens (thoughtsTokenCount), billed at the output rate.
    const usage = readGeminiUsage(body, { grounded: true });
    // Search fee on top of the tokens: Gemini 3+ $14 / 1,000 search queries run, Gemini 2.x
    // $35 / 1,000 prompts that returned sources (a flat $0.035 under-charged multi-query prompts).
    const searchFeeUsd = geminiGroundingFeeUsd(model, body);
    await this.logUsage(
      organizationId,
      operationType,
      usage,
      Date.now() - started,
      'gemini',
      model,
      undefined,
      undefined,
      geminiCallCostUsd(model, usage) + searchFeeUsd,
      undefined,
      { searchQueries: body?.candidates?.[0]?.groundingMetadata?.webSearchQueries?.length ?? 0, searchFeeUsd },
    ).catch(() => {});
    if (!text.trim())
      throw new Error('generateGroundedText: model returned no text');
    return { text, sources, model };
  }

  async generateStructured<T>(
    organizationId: string,
    operationType: string,
    prompt: string,
    schema: Record<string, any>,
    systemPrompt?: string,
    effortLevel: 'high' | 'low' = 'high',
    opts?: { claudeEffort?: ClaudeEffort },
  ): Promise<T> {
    await this.assertSpendCapNotExceeded(organizationId, operationType);
    const promptData = { prompt, schema, systemPrompt };
    try {
      const { provider, providerType, model, effort } = await this.getProvider(
        organizationId,
        false,
        effortLevel,
        operationType,
        opts?.claudeEffort,
      );
      let start = Date.now();
      let response: { data: T; usage: AIGenerateResponse['usage'] };
      try {
        response = await this.callStructured<T>(
          provider,
          prompt,
          schema,
          systemPrompt,
        );
      } catch (firstErr: any) {
        if (!isAiEmptyResponseError(firstErr)) throw firstErr;
        // An empty 200 is not an outage: one retry on the same provider, the first attempt logged.
        this.logger.warn(
          `AI structured generation empty for ${operationType} (${model}); retrying once: ${firstErr.message}`,
        );
        // A failed attempt: logged as one (logUsage would mark the AI healthy again).
        await this.logFailure(
          organizationId,
          operationType,
          providerType,
          model,
          firstErr,
          Date.now() - start,
          {
            emptyResponse: true,
          },
        );
        start = Date.now();
        response = await this.callStructured<T>(
          provider,
          prompt,
          schema,
          systemPrompt,
        );
      }
      const latency = Date.now() - start;

      this.logger.debug(
        `Generated structured data for ${operationType} in ${latency}ms`,
      );
      await this.logUsage(
        organizationId,
        operationType,
        response.usage,
        latency,
        providerType,
        model,
        promptData,
        response.data,
        undefined,
        effort,
      );
      return response.data;
    } catch (error: any) {
      this.logger.error(`AI structured generation failed: ${error.message}`);
      if (!isAiEmptyResponseError(error))
        void this.noteProviderFailure(organizationId, error);
      const settings = await this.getSettings(organizationId);
      // The primary attempt failed whether or not a fallback rescues the call: Agent Watch and the
      // monitoring Errors column count it.
      // Logged under the provider that was really called (the service route), not the main one.
      const failedRoute = serviceRoute(settings, operationType);
      await this.logFailure(
        organizationId,
        operationType,
        failedRoute?.provider || settings.provider || 'openai',
        failedRoute?.model || settings.model || null,
        error,
        0,
        {},
        // A timed-out / aborted request gets an estimated Leadhood-paid cost (the vendor may bill it).
        { estimate: requestSize(prompt, systemPrompt, JSON.stringify(schema)) },
      );
      if (!settings.fallbackEnabled) {
        throw error;
      }
      // Retry with fallback provider
      this.logger.log(
        `Retrying structured generation with fallback provider...`,
      );
      const {
        provider: fallbackProvider,
        providerType: fallbackType,
        model: fallbackModel,
        effort: fallbackEffort,
      } = await this.getProvider(organizationId, true, effortLevel);
      const startFallback = Date.now();
      let response: { data: T; usage: AIGenerateResponse['usage'] };
      try {
        response = await this.callStructured<T>(
          fallbackProvider,
          prompt,
          schema,
          systemPrompt,
        );
      } catch (fallbackErr: any) {
        await this.logFailure(
          organizationId,
          operationType,
          fallbackType,
          fallbackModel,
          fallbackErr,
          Date.now() - startFallback,
          {},
          { estimate: requestSize(prompt, systemPrompt, JSON.stringify(schema)) },
        );
        throw fallbackErr;
      }
      const latency = Date.now() - startFallback;
      await this.logUsage(
        organizationId,
        operationType,
        response.usage,
        latency,
        fallbackType,
        fallbackModel,
        promptData,
        response.data,
        undefined,
        fallbackEffort,
      );
      return response.data;
    }
  }

  /** The provider call plus a provider-agnostic backstop: null or {} output is an empty response. */
  /**
   * A structured "decide" call that may look at pictures (Video Studio key frames / contact
   * sheets). The job's service route picks the model as for generateStructured. Claude gets the
   * pictures in the same turn; any other provider answers from the text only (`sawImages: false`).
   */
  async generateStructuredWithImages<T>(
    organizationId: string,
    operationType: string,
    prompt: string,
    images: Array<{ mimeType: string; base64: string }>,
    schema: Record<string, any>,
    systemPrompt?: string,
  ): Promise<{ data: T; sawImages: boolean; model: string }> {
    await this.assertSpendCapNotExceeded(organizationId, operationType);
    const { provider, providerType, model, effort } = await this.getProvider(
      organizationId,
      false,
      'high',
      operationType,
    );
    const start = Date.now();
    const withImages =
      images.length > 0 && provider instanceof ClaudeProvider;
    const response = withImages
      ? await (provider as ClaudeProvider).generateStructuredWithImages<T>(
          prompt,
          images,
          schema,
          systemPrompt,
        )
      : await this.callStructured<T>(provider, prompt, schema, systemPrompt);
    await this.logUsage(
      organizationId,
      operationType,
      response.usage,
      Date.now() - start,
      providerType,
      model,
      { prompt, schema, systemPrompt },
      response.data,
      undefined,
      effort,
    ).catch(() => {});
    return { data: response.data, sawImages: withImages, model };
  }

  private async callStructured<T>(
    provider: IAIProvider,
    prompt: string,
    schema: Record<string, any>,
    systemPrompt?: string,
  ): Promise<{ data: T; usage: AIGenerateResponse['usage'] }> {
    const response = await provider.generateStructured<T>(
      prompt,
      schema,
      systemPrompt,
    );
    const data = response?.data as unknown;
    if (
      data == null ||
      (typeof data === 'object' &&
        !Array.isArray(data) &&
        Object.keys(data).length === 0)
    ) {
      throw new AiEmptyResponseError(
        'Provider returned an empty structured object',
        { reason: 'empty' },
      );
    }
    return response;
  }

  /**
   * A failed call as a zero-token ai_usage_logs row (metadata.failed = true) so monitoring and
   * Agent Watch can count errors. Never clears the ai:health flag, never throws.
   */
  private async logFailure(
    organizationId: string,
    operationType: string,
    providerType: string,
    model: string | null,
    error: unknown,
    latencyMs = 0,
    extraMetadata: Record<string, unknown> = {},
    /**
     * What the request held. A timed-out / aborted call (or `known` = the caller saw its own signal
     * fire) gets an ESTIMATED Leadhood-paid cost: the vendor may have billed it anyway.
     */
    timeout?: { estimate: TimedOutEstimate; known?: boolean },
  ): Promise<void> {
    try {
      const err = error as { code?: string; message?: string } | null;
      // An empty / refused 200 was still billed by the provider: its real cost is logged so
      // Leadhood's cost reports are complete, but it is never charged to the customer (credits 0).
      const billed = billedUsageOf(error);
      let cost = billed ? textCallCostUsd(providerType, model || '', billed) : 0;
      const timedOut = !billed && !!timeout && (timeout.known || isTimeoutLikeError(error));
      let billedBy: BilledBy | null = null;
      if (timedOut) {
        if (this.aiCredits) {
          billedBy = await this.aiCredits
            .billedBy(organizationId, await this.keySourceFor(organizationId))
            .catch(() => null);
        }
        // BYOK: the vendor bills the org's own key, not Leadhood.
        cost = billedBy === 'byok' ? 0 : estimateTimedOutCostUsd(providerType, model || '', timeout!.estimate);
      }
      const ctx = currentAiCallContext();
      const ctxMatches = !ctx?.organizationId || ctx.organizationId === organizationId;
      await this.db.db.insert(aiUsageLogs).values({
        ...(timedOut
          ? {
              billedBy,
              service: serviceForOperation(operationType),
              turnId: ctxMatches ? (ctx?.turnId ?? null) : null,
              leadId: ctxMatches ? (ctx?.leadId ?? null) : null,
              conversationId: ctxMatches ? (ctx?.conversationId ?? null) : null,
            }
          : {}),
        organizationId,
        provider: providerType as any,
        model: model || '',
        operationType,
        promptTokens: billed?.promptTokens || 0,
        completionTokens: billed?.completionTokens || 0,
        totalTokens: billed ? (billed.promptTokens || 0) + (billed.completionTokens || 0) : 0,
        cachedTokens: billed?.cachedTokens || 0,
        cacheCreatedTokens: billed?.cacheCreatedTokens || 0,
        latencyMs,
        costEstimate: cost.toFixed(6),
        credits: '0',
        pricingVersion: AI_PRICING_VERSION,
        metadata: {
          failed: true,
          code: err?.code ?? 'ERROR',
          error: String(err?.message ?? error).slice(0, 300),
          ...(billed ? { billedNotCharged: true } : {}),
          ...(timedOut
            ? {
                code: 'TIMEOUT',
                timedOut: true,
                estimated: true,
                ...(cost > 0 ? { billedNotCharged: true } : {}),
                estimate: timeout!.estimate.costUsd
                  ? { costUsd: timeout!.estimate.costUsd }
                  : { promptChars: timeout!.estimate.promptChars || 0, mediaParts: timeout!.estimate.mediaParts || 0 },
              }
            : {}),
          ...extraMetadata,
        },
      });
    } catch (logErr: any) {
      this.logger.warn(
        `AI failure not logged for ${operationType}: ${logErr?.message || logErr}`,
      );
    }
    // The call is over: free its credit reservation (nothing was charged).
    if (this.aiCredits) await this.aiCredits.settleReservation(organizationId, operationType, 0);
  }

  /**
   * A call that timed out or was aborted after the request went out: logged with an estimated
   * Leadhood-paid cost (0 credits to the customer, metadata timedOut + estimated). Never throws.
   */
  private async logTimedOut(
    organizationId: string,
    operationType: string,
    providerType: string,
    model: string | null,
    error: unknown,
    latencyMs: number,
    estimate: TimedOutEstimate,
    extraMetadata: Record<string, unknown> = {},
  ): Promise<void> {
    await this.logFailure(organizationId, operationType, providerType, model, error, latencyMs, extraMetadata, {
      estimate,
      known: true,
    });
  }

  /** Failed AI calls (metadata.failed = true) since a time, in total and per operation. */
  async failedCallsSince(
    organizationId: string,
    since: Date,
  ): Promise<{ total: number; byOperation: Record<string, number> }> {
    const rows = await this.db.db
      .select({
        operationType: aiUsageLogs.operationType,
        n: sql<number>`COUNT(*)::integer`,
      })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, organizationId),
          gte(aiUsageLogs.createdAt, since),
          sql`${aiUsageLogs.metadata}->>'failed' = 'true'`,
        ),
      )
      .groupBy(aiUsageLogs.operationType);
    const byOperation: Record<string, number> = {};
    let total = 0;
    for (const r of rows) {
      byOperation[r.operationType] = Number(r.n) || 0;
      total += Number(r.n) || 0;
    }
    return { total, byOperation };
  }

  async getMonitoringStats(
    organizationId: string,
    startDateStr?: string,
    endDateStr?: string,
  ) {
    const cacheKey = `${organizationId}:${startDateStr || ''}:${endDateStr || ''}`;
    const hit = this.monitoringCache.get(cacheKey);
    if (hit && Date.now() - hit.at < AiCoreService.MONITORING_TTL_MS) {
      return hit.value;
    }

    // Whole calendar days in the org's timezone (the server runs in UTC).
    const tz = await loadOrgTimezone(this.db.db, organizationId);
    const startDate =
      rangeBoundary(startDateStr, tz, 'start') ??
      new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const endDate = rangeBoundary(endDateStr, tz, 'end') ?? new Date();

    const range = and(
      eq(aiUsageLogs.organizationId, organizationId),
      gte(aiUsageLogs.createdAt, startDate),
      lte(aiUsageLogs.createdAt, endDate),
    );
    // Shared aggregate columns (R2): cache reads and writes next to the prompt tokens so a
    // cache-hit % and a cache-write share come out of one GROUP BY, never the jsonb.
    const agg = {
      count: sql<number>`COUNT(${aiUsageLogs.id})::integer`,
      totalTokens: sql<number>`COALESCE(SUM(${aiUsageLogs.totalTokens}), 0)::bigint`,
      promptTokens: sql<number>`COALESCE(SUM(${aiUsageLogs.promptTokens}), 0)::bigint`,
      completionTokens: sql<number>`COALESCE(SUM(${aiUsageLogs.completionTokens}), 0)::bigint`,
      cachedTokens: sql<number>`COALESCE(SUM(${aiUsageLogs.cachedTokens}), 0)::bigint`,
      cacheCreatedTokens: sql<number>`COALESCE(SUM(${aiUsageLogs.cacheCreatedTokens}), 0)::bigint`,
      avgLatency: sql<number>`COALESCE(ROUND(AVG(${aiUsageLogs.latencyMs}) FILTER (WHERE COALESCE(${aiUsageLogs.metadata}->>'failed', '') <> 'true')), 0)::integer`,
      totalCost: sql<string>`COALESCE(SUM(NULLIF(${aiUsageLogs.costEstimate}, '')::numeric), 0)::text`,
      errors: sql<number>`COUNT(*) FILTER (WHERE ${aiUsageLogs.metadata}->>'failed' = 'true')::integer`,
    };
    const num = (v: unknown) => Number(v) || 0;
    const REPLY_OPERATIONS = [
      'general_chat',
      'validate_reply',
      'validate_correction',
    ];

    const [summaryStats, operationStats, modelStats, sentReplies, guardRows] =
      await Promise.all([
        this.db.db
          .select(agg)
          .from(aiUsageLogs)
          .where(range)
          .then((rows) => rows[0]),
        this.db.db
          .select({ operationType: aiUsageLogs.operationType, ...agg })
          .from(aiUsageLogs)
          .where(range)
          .groupBy(aiUsageLogs.operationType),
        this.db.db
          .select({
            provider: aiUsageLogs.provider,
            model: aiUsageLogs.model,
            ...agg,
          })
          .from(aiUsageLogs)
          .where(range)
          .groupBy(aiUsageLogs.provider, aiUsageLogs.model),
        // AI replies that reached the customer: the denominator of "cost per sent AI reply".
        this.db.db
          .select({ count: sql<number>`COUNT(*)::integer` })
          .from(messages)
          .where(
            and(
              eq(messages.organizationId, organizationId),
              gte(messages.createdAt, startDate),
              lte(messages.createdAt, endDate),
              sql`${messages.metadata}->>'sentBy' = 'system_agent'`,
              eq(messages.isInternal, false),
            ),
          )
          .then((rows) => rows[0]?.count || 0),
        // R6 sales guards: hits per guard, split by shadow (logged, sent) and enforce (rewrite / block).
        this.db.db
          .select({
            cluster: aiMistakes.clusterKey,
            mode: sql<string>`COALESCE(${aiMistakes.metadata}->>'mode', 'enforce')`,
            count: sql<number>`COUNT(*)::int`,
          })
          .from(aiMistakes)
          .where(
            and(
              eq(aiMistakes.organizationId, organizationId),
              eq(aiMistakes.kind, 'guard'),
              gte(aiMistakes.createdAt, startDate),
              lte(aiMistakes.createdAt, endDate),
            ),
          )
          .groupBy(aiMistakes.clusterKey, sql`2`)
          .catch(
            () =>
              [] as Array<{
                cluster: string | null;
                mode: string;
                count: number;
              }>,
          ),
      ]);
    const guards: Record<string, { shadow: number; enforce: number }> = {};
    let guardTotal = 0;
    for (const g of guardRows) {
      const key = String(g.cluster || 'guard:unknown').replace(/^guard:/, '');
      guards[key] ??= { shadow: 0, enforce: 0 };
      guards[key][g.mode === 'shadow' ? 'shadow' : 'enforce'] +=
        Number(g.count) || 0;
      guardTotal += Number(g.count) || 0;
    }

    const totalCount = operationStats.reduce(
      (sum, item) => sum + item.count,
      0,
    );
    const totalCost = num(summaryStats?.totalCost);
    const breakdown = operationStats
      .map((item) => {
        const prompt = num(item.promptTokens);
        const cached = num(item.cachedTokens);
        const created = num(item.cacheCreatedTokens);
        const cost = num(item.totalCost);
        return {
          operation: item.operationType,
          service: serviceForOperation(item.operationType),
          count: item.count,
          percentage:
            totalCount > 0 ? Math.round((item.count / totalCount) * 100) : 0,
          totalTokens: num(item.totalTokens),
          promptTokens: prompt,
          cachedTokens: cached,
          cacheCreatedTokens: created,
          cacheHitPct: pct(cached, prompt),
          cacheWritePct: pct(created, prompt),
          cost,
          costPerCall: item.count > 0 ? cost / item.count : 0,
          costSharePct: pct(cost, totalCost),
          avgLatency: num(item.avgLatency),
          errors: num(item.errors),
        };
      })
      .sort((a, b) => b.cost - a.cost);
    const byModel = modelStats
      .map((item) => {
        const prompt = num(item.promptTokens);
        const cached = num(item.cachedTokens);
        const created = num(item.cacheCreatedTokens);
        const cost = num(item.totalCost);
        return {
          provider: item.provider,
          model: item.model,
          count: item.count,
          totalTokens: num(item.totalTokens),
          promptTokens: prompt,
          cachedTokens: cached,
          cacheCreatedTokens: created,
          cacheHitPct: pct(cached, prompt),
          cacheWritePct: pct(created, prompt),
          cost,
          costSharePct: pct(cost, totalCost),
          avgLatency: num(item.avgLatency),
        };
      })
      .sort((a, b) => b.cost - a.cost);
    const replyCost = breakdown
      .filter((b) => REPLY_OPERATIONS.includes(b.operation))
      .reduce((sum, b) => sum + b.cost, 0);

    const value = {
      totalTokens: num(summaryStats?.totalTokens),
      promptTokens: num(summaryStats?.promptTokens),
      completionTokens: num(summaryStats?.completionTokens),
      cachedTokens: num(summaryStats?.cachedTokens),
      cacheCreatedTokens: num(summaryStats?.cacheCreatedTokens),
      /** Cache reads as a share of all prompt tokens (null when nothing was sent). */
      cacheHitPct: pct(summaryStats?.cachedTokens, summaryStats?.promptTokens),
      /** Cache writes as a share of all prompt tokens. */
      cacheWritePct: pct(
        summaryStats?.cacheCreatedTokens,
        summaryStats?.promptTokens,
      ),
      avgLatency: num(summaryStats?.avgLatency),
      /** Failed calls in the range (metadata.failed = true rows). */
      errors: num(summaryStats?.errors),
      totalCost,
      totalCalls: totalCount,
      /** AI replies sent to customers in the range, and what the reply operations cost per reply. */
      sentAiReplies: sentReplies,
      replyOperations: REPLY_OPERATIONS,
      replyCost,
      costPerSentReply: sentReplies > 0 ? replyCost / sentReplies : null,
      breakdown,
      byModel,
      guardTotal,
      guards,
    };
    this.monitoringCache.set(cacheKey, { at: Date.now(), value });
    return value;
  }

  /**
   * Individual calls, newest first. `includeBodies` adds the prompt / response metadata (the web
   * expand row); MCP leaves it off by default so a page of 100 rows stays small and never carries
   * customer text.
   */
  async getUsageLogs(
    organizationId: string,
    startDateStr?: string,
    endDateStr?: string,
    limit: number = 100,
    offset: number = 0,
    opts: {
      includeBodies?: boolean;
      operationType?: string;
      leadId?: string;
      conversationId?: string;
    } = {},
  ) {
    // Agents pass phones or names here by mistake; a non-UUID would raise PG 22P02 (a 500).
    const UUID_RE =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const key of ['leadId', 'conversationId'] as const) {
      const v = opts[key];
      if (
        v != null &&
        v !== '' &&
        (typeof v !== 'string' || !UUID_RE.test(v))
      ) {
        throw new BadRequestException(`${key} must be a UUID`);
      }
    }
    // Whole calendar days in the org's timezone (the server runs in UTC).
    const tz = await loadOrgTimezone(this.db.db, organizationId);
    const startDate =
      rangeBoundary(startDateStr, tz, 'start') ??
      new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const endDate = rangeBoundary(endDateStr, tz, 'end') ?? new Date();
    const where = and(
      eq(aiUsageLogs.organizationId, organizationId),
      gte(aiUsageLogs.createdAt, startDate),
      lte(aiUsageLogs.createdAt, endDate),
      opts.operationType
        ? eq(aiUsageLogs.operationType, opts.operationType)
        : undefined,
      opts.leadId ? eq(aiUsageLogs.leadId, opts.leadId) : undefined,
      opts.conversationId
        ? eq(aiUsageLogs.conversationId, opts.conversationId)
        : undefined,
    );

    const columns = {
      id: aiUsageLogs.id,
      createdAt: aiUsageLogs.createdAt,
      operationType: aiUsageLogs.operationType,
      service: aiUsageLogs.service,
      provider: aiUsageLogs.provider,
      model: aiUsageLogs.model,
      promptTokens: aiUsageLogs.promptTokens,
      completionTokens: aiUsageLogs.completionTokens,
      totalTokens: aiUsageLogs.totalTokens,
      cachedTokens: aiUsageLogs.cachedTokens,
      cacheCreatedTokens: aiUsageLogs.cacheCreatedTokens,
      latencyMs: aiUsageLogs.latencyMs,
      costEstimate: aiUsageLogs.costEstimate,
      pricingVersion: aiUsageLogs.pricingVersion,
      finishReason: aiUsageLogs.finishReason,
      toolsHash: aiUsageLogs.toolsHash,
      language: aiUsageLogs.language,
      leadId: aiUsageLogs.leadId,
      conversationId: aiUsageLogs.conversationId,
      turnId: aiUsageLogs.turnId,
      userId: aiUsageLogs.userId,
      effort: sql<string | null>`${aiUsageLogs.metadata}->>'effort'`,
    };

    const [logs, countResult] = await Promise.all([
      this.db.db
        .select(
          opts.includeBodies
            ? { ...columns, metadata: aiUsageLogs.metadata }
            : columns,
        )
        .from(aiUsageLogs)
        .where(where)
        .orderBy(desc(aiUsageLogs.createdAt))
        .limit(limit)
        .offset(offset),
      this.db.db
        .select({ count: sql<number>`COUNT(*)::integer` })
        .from(aiUsageLogs)
        .where(where)
        .then((rows) => rows[0]),
    ]);

    return {
      logs,
      total: countResult?.count || 0,
      limit,
      offset,
    };
  }

  /**
   * Check whether audio transcription is enabled and configured for an organization.
   */
  async isTranscriptionEnabled(organizationId: string): Promise<boolean> {
    try {
      const [org] = await this.db.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId));

      const eff = await this.effectiveFor(organizationId, (org?.settings || {}) as Record<string, any>);
      const ai = eff.settings;
      if (ai.transcriptionEnabled === false || eff.byokKeyMissing) {
        return false;
      }

      const hasGemini = !!(await this.resolveGeminiApiKey(organizationId));
      const hasOther =
        !!ai.apiKey ||
        !!ai.fallbackApiKey ||
        (eff.source !== 'byok' && (!!process.env.OPENAI_API_KEY || !!process.env.GROQ_API_KEY));
      return hasGemini || hasOther;
    } catch {
      return false;
    }
  }

  /**
   * Speech-to-text for call recordings and voice notes.
   * Supports Google Gemini (native multimodal audio), OpenAI Whisper, and Groq Whisper.
   * Optional `language` / `prompt` force Hinglish-Roman style decode when provided.
   */
  async transcribeAudio(
    organizationId: string,
    audio: Buffer,
    fileName: string,
    mimeType = 'audio/mpeg',
    options?: {
      language?: string;
      prompt?: string;
      businessName?: string | null;
    },
  ): Promise<{ text: string; provider: string; model: string }> {
    if (!audio?.length) {
      throw new Error('Empty audio buffer');
    }
    await this.assertSpendCapNotExceeded(organizationId);

    const [org] = await this.db.db
      .select({
        settings: organizations.settings,
        name: businessProfiles.companyName,
      })
      .from(organizations)
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      )
      .where(eq(organizations.id, organizationId));

    const ai = (await this.effectiveFor(organizationId, (org?.settings || {}) as Record<string, any>)).settings;
    if (ai.transcriptionEnabled === false) {
      throw new Error(
        'Audio transcription is disabled in organization AI settings',
      );
    }

    const providerType = String(ai.provider || 'gemini').toLowerCase();
    const configuredModel = ai.transcriptionModel?.trim();

    // Clean MIME type (strip parameters like codecs=opus)
    let cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
    if (!cleanMime || cleanMime === 'application/octet-stream') {
      const ext = fileName?.split('.').pop()?.toLowerCase();
      if (ext === 'mp3') cleanMime = 'audio/mp3';
      else if (ext === 'ogg') cleanMime = 'audio/ogg';
      else if (ext === 'wav') cleanMime = 'audio/wav';
      else if (ext === 'm4a') cleanMime = 'audio/m4a';
      else if (ext === 'aac') cleanMime = 'audio/aac';
      else cleanMime = 'audio/mpeg';
    }
    if (cleanMime === 'audio/x-m4a') cleanMime = 'audio/m4a';

    // 1. If provider is Gemini or configured transcription model is Gemini:
    // Audio goes to Gemini whenever a Gemini key is saved (Claude cannot hear audio); Whisper
    // only for an OpenAI / Groq org without one.
    const isGemini =
      configuredModel?.includes('gemini') ||
      (!configuredModel &&
        (providerType === 'gemini' ||
          !ai.provider ||
          !!providerApiKey(ai, 'gemini')));

    if (isGemini) {
      const geminiApiKey = await this.resolveGeminiApiKey(organizationId);
      if (!geminiApiKey) {
        throw new Error(
          'Call transcription requires a valid Gemini API key in AI settings',
        );
      }

      const model = configuredModel || 'gemini-2.5-flash';
      const res = await this.transcribeWithGemini(
        organizationId,
        geminiApiKey,
        model,
        audio,
        cleanMime,
        { ...options, businessName: options?.businessName ?? org?.name },
      );
      return this.fixSpeakerRoles(
        organizationId,
        res,
        options?.businessName ?? org?.name,
      );
    }

    // 2. Otherwise use OpenAI Whisper or Groq Whisper
    const res = await this.transcribeWithWhisper(
      organizationId,
      ai,
      audio,
      fileName,
      cleanMime,
      configuredModel,
      options,
    );
    return this.fixSpeakerRoles(
      organizationId,
      res,
      options?.businessName ?? org?.name,
    );
  }

  /**
   * When each word of a short video is spoken (animated captions on HeyGen videos). Gemini
   * listens to the audio and returns JSON `{ w, start, end }` in seconds; `hintText` is the script
   * the avatar was given, so the heard words come back spelt like it. The caller validates the
   * answer. Counts as the `marketing_video_captions` operation (Video scripts model route).
   */
  async transcribeWordTimings(
    organizationId: string,
    audio: Buffer,
    mimeType = 'audio/mpeg',
    options?: { language?: string; hintText?: string },
  ): Promise<{
    words: Array<{ w: string; start: number; end: number }>;
    provider: string;
    model: string;
  }> {
    return this.geminiWordTimings(organizationId, audio, mimeType, {
      ...options,
      operation: 'marketing_video_captions',
    });
  }

  /** One Gemini word-timings call (audio inline, at most 18 MB). Timings come back unchecked. */
  private async geminiWordTimings(
    organizationId: string,
    audio: Buffer,
    mimeType: string,
    options: {
      language?: string;
      hintText?: string;
      operation: string;
      partNote?: string;
      /** A Gemini model for this call (e.g. a Pro model for exact Studio caption times). */
      model?: string;
    },
  ): Promise<{
    words: Array<{ w: string; start: number; end: number }>;
    provider: string;
    model: string;
  }> {
    if (!audio?.length) throw new Error('Empty audio buffer');
    const operation = options.operation;
    await this.assertSpendCapNotExceeded(organizationId, operation);
    if (audio.length > 18 * 1024 * 1024)
      throw new Error('Audio is too large for word timings');

    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const ai = (await this.effectiveFor(organizationId, (org?.settings || {}) as Record<string, any>)).settings;
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey)
      throw new Error('Word timings need a Gemini API key in AI settings');
    const configured = String(ai.transcriptionModel || '').trim();
    // Studio → Settings → AI models: the owner's word-timings model wins over the built-in one.
    const studioPick =
      studioModelJobForOperation(operation) === 'timings'
        ? studioModelPick((org?.settings || {}) as Record<string, any>, 'timings')
        : null;
    const wanted = String(studioPick || options.model || '').trim();
    let model = wanted.includes('gemini')
      ? wanted
      : configured.includes('gemini')
        ? configured
        : 'gemini-2.5-flash';
    const cleanMime =
      (mimeType || 'audio/mpeg').split(';')[0].trim().toLowerCase() ||
      'audio/mpeg';

    const prompt = [
      'Listen to this audio and list every spoken word with the time it starts and ends, in seconds from the start of the audio, with 2 decimals.',
      'Return only words that are actually spoken, in order. Times must never go backwards and each end must be after its start.',
      options?.language
        ? `Language: ${options.language}.`
        : 'The language may be Hindi, English or Hinglish (Hindi in Latin letters).',
      options.partNote || '',
      options?.hintText
        ? `The speaker says roughly this text (spell the words like this where they match what you hear):\n"""${options.hintText.slice(0, 4000)}"""`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
    const started = Date.now();
    // One timings call on a model (and its fallback chain for retired models).
    const callTimings = (first: string, timeoutMs: number) =>
      this.geminiPaidFetch({ organizationId, apiKey, operationType: operation, model: first, estimate: { promptChars: prompt.length, mediaParts: audioMediaParts(audio.length) } },
      `Gemini word timings (${first})`,
      (model) =>
        fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    {
                      inlineData: {
                        mimeType: cleanMime,
                        data: audio.toString('base64'),
                      },
                    },
                    { text: prompt },
                  ],
                },
              ],
              generationConfig: {
                temperature: 0,
                responseMimeType: 'application/json',
                responseSchema: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      w: { type: 'STRING' },
                      start: { type: 'NUMBER' },
                      end: { type: 'NUMBER' },
                    },
                    required: ['w', 'start', 'end'],
                  },
                },
              },
            }),
            signal: AbortSignal.timeout(timeoutMs),
          },
        ),
    );
    let response: Response;
    try {
      response = await callTimings(model, WORD_TIMINGS_TIMEOUT_MS);
    } catch (err) {
      // A Pro model can hang on a short clip (2026-11-25: a 28 s take timed out twice at 120 s on
      // gemini-3.1-pro-preview, so "Listen to the takes" failed). The same audio goes once more on
      // the quicker Flash model: a heard take with slightly looser times beats a failed AI edit.
      const fast = wordTimingsTimeoutFallback(model, err);
      if (!fast) throw err;
      this.logger.warn(
        `Gemini word timings: ${model} timed out, trying ${fast} (${(err as Error)?.message || err})`,
      );
      model = fast;
      response = await callTimings(fast, WORD_TIMINGS_FALLBACK_TIMEOUT_MS);
    }
    model = this.answeredBy(response, model);
    const data = await response.json();
    const text = this.extractGeminiTranscriptText(data);
    let parsed: unknown = [];
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = [];
    }
    // Output includes thinking tokens (thoughtsTokenCount), billed at the output rate.
    const geminiUsage = readGeminiUsage(data, { audioIsInput: true });
    const { promptTokens, completionTokens } = geminiUsage;
    await this.logUsage(
      organizationId,
      operation,
      geminiUsage,
      Date.now() - started,
      'gemini',
      model,
    );
    const words = Array.isArray(parsed)
      ? parsed.map((x: any) => ({
          w: String(x?.w ?? ''),
          start: Number(x?.start),
          end: Number(x?.end),
        }))
      : [];
    return { words, provider: 'gemini', model };
  }

  // ================================================================ Video Studio media
  // Every method below honours studioAiDryRun() (env VIDEO_STUDIO_AI_DRY_RUN=true): it then
  // returns a deterministic fake and makes no network call and no usage row.

  /** Estimated price of one Veo clip (seconds snapped to a length Veo accepts). An estimate. */
  estimateVeoCostUsd(seconds: number, model?: string | null): number {
    return estimateVeoCostUsd(seconds, model);
  }

  /**
   * Price of one Veo clip from the System Console media price table (gemini:<model>), the price
   * credits are charged at. Falls back to the built-in estimate when the table has no row.
   * Seconds are snapped (text mode) or fixed by the mode (8 s ingredients / frames, 7 s extend).
   */
  async veoClipCostUsd(seconds: number, model?: string | null, mode: VeoMode = 'text'): Promise<number> {
    const id = String(model || DEFAULT_VEO_MODEL);
    const billed = veoModeSeconds(mode, snapVeoSeconds(seconds));
    const fromTable = await this.mediaCostUsd('gemini', id, { seconds: billed }).catch(() => 0);
    if (fromTable > 0) return Math.round(fromTable * 10_000) / 10_000;
    return Math.round(billed * veoUsdPerSecond(id) * 10_000) / 10_000;
  }

  /**
   * Pre-flight for a costly studio job: refuses when the estimate would take spend past the org
   * day or month cap (or the job's service cap). The normal cap check runs before a call and the
   * cost is added after it, so a job that costs dollars could cross the org day cap, which
   * pauses customer-reply AI. This check pauses nothing: it only refuses the job.
   */
  async assertStudioSpendAllowed(
    organizationId: string,
    estimateUsd: number,
    operationType: string = STUDIO_OPS.aiVideo,
    /** ownKey: the job runs on a key the org saved itself: no credits needed (USD caps still apply). */
    /** reservationId: name of the credit hold, to free it with releaseStudioReservation if the job fails. */
    opts: { ownKey?: boolean; reservationId?: string } = {},
  ): Promise<{
    estimateUsd: number;
    dryRun: boolean;
    dayRemainingUsd: number | null;
    monthRemainingUsd: number | null;
  }> {
    if (studioAiDryRun()) {
      return {
        estimateUsd: 0,
        dryRun: true,
        dayRemainingUsd: null,
        monthRemainingUsd: null,
      };
    }
    const estimate =
      Number.isFinite(estimateUsd) && estimateUsd > 0 ? estimateUsd : 0;
    // Credits first (does nothing while credits are off): a job the org cannot afford never starts.
    await this.assertCreditsFor(organizationId, opts.ownKey ? 0 : estimate, operationType, opts.reservationId);
    const aiSettings = ((await this.getSettings(organizationId)) ||
      {}) as Record<string, any>;
    const budget = await this.budgetSettingsFor(aiSettings);
    const service = serviceForOperation(operationType);
    const serviceCap = service
      ? (budget.serviceDailyCapUsd[service] ??
        (service === 'video_scripts'
          ? budget.serviceDailyCapUsd.marketing
          : undefined))
      : undefined;
    if (!budget.dailySpendCapUsd && !budget.monthlySpendCapUsd && !serviceCap) {
      return {
        estimateUsd: estimate,
        dryRun: false,
        dayRemainingUsd: null,
        monthRemainingUsd: null,
      };
    }
    if (aiSettings.spendCapPausedAt) {
      const scope = aiSettings.spendCapPausedScope || 'day';
      const cap =
        scope === 'month'
          ? budget.monthlySpendCapUsd || 0
          : budget.dailySpendCapUsd || 0;
      throw new AiSpendCapExceededError(
        organizationId,
        cap,
        null,
        true,
        scope,
        scope === 'month' ? budget.monthlySpendCapCredits : budget.dailySpendCapCredits,
      );
    }
    const spend = await this.readSpendCounters(organizationId);
    const refusal = spendPreflight({
      estimateUsd: estimate,
      dailyCapUsd: budget.dailySpendCapUsd,
      monthlyCapUsd: budget.monthlySpendCapUsd,
      serviceCapUsd: serviceCap,
      spentTodayUsd: spend.day,
      spentThisMonthUsd: spend.month,
      serviceSpentTodayUsd: service ? (spend.services[service] ?? 0) : 0,
      service,
    });
    if (refusal) {
      throw new AiSpendEstimateExceededError(
        organizationId,
        refusal.capUsd,
        refusal.spentUsd,
        refusal.estimateUsd,
        refusal.scope,
      );
    }
    return {
      estimateUsd: estimate,
      dryRun: false,
      dayRemainingUsd: budget.dailySpendCapUsd
        ? Math.max(0, budget.dailySpendCapUsd - spend.day)
        : null,
      monthRemainingUsd: budget.monthlySpendCapUsd
        ? Math.max(0, budget.monthlySpendCapUsd - spend.month)
        : null,
    };
  }

  /**
   * The saved key of a Video Studio clip maker, or null. The ONE place feature code gets these
   * keys from: when keys move to Super Admin platform keys (with optional bring-your-own-key),
   * only this method changes.
   */
  async getVideoProviderKey(
    organizationId: string,
    provider: VideoKeyProvider,
  ): Promise<string | null> {
    // ElevenLabs, Kling, Runway, Luma, fal, Replicate: the platform's key, or the org's under BYOK.
    // Higgsfield / HeyGen run only on the platform key (Super Admin → AI platform), never an org's own.
    if (isPlatformOnlyMediaVendor(provider)) return this.resolveMediaKey(organizationId, provider);
    if (this.aiPlatform && (MEDIA_VENDORS as readonly string[]).includes(provider)) {
      const key = await this.resolveMediaKey(organizationId, provider as MediaVendor);
      if (key) return key;
    }
    const settings = await this.getSettings(organizationId);
    return videoProviderApiKey(settings, provider) || null;
  }

  /**
   * FR-24: Leadhood's own HeyGen business key, only while Super Admin → AI platform has the HeyGen
   * platform mode on (off by default). Never an org's key: orgs connect HeyGen with OAuth.
   */
  async heygenPlatformKey(): Promise<string | null> {
    if (!this.aiPlatform) return null;
    const p = await this.aiPlatform.platform();
    if (p.heygenPlatform !== true) return null;
    const key = p.ai?.mediaKeys?.heygen;
    return typeof key === 'string' && key.trim() ? key.trim() : null;
  }

  /**
   * getVideoProviderKey plus whose key it is. ownKey = a key the org saved itself (its own AI
   * settings, not Leadhood's platform key or server env): the org pays the vendor, so quotes show 0
   * credits and the usage row is billed 'byok' (pass ownKey to logExternalMediaUsage / logMediaUsage).
   */
  async videoProviderKeyInfo(
    organizationId: string,
    provider: VideoKeyProvider,
  ): Promise<{ key: string; ownKey: boolean } | null> {
    const key = await this.getVideoProviderKey(organizationId, provider);
    if (!key) return null;
    // Platform-only vendors are always Leadhood's key: charged in credits, never "own key".
    if (isPlatformOnlyMediaVendor(provider)) return { key, ownKey: false };
    const eff = await this.effectiveFor(organizationId);
    if (eff.source !== 'platform') return { key, ownKey: true };
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const own = (eff.orgSettings?.aiSettings || {}) as Record<string, any>;
    const ownKeys = [text(own.mediaKeys?.[provider]), videoProviderApiKey(own, provider)].filter(Boolean);
    const platformKeys = [
      text(eff.settings?.mediaKeys?.[provider]),
      videoProviderApiKey(eff.settings, provider),
      text(process.env[`${provider.toUpperCase()}_API_KEY`]),
    ].filter(Boolean);
    return { key, ownKey: ownKeys.includes(key) && !platformKeys.includes(key) };
  }

  /**
   * For a Gemini REST call made outside this service (discovery media: Decisions API, multi-part
   * embeddings): checks the spend cap and credits like every call here, then returns the org's
   * Gemini key (null = none saved). The caller logs the spend with logExternalMediaUsage.
   */
  async geminiKeyForPaidCall(
    organizationId: string,
    operationType: string,
  ): Promise<string | null> {
    await this.assertSpendCapNotExceeded(organizationId, operationType);
    return this.resolveGeminiApiKey(organizationId);
  }

  /**
   * Usage row + spend counters for media made outside this service (fal.ai, Replicate, Runway,
   * HeyGen). Veo clips made with startVeoClip / pollVeoClip are logged there: do not log them
   * here as well. ai_usage_logs.provider is a fixed list, so the company goes in the model text
   * and in metadata.externalProvider.
   */
  async logExternalMediaUsage(
    organizationId: string,
    input: {
      operationType: string;
      provider: string;
      model: string;
      costUsd: number;
      meta?: Record<string, unknown>;
      latencyMs?: number;
      userId?: string | null;
      /** The job ran on a key the org saved itself (videoProviderKeyInfo): logged with 0 credits. */
      ownKey?: boolean;
      /**
       * A platform-library clip reused instead of made: costUsd stays the vendor cost (0), the org
       * is charged max(credits, credits for floorUsd = today's quote for making it).
       */
      libraryReuse?: { itemId: string; credits: number; floorUsd: number };
    },
  ): Promise<{ logged: boolean; dryRun: boolean; costUsd: number }> {
    if (studioAiDryRun()) return { logged: false, dryRun: true, costUsd: 0 };
    const provider =
      String(input.provider || 'external')
        .trim()
        .toLowerCase() || 'external';
    const costUsd =
      Number.isFinite(input.costUsd) && input.costUsd > 0 ? input.costUsd : 0;
    const isGoogle = provider === 'veo' || provider === 'gemini';
    const model = String(input.model || '').trim();
    await this.logUsage(
      organizationId,
      input.operationType || STUDIO_OPS.aiVideo,
      { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      Math.max(0, Math.round(input.latencyMs || 0)),
      isGoogle ? 'gemini' : 'self_hosted',
      (isGoogle ? model : `${provider}:${model}`).slice(0, 255),
      undefined,
      undefined,
      costUsd,
      undefined,
      {
        ...redactSecretArgs(input.meta || {}),
        externalProvider: provider,
        media: true,
        ...(input.ownKey ? { keySource: 'own' } : {}),
        ...(input.libraryReuse ? { libraryReuse: input.libraryReuse } : {}),
      },
      input.userId ?? null,
    );
    return { logged: true, dryRun: false, costUsd };
  }

  /**
   * Word timings for a long recording (a 1-3 minute take). The audio is cut into pieces of about
   * 60 s with ffmpeg in a temp folder, each piece is timed on its own, and the words are put back
   * on the whole recording's clock and checked (ascending, inside the audio, end after start).
   * Dry run: the hint text spread evenly over the recording.
   */
  async transcribeWordTimingsLong(
    organizationId: string,
    audio: Buffer,
    mimeType = 'audio/mpeg',
    options?: {
      hintText?: string;
      operationType?: string;
      language?: string;
      durationSec?: number;
      /** A Gemini model for the timing calls (default: the org's transcription model). */
      model?: string;
    },
  ): Promise<{
    words: WordTiming[];
    provider: string;
    model: string;
    dryRun: boolean;
    durationSec: number;
    segments: number;
  }> {
    if (!audio?.length) throw new Error('Empty audio buffer');
    const operation = options?.operationType || STUDIO_OPS.transcribe;
    const cleanMime =
      (mimeType || 'audio/mpeg').split(';')[0].trim().toLowerCase() ||
      'audio/mpeg';
    const ext = MEDIA_EXT[cleanMime] || '.bin';
    const knownDuration =
      Number(options?.durationSec) > 0 ? Number(options?.durationSec) : 0;

    if (studioAiDryRun()) {
      const durationSec =
        knownDuration ||
        (await withTempDir('vs-words-', async (dir) => {
          const file = path.join(dir, `in${ext}`);
          await fsp.writeFile(file, audio);
          return probeDurationSec(file);
        }).catch(() => 0));
      const words = spreadWordsEvenly(options?.hintText, durationSec);
      return {
        words,
        provider: 'dry-run',
        model: 'dry-run',
        dryRun: true,
        durationSec:
          durationSec || (words.length ? words[words.length - 1].end : 0),
        segments: 1,
      };
    }

    await this.assertSpendCapNotExceeded(organizationId, operation);
    return withTempDir('vs-words-', async (dir) => {
      const input = path.join(dir, `in${ext}`);
      await fsp.writeFile(input, audio);
      let parts: Array<{ file: string; durationSec: number }> = [];
      try {
        // Small mono mp3 pieces (about 0.5 MB per minute): quick to send, plenty for speech.
        await runMediaTool('ffmpeg', [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-i',
          input,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '64k',
          '-f',
          'segment',
          '-segment_time',
          String(STUDIO_SEGMENT_SECONDS),
          '-reset_timestamps',
          '1',
          path.join(dir, 'part_%03d.mp3'),
        ]);
        const names = (await fsp.readdir(dir))
          .filter((n) => /^part_\d+\.mp3$/.test(n))
          .sort();
        for (let i = 0; i < names.length; i += 1) {
          const file = path.join(dir, names[i]);
          const probed = await probeDurationSec(file).catch(() => 0);
          // A piece that cannot be measured is taken as a full one (only the last may be shorter).
          parts.push({
            file,
            durationSec:
              probed || (i < names.length - 1 ? STUDIO_SEGMENT_SECONDS : 0),
          });
        }
      } catch (err: any) {
        // No ffmpeg, or audio it cannot read: a small recording can still go as one piece.
        if (audio.length > 18 * 1024 * 1024) {
          throw new Error(
            `The recording could not be prepared for word timings: ${err?.message || err}`,
          );
        }
        this.logger.warn(
          `Word timings: sending the audio as one piece (${err?.message || err})`,
        );
        parts = [];
      }
      if (parts.length > WORD_TIMINGS_MAX_SEGMENTS) {
        throw new Error(
          `The recording is too long for word timings (${Math.round((WORD_TIMINGS_MAX_SEGMENTS * STUDIO_SEGMENT_SECONDS) / 60)} minutes at most)`,
        );
      }

      if (!parts.length) {
        const one = await this.geminiWordTimings(
          organizationId,
          audio,
          cleanMime,
          {
            language: options?.language,
            hintText: options?.hintText,
            operation,
            model: options?.model,
          },
        );
        const words = mergeSegmentWords([
          { offsetSec: 0, durationSec: knownDuration, words: one.words },
        ]);
        return {
          words,
          provider: one.provider,
          model: one.model,
          dryRun: false,
          durationSec:
            knownDuration || (words.length ? words[words.length - 1].end : 0),
          segments: 1,
        };
      }

      const offsets = segmentOffsets(parts.map((p) => p.durationSec));
      const segments: Array<{
        offsetSec: number;
        durationSec: number;
        words: WordTiming[];
      }> = [];
      let model = '';
      for (let i = 0; i < parts.length; i += 1) {
        // ffmpeg can leave a sliver at the end: nothing to hear in it.
        if (parts[i].durationSec > 0 && parts[i].durationSec < 0.3) continue;
        const piece = await fsp.readFile(parts[i].file);
        const res = await this.geminiWordTimings(
          organizationId,
          piece,
          'audio/mpeg',
          {
            language: options?.language,
            hintText: segmentHint(options?.hintText, i, parts.length),
            operation,
            model: options?.model,
            partNote:
              parts.length > 1
                ? `This audio is part ${i + 1} of ${parts.length} of one recording, so it covers only a part of the text below. Times start at 0 for this part.`
                : undefined,
          },
        );
        model = res.model;
        segments.push({
          offsetSec: offsets[i],
          durationSec: parts[i].durationSec,
          words: res.words,
        });
      }
      const total = parts.reduce((sum, p) => sum + p.durationSec, 0);
      return {
        words: mergeSegmentWords(segments),
        provider: 'gemini',
        model,
        dryRun: false,
        durationSec: Math.round(total * 100) / 100,
        segments: parts.length,
      };
    });
  }

  /** A reference image as inline data for Gemini (data: URL, http(s) URL or bytes). */
  private async loadImageReference(
    reference: StudioImageReference,
  ): Promise<{ mimeType: string; data: string }> {
    if (typeof reference !== 'string') {
      if (!reference?.data?.length)
        throw new Error('The reference photo is empty');
      return {
        mimeType: reference.mimeType || 'image/jpeg',
        data: reference.data.toString('base64'),
      };
    }
    const dataUrl = /^data:([^;]+);base64,(.*)$/s.exec(reference);
    if (dataUrl) return { mimeType: dataUrl[1], data: dataUrl[2] };
    if (!/^https?:\/\//i.test(reference))
      throw new Error('The reference photo must be a link or a data URL');
    const res = await fetch(reference, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`reference photo fetch failed: ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > 15 * 1024 * 1024)
      throw new Error('The reference photo is too large (15 MB at most)');
    return {
      mimeType: (res.headers.get('content-type') || 'image/jpeg').split(';')[0],
      data: bytes.toString('base64'),
    };
  }

  /**
   * One image for a studio video (B-roll still): text-to-image, with an optional product photo as
   * the reference. Model = aiSettings.studioImageModel, else gemini-2.5-flash-image. Always the
   * org's Gemini key. Dry run: a plain PNG in the asked shape, cost 0.
   */
  async generateStudioImage(
    organizationId: string,
    prompt: string,
    options: {
      aspect: StudioAspect;
      referenceImage?: StudioImageReference | null;
      operationType?: string;
    },
  ): Promise<{
    buffer: Buffer;
    mime: string;
    costUsd: number;
    dryRun: boolean;
    model: string;
  }> {
    const text = String(prompt || '').trim();
    if (!text) throw new Error('An image prompt is needed');
    const aspect: StudioAspect = options?.aspect || '9:16';
    const operation = options?.operationType || STUDIO_OPS.image;
    if (studioAiDryRun()) {
      return {
        buffer: dryRunPng(aspect, text),
        mime: 'image/png',
        costUsd: 0,
        dryRun: true,
        model: 'dry-run',
      };
    }

    await this.assertSpendCapNotExceeded(organizationId, operation);
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey)
      throw new Error(
        'A Gemini API key is needed to make images with AI (Settings → AI)',
      );
    // Studio → Settings → AI models: the owner's image model, else Settings → AI's studioImageModel.
    const imagePick =
      studioModelJobForOperation(operation) === 'image'
        ? (studioQualityModel('image') ??
          studioModelPick((await this.effectiveFor(organizationId)).orgSettings, 'image'))
        : null;
    let model = imagePick || studioImageModel(await this.getSettings(organizationId));
    const reference = options?.referenceImage
      ? await this.loadImageReference(options.referenceImage)
      : null;

    const started = Date.now();
    let body: any;
    try {
      const response = await this.geminiPaidFetch({ organizationId, apiKey, operationType: operation, model, estimate: { costUsd: geminiImageEstimateUsd(model) } }, 
        `Gemini studio image (${model})`,
        (model) =>
          fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey,
              },
              body: JSON.stringify({
                contents: [
                  {
                    parts: [
                      ...(reference ? [{ inlineData: reference }] : []),
                      { text },
                    ],
                  },
                ],
                generationConfig: {
                  responseModalities: ['TEXT', 'IMAGE'],
                  imageConfig: { aspectRatio: aspect },
                },
              }),
              signal: AbortSignal.timeout(120000),
            },
          ),
        2,
      );
      model = this.answeredBy(response, model);
      body = await response.json();
    } catch (err) {
      await this.logFailure(
        organizationId,
        operation,
        'gemini',
        model,
        err,
        Date.now() - started,
      );
      throw err;
    }
    const parts: any[] = body?.candidates?.[0]?.content?.parts || [];
    const image = parts.find(
      (p) => p?.inlineData?.data || p?.inline_data?.data,
    );
    const inline = image?.inlineData || image?.inline_data;
    const promptTokens = body?.usageMetadata?.promptTokenCount || 0;
    const completionTokens = body?.usageMetadata?.candidatesTokenCount || 0;
    const thoughtsTokens = body?.usageMetadata?.thoughtsTokenCount || 0;
    // A refused prompt is billed for its tokens only; a made image never logs as free.
    const costUsd = geminiImageCallCostUsd(
      model,
      { promptTokens, completionTokens, thoughtsTokens },
      !!inline?.data,
    );
    await this.logUsage(
      organizationId,
      operation,
      {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      },
      Date.now() - started,
      'gemini',
      model,
      { prompt: text },
      undefined,
      costUsd,
      undefined,
      { media: true, aspect, withReference: !!reference },
    ).catch(() => {});
    if (!inline?.data) {
      const reason =
        body?.candidates?.[0]?.finishReason ||
        body?.promptFeedback?.blockReason ||
        parts
          .map((p) => p?.text)
          .filter(Boolean)
          .join(' ')
          .slice(0, 200) ||
        'no image returned';
      throw new Error(`The AI did not return an image (${reason})`);
    }
    return {
      buffer: Buffer.from(inline.data, 'base64'),
      mime: inline.mimeType || inline.mime_type || 'image/png',
      costUsd,
      dryRun: false,
      model,
    };
  }

  private veoOperationKey(
    organizationId: string,
    operationName: string,
    suffix = '',
  ): string {
    const hash = crypto.createHash('sha1').update(operationName).digest('hex');
    return `ai:veo-op:${organizationId}:${hash}${suffix}`;
  }

  /**
   * Start one Veo clip (Gemini API, org Gemini key): POST models/{model}:predictLongRunning.
   * Returns the operation name to poll with pollVeoClip (store it on the asset row, so a
   * restarted worker polls again instead of paying twice). Seconds are snapped to 4 / 6 / 8.
   * The caller shows the cost and gets a confirm first; this method still refuses when the clip
   * would take spend past a cap. Dry run: a "dry-run/…" operation name, no network.
   */
  async startVeoClip(
    organizationId: string,
    prompt: string,
    options: {
      model?: string | null;
      aspect: StudioAspect;
      seconds: number;
      referenceImage?: StudioImageReference | null;
      operationType?: string;
      /** Veo 3.1 mode (default text). See veo-modes.util.ts. */
      mode?: VeoMode | null;
      /** Ingredients: up to 3 reference photos. */
      referenceImages?: StudioImageReference[] | null;
      /** Frames: the last frame (referenceImage is the first). */
      lastFrame?: StudioImageReference | null;
      /** Extend: the Gemini file uri of the Veo clip to continue. */
      extendVideoUri?: string | null;
    },
  ): Promise<{
    operationName: string;
    dryRun: boolean;
    model: string;
    seconds: number;
    estimateUsd: number;
  }> {
    const text = String(prompt || '').trim();
    if (!text) throw new Error('A clip prompt is needed');
    const mode: VeoMode = isVeoMode(options?.mode) ? options.mode : 'text';
    const refs = (options?.referenceImages ?? []).filter(Boolean);
    const extendUri = options?.extendVideoUri && isVeoVideoUri(options.extendVideoUri) ? options.extendVideoUri : null;
    const requested = String(options?.model || '').trim();
    if (requested && !isVeoModel(requested))
      throw new Error(`"${requested}" is not a Veo model`);
    let model = requested || DEFAULT_VEO_MODEL;
    const aspect = options?.aspect;
    if (!(VEO_ASPECTS as readonly string[]).includes(aspect)) {
      throw new Error(`Veo makes ${VEO_ASPECTS.join(' or ')} clips only`);
    }
    const mismatch = veoModeMismatch(model, {
      mode,
      aspect,
      referenceCount: refs.length,
      hasFirstFrame: !!options?.referenceImage,
      hasLastFrame: !!options?.lastFrame,
      extendVideoUri: extendUri,
    });
    if (mismatch) throw new Error(mismatch);
    const seconds = veoModeSeconds(mode, snapVeoSeconds(Number(options?.seconds)));
    const operation = options?.operationType || STUDIO_OPS.aiVideo;
    if (studioAiDryRun()) {
      return {
        operationName: dryRunOperationName('veo', aspect, seconds, text),
        dryRun: true,
        model,
        seconds,
        estimateUsd: 0,
      };
    }

    const estimateUsd = await this.veoClipCostUsd(seconds, model, mode);
    await this.assertSpendCapNotExceeded(organizationId, operation);
    await this.assertStudioSpendAllowed(organizationId, estimateUsd, operation);
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey)
      throw new Error(
        'A Gemini API key is needed to make AI video clips with Veo (Settings → AI)',
      );
    const reference =
      options?.referenceImage && mode !== 'ingredients' && mode !== 'extend'
        ? await this.loadImageReference(options.referenceImage)
        : null;
    const lastFrame = mode === 'frames' && options?.lastFrame ? await this.loadImageReference(options.lastFrame) : null;
    const referenceImages =
      mode === 'ingredients' ? await Promise.all(refs.slice(0, 3).map((r) => this.loadImageReference(r))) : [];
    const body = buildVeoRequestBody({
      mode,
      prompt: text,
      aspect,
      seconds,
      firstFrame: reference,
      lastFrame,
      referenceImages,
      extendVideoUri: extendUri,
    });

    const started = Date.now();
    let data: any;
    try {
      // One retry only: a second POST after a server error could start (and bill) a second clip.
      const response = await this.geminiPaidFetch({ organizationId, apiKey, operationType: operation, model, estimate: { costUsd: estimateUsd } }, 
        `Veo clip start (${model})`,
        (model) =>
          fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:predictLongRunning`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey,
              },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(60000),
            },
          ),
        1,
      );
      model = this.answeredBy(response, model);
      data = await response.json();
    } catch (err) {
      await this.logFailure(
        organizationId,
        operation,
        'gemini',
        model,
        err,
        Date.now() - started,
        {
          media: true,
          seconds,
        },
      );
      throw err;
    }
    const operationName = String(data?.name || '');
    if (!isGeminiOperationName(operationName)) {
      const err = new Error('Veo did not return an operation to follow');
      await this.logFailure(
        organizationId,
        operation,
        'gemini',
        model,
        err,
        Date.now() - started,
      );
      throw err;
    }
    // What pollVeoClip needs to log the cost once the clip is ready.
    await this.redis
      .set(
        this.veoOperationKey(organizationId, operationName),
        JSON.stringify({
          seconds,
          model,
          mode,
          operationType: operation,
          startedAt: started,
        }),
        VEO_OP_TTL_SECONDS,
      )
      .catch((err) =>
        this.logger.warn(
          `Veo operation note not saved: ${err?.message || err}`,
        ),
      );
    return { operationName, dryRun: false, model, seconds, estimateUsd };
  }

  /** Dry-run stand-in for an AI clip: a plain colour clip with silent audio, made locally. */
  private async dryRunClip(
    aspect: string,
    seconds: number,
    seed: string,
  ): Promise<Buffer> {
    const { width, height } = dryRunSize(aspect);
    const [r, g, b] = dryRunColor(seed);
    const hex = [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    const length = String(Math.min(Math.max(1, Math.round(seconds)), 12));
    return withTempDir('vs-dry-clip-', async (dir) => {
      const out = path.join(dir, 'clip.mp4');
      await runMediaTool(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          `color=c=0x${hex}:s=${width}x${height}:r=24:d=${length}`,
          '-f',
          'lavfi',
          '-i',
          'anullsrc=r=44100:cl=stereo',
          '-t',
          length,
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '64k',
          '-movflags',
          '+faststart',
          out,
        ],
        60_000,
      );
      return fsp.readFile(out);
    });
  }

  /**
   * Check a Veo clip started with startVeoClip. Not ready: { done: false }. Ready: the clip bytes
   * (a few MB) and the cost, which is logged here exactly once. Failed or refused by the safety
   * filter: { done: true, error }. No spend-cap check on purpose: the clip is already paid for.
   * A "dry-run/…" operation never reaches the network, whatever the env says.
   */
  async pollVeoClip(
    organizationId: string,
    operationName: string,
    hints?: { operationType?: string; seconds?: number; model?: string },
  ): Promise<{
    done: boolean;
    video?: Buffer;
    mime?: string;
    error?: string;
    dryRun?: boolean;
    costUsd?: number;
    /** Gemini file uri of the finished clip (about 2 days): what Extend continues. */
    videoUri?: string;
  }> {
    const name = String(operationName || '').trim();
    if (isDryRunOperation(name)) {
      const parsed = parseDryRunOperation(name);
      if (!parsed)
        return { done: true, dryRun: true, error: 'Unknown dry-run clip' };
      try {
        const video = await this.dryRunClip(
          parsed.aspect,
          parsed.seconds,
          parsed.hash,
        );
        return {
          done: true,
          dryRun: true,
          video,
          mime: 'video/mp4',
          costUsd: 0,
        };
      } catch (err: any) {
        return {
          done: true,
          dryRun: true,
          error: `The dry-run placeholder clip could not be made: ${err?.message || err}`,
        };
      }
    }
    if (studioAiDryRun()) {
      return {
        done: true,
        dryRun: true,
        error: 'Dry run is on: this clip was not checked with the provider.',
      };
    }
    if (!isGeminiOperationName(name))
      throw new Error('Not a Veo operation name');
    const apiKey = await this.resolveGeminiApiKey(organizationId);
    if (!apiKey)
      throw new Error(
        'A Gemini API key is needed to fetch the AI video clip (Settings → AI)',
      );

    let note: {
      seconds?: number;
      model?: string;
      mode?: string;
      operationType?: string;
      startedAt?: number;
    } = {};
    try {
      note =
        JSON.parse(
          (await this.redis.get(this.veoOperationKey(organizationId, name))) ||
            '{}',
        ) || {};
    } catch {
      note = {};
    }
    const model =
      note.model ||
      hints?.model ||
      veoModelFromOperation(name) ||
      DEFAULT_VEO_MODEL;
    const operation =
      note.operationType || hints?.operationType || STUDIO_OPS.aiVideo;
    // Unknown length (the note expired): bill the longest clip, never too little.
    const noteMode: VeoMode = isVeoMode(note.mode) ? note.mode : 'text';
    const seconds = veoModeSeconds(noteMode, snapVeoSeconds(Number(note.seconds ?? hints?.seconds ?? 8)));
    const latencyMs = note.startedAt
      ? Math.max(0, Date.now() - note.startedAt)
      : 0;

    const response = await this.geminiFetchWithRetry(
      `Veo clip status (${model})`,
      () =>
        fetch(`https://generativelanguage.googleapis.com/v1beta/${name}`, {
          headers: { 'x-goog-api-key': apiKey },
          signal: AbortSignal.timeout(30000),
        }),
      2,
    );
    const data = await response.json();
    if (data?.done !== true) return { done: false };

    const fail = async (message: string) => {
      // One failure row per operation, however often the job polls again.
      const first = await this.redis
        .setIfNotExists(
          this.veoOperationKey(organizationId, name, ':failed'),
          '1',
          VEO_OP_TTL_SECONDS,
        )
        .catch(() => true);
      if (first) {
        await this.logFailure(
          organizationId,
          operation,
          'gemini',
          model,
          new Error(message),
          latencyMs,
          {
            media: true,
            seconds,
          },
        );
      }
      return { done: true, error: message };
    };

    if (data?.error) {
      return fail(
        String(data.error?.message || 'Veo could not make the clip').slice(
          0,
          300,
        ),
      );
    }
    const result =
      data?.response?.generateVideoResponse || data?.response || {};
    const sample = (result?.generatedSamples ||
      result?.generatedVideos ||
      [])[0];
    const uri = String(sample?.video?.uri || '');
    if (!uri) {
      const reasons = Array.isArray(result?.raiMediaFilteredReasons)
        ? result.raiMediaFilteredReasons.join(' ')
        : '';
      return fail(
        (reasons
          ? `Veo refused this clip (${reasons})`
          : 'Veo finished without a clip'
        ).slice(0, 300),
      );
    }
    // The key goes only to Google over https, also when the download link redirects.
    const isGoogleHost = (link: string): boolean => {
      try {
        const url = new URL(link);
        return (
          url.protocol === 'https:' &&
          (url.hostname === 'googleapis.com' ||
            url.hostname.endsWith('.googleapis.com'))
        );
      } catch {
        return false;
      }
    };
    if (!isGoogleHost(uri))
      return fail('Veo returned a clip link that is not on Google');
    let target = uri;
    let download: Response | null = null;
    for (let hop = 0; hop < 4 && !download; hop += 1) {
      if (!/^https:\/\//i.test(target))
        throw new Error('Veo clip download was sent to an unsafe link');
      const res = await fetch(target, {
        headers: isGoogleHost(target) ? { 'x-goog-api-key': apiKey } : {},
        redirect: 'manual',
        signal: AbortSignal.timeout(120000),
      });
      const location =
        res.status >= 300 && res.status < 400
          ? res.headers.get('location')
          : null;
      if (location) target = new URL(location, target).toString();
      else download = res;
    }
    // A failed download is retried by the next poll: the clip stays on Google for a while.
    if (!download?.ok)
      throw new Error(
        `Veo clip download failed: ${download?.status ?? 'too many redirects'}`,
      );
    const declared = Number(download.headers.get('content-length') || 0);
    if (declared > VEO_MAX_CLIP_BYTES)
      return fail('The Veo clip is too large to load');
    const video = Buffer.from(await download.arrayBuffer());
    if (!video.length) throw new Error('The Veo clip came back empty');
    if (video.length > VEO_MAX_CLIP_BYTES)
      return fail('The Veo clip is too large to load');

    const costUsd = await this.veoClipCostUsd(seconds, model, noteMode);
    // Log the cost once, even when two workers poll the same finished operation.
    const firstLog = await this.redis
      .setIfNotExists(
        this.veoOperationKey(organizationId, name, ':logged'),
        '1',
        7 * VEO_OP_TTL_SECONDS,
      )
      .catch(() => true);
    if (firstLog) {
      await this.logUsage(
        organizationId,
        operation,
        { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        latencyMs,
        'gemini',
        model,
        undefined,
        undefined,
        costUsd,
        undefined,
        { media: true, seconds, operationName: name, bytes: video.length },
      );
    }
    const mime = (
      download.headers.get('content-type') ||
      sample?.video?.mimeType ||
      'video/mp4'
    ).split(';')[0];
    return {
      done: true,
      video,
      mime: /^video\//.test(mime) ? mime : 'video/mp4',
      costUsd,
      ...(isVeoVideoUri(uri) ? { videoUri: uri } : {}),
    };
  }

  /**
   * Transcribers often label whoever speaks first "Agent" — on an outgoing call that is the customer
   * saying hello, so every turn ends up swapped. A short text-only check reads the content and swaps
   * the labels back when the business's person was labelled Customer. Any failure keeps the transcript.
   */
  private async fixSpeakerRoles<T extends { text: string }>(
    organizationId: string,
    res: T,
    businessName?: string | null,
  ): Promise<T> {
    if (!res?.text || !hasAgentCustomerTurns(res.text)) return res;
    try {
      const check = await this.generateStructured<{
        businessSpeakerLabel?: string;
      }>(
        organizationId,
        'transcript_speaker_roles',
        speakerRoleCheckPrompt(res.text, businessName),
        SPEAKER_ROLE_CHECK_SCHEMA,
        'You check speaker labels in sales call transcripts. Judge by what each person says, never by who speaks first.',
        'low',
      );
      if (check?.businessSpeakerLabel === 'Customer') {
        return { ...res, text: swapSpeakerLabels(res.text) };
      }
    } catch (err: any) {
      this.logger.warn(
        `transcript speaker role check failed: ${err?.message || err}`,
      );
    }
    return res;
  }

  private parseGeminiRetryDelayMs(errText: string, attempt: number): number {
    const quoted = errText.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
    if (quoted) {
      return Math.min(Math.ceil(Number(quoted[1]) * 1000) + 400, 60_000);
    }
    return Math.min(2 ** attempt * 1000 + Math.random() * 1000, 8_000);
  }

  private isGeminiNonRetryable(errText: string): boolean {
    return /prepayment credits are depleted/i.test(errText);
  }

  /** Same consecutive retry as Gemini chat: 429/5xx up to 4 times. */
  /** geminiFetchWithRetry for a paid request: a timed-out / aborted fetch is logged with an estimated cost. */
  /**
   * Model fallback (2026-11-18): `doFetch` gets the model to call. When Google says that model is
   * gone (retired / unknown for this key), the next model of the same kind is tried
   * (gemini-model-fallback.util). `this.answeredBy(response, model)` tells which model answered.
   * `models` replaces the default chain (a Studio pick: the picked model first).
   */
  private async geminiPaidFetch(
    timeoutLog: {
      organizationId: string;
      operationType: string;
      model: string;
      estimate: TimedOutEstimate;
      /** The Gemini key of the call: lets the key's model list drop dead models before calling. */
      apiKey?: string | null;
      models?: string[];
    },
    label: string,
    doFetch: (model: string) => Promise<Response>,
    maxRetries = 4,
  ): Promise<Response> {
    const listed = timeoutLog.apiKey ? await geminiModelRegistry.listed(timeoutLog.apiKey) : null;
    const chain = timeoutLog.models?.length
      ? [...new Set(timeoutLog.models.flatMap((m) => geminiModelChain(m, { listed })))]
      : geminiModelChain(timeoutLog.model, { listed });
    const { value, model } = await runWithGeminiModelFallback(
      chain,
      (m) =>
        this.geminiFetchWithRetry(
          label.replace(timeoutLog.model, m),
          () => doFetch(m),
          maxRetries,
          { ...timeoutLog, model: m },
        ),
      { label: `${timeoutLog.operationType} ${label}` },
    );
    this.geminiAnsweredBy.set(value, model);
    return value;
  }

  /** Response → the Gemini model that gave it (after a fallback it differs from the wanted one). */
  private readonly geminiAnsweredBy = new WeakMap<Response, string>();

  private answeredBy(response: Response, wanted: string): string {
    return this.geminiAnsweredBy.get(response) || wanted;
  }

  private async geminiFetchWithRetry(
    label: string,
    doFetch: () => Promise<Response>,
    maxRetries = 4,
    /** A paid request: when its fetch times out / aborts, log an estimated Leadhood-paid row. */
    timeoutLog?: { organizationId: string; operationType: string; model: string; estimate: TimedOutEstimate },
  ): Promise<Response> {
    let attempt = 0;
    while (attempt <= maxRetries) {
      const sentAt = Date.now();
      let response: Response;
      try {
        response = await doFetch();
      } catch (error) {
        if (timeoutLog && isTimeoutLikeError(error)) {
          await this.logTimedOut(
            timeoutLog.organizationId,
            timeoutLog.operationType,
            'gemini',
            timeoutLog.model,
            error,
            Date.now() - sentAt,
            timeoutLog.estimate,
            { label },
          );
        }
        throw error;
      }
      if (response.ok) return response;

      const errText = await response.text();
      const retryable =
        !this.isGeminiNonRetryable(errText) &&
        (response.status === 429 ||
          response.status === 503 ||
          response.status >= 500);
      if (!retryable || attempt >= maxRetries) {
        throw new Error(`${label} failed: ${response.status} ${errText}`);
      }

      attempt += 1;
      const delay = this.parseGeminiRetryDelayMs(errText, attempt);
      this.logger.warn(
        `[${label}] ${response.status} — retry in ${Math.round(delay)}ms (attempt ${attempt}/${maxRetries})`,
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    throw new Error(`${label} failed after retries`);
  }

  private isDedicatedGeminiTranscribeModel(model: string): boolean {
    return /transcribe/i.test(model);
  }

  private extractGeminiTranscriptText(data: any): string {
    const parts = data?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      const joined = parts
        .map((part: any) => (typeof part?.text === 'string' ? part.text : ''))
        .join('\n')
        .trim();
      if (joined) return joined;
    }
    if (typeof data?.output_text === 'string' && data.output_text.trim()) {
      return data.output_text.trim();
    }
    if (Array.isArray(data?.outputs)) {
      const fromOutputs = data.outputs
        .flatMap((item: any) => {
          if (typeof item?.text === 'string') return [item.text];
          if (typeof item?.content === 'string') return [item.content];
          if (Array.isArray(item?.content)) {
            return item.content.map((part: any) =>
              typeof part?.text === 'string' ? part.text : '',
            );
          }
          return [];
        })
        .join('\n')
        .trim();
      if (fromOutputs) return fromOutputs;
    }
    if (Array.isArray(data?.steps)) {
      const fromSteps = data.steps
        .filter(
          (step: any) =>
            step?.type === 'model_output' || Array.isArray(step?.content),
        )
        .flatMap((step: any) => {
          if (typeof step?.text === 'string') return [step.text];
          if (!Array.isArray(step?.content)) return [];
          return step.content.map((part: any) =>
            typeof part?.text === 'string' ? part.text : '',
          );
        })
        .join('\n')
        .trim();
      if (fromSteps) return fromSteps;
    }
    return '';
  }

  /** Interactions API — primary path for every Gemini transcription model. */
  private async transcribeWithGeminiInteractions(
    apiKey: string,
    model: string,
    mimeType: string,
    audio: Buffer,
    fileUri: string | null,
    options?: {
      language?: string;
      prompt?: string;
      businessName?: string | null;
    },
  ): Promise<{ text: string; data: any }> {
    const dedicated = this.isDedicatedGeminiTranscribeModel(model);
    const prompt = transcriptionPrompt({
      extra: options?.prompt,
      businessName: options?.businessName,
    });

    const audioInput = fileUri
      ? { type: 'audio', uri: fileUri, mime_type: mimeType }
      : {
          type: 'audio',
          data: audio.toString('base64'),
          mime_type: mimeType,
        };
    const input = dedicated
      ? [audioInput]
      : [audioInput, { type: 'text', text: prompt }];

    const response = await this.geminiFetchWithRetry(
      `Gemini interactions transcription (${model})`,
      () =>
        fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            model,
            input,
            generation_config: {
              transcription_config: {
                language_codes: options?.language
                  ? [options.language]
                  : ['hi-IN', 'en-IN'],
                mode: { type: 'verbatim', diarization_mode: 'speaker' },
              },
            },
          }),
        }),
    );
    const data = await response.json();
    return { text: this.extractGeminiTranscriptText(data), data };
  }

  /**
   * Transcribe audio via Gemini Interactions API for every model, then
   * fall back to generateContent if Interactions returns empty.
   */
  private async transcribeWithGemini(
    organizationId: string,
    apiKey: string,
    model: string,
    audio: Buffer,
    mimeType: string,
    options?: {
      language?: string;
      prompt?: string;
      businessName?: string | null;
    },
  ): Promise<{ text: string; provider: string; model: string }> {
    const started = Date.now();
    const dedicated = this.isDedicatedGeminiTranscribeModel(model);
    const prompt = transcriptionPrompt({
      extra: options?.prompt,
      businessName: options?.businessName,
    });

    const maxInlineBytes = 20 * 1024 * 1024; // 20 MB inline limit
    let fileUri: string | null = null;
    let remoteFileName: string | null = null;

    try {
      const audioPart =
        audio.length > maxInlineBytes
          ? { fileData: { fileUri: '', mimeType } }
          : {
              inlineData: {
                mimeType,
                data: audio.toString('base64'),
              },
            };

      if (audio.length > maxInlineBytes) {
        const uploadUrl = `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`;
        const uploadRes = await this.geminiFetchWithRetry(
          'Gemini Files API upload',
          () =>
            fetch(uploadUrl, {
              method: 'POST',
              headers: {
                'X-Goog-Upload-Command': 'start, upload, finalize',
                'X-Goog-Upload-Header-Content-Length': String(audio.length),
                'X-Goog-Upload-Header-Content-Type': mimeType,
                'Content-Type': mimeType,
              },
              body: audio as any,
            }),
        );

        const uploadData = await uploadRes.json();
        fileUri = uploadData?.file?.uri;
        remoteFileName = uploadData?.file?.name;

        if (!fileUri) {
          throw new Error('Gemini Files API did not return a valid file URI');
        }
        (audioPart as any).fileData.fileUri = fileUri;
      }

      const contentsParts = dedicated
        ? [audioPart]
        : [audioPart, { text: prompt }];

      let text = '';
      let data: any = null;
      // Answers Gemini billed but that held no transcript (logged at cost, never charged).
      const emptyAnswers: any[] = [];

      try {
        const interaction = await this.transcribeWithGeminiInteractions(
          apiKey,
          model,
          mimeType,
          audio,
          fileUri,
          options,
        );
        text = interaction.text;
        data = interaction.data;
        if (!text && data) emptyAnswers.push(data);
      } catch (err: any) {
        this.logger.warn(
          `Gemini interactions transcription failed (${model}): ${err?.message || err}`,
        );
      }

      if (!text) {
        const generateUrl = (m: string) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`;
        const generateBody = JSON.stringify({
          contents: [{ parts: contentsParts }],
          generationConfig: dedicated
            ? {
                audioTranscriptionConfig: {
                  languageCodes: options?.language
                    ? [options.language]
                    : ['hi-IN', 'en-IN'],
                  diarization: true,
                  mode: 'VERBATIM',
                },
              }
            : {},
        });

        const emptyAttempts = 2;
        for (
          let emptyAttempt = 0;
          emptyAttempt < emptyAttempts;
          emptyAttempt++
        ) {
          const response = await this.geminiPaidFetch({ organizationId, apiKey, operationType: 'transcription', model, estimate: { promptChars: 600, mediaParts: audioMediaParts(audio.length) } }, 
            `Gemini transcription (${model})`,
            (model) =>
              fetch(generateUrl(model), {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-goog-api-key': apiKey,
                },
                body: generateBody,
              }),
          );
          model = this.answeredBy(response, model);

          data = await response.json();
          text = this.extractGeminiTranscriptText(data);
          if (text) break;
          emptyAnswers.push(data);

          if (emptyAttempt < emptyAttempts - 1) {
            this.logger.warn(
              `Gemini transcription empty (${model}) — retry ${emptyAttempt + 1}/${emptyAttempts - 1}`,
            );
            await new Promise((resolve) => setTimeout(resolve, 1500));
          }
        }
      }

      for (const empty of emptyAnswers) {
        const err = Object.assign(new Error('Gemini transcription returned no text'), {
          code: 'AI_EMPTY_RESPONSE',
          usage: readGeminiUsage(empty, { audioIsInput: true }),
        });
        await this.logFailure(organizationId, 'transcription', 'gemini', model, err, 0, { emptyResponse: true });
      }

      if (!text) {
        const finish =
          data?.candidates?.[0]?.finishReason || data?.status || 'unknown';
        throw new Error(
          `Gemini transcription returned empty response (finishReason=${finish})`,
        );
      }

      // Audio input has its own (higher) rate and thinking tokens are output: both were missed
      // when only promptTokenCount / candidatesTokenCount were read.
      await this.logUsage(
        organizationId,
        'transcription',
        readGeminiUsage(data, { audioIsInput: true }),
        Date.now() - started,
        'gemini',
        model,
      );

      return { text, provider: 'gemini', model };
    } finally {
      // Clean up remote file if uploaded to Gemini Files API
      if (remoteFileName) {
        fetch(
          `https://generativelanguage.googleapis.com/v1beta/${remoteFileName}?key=${apiKey}`,
          { method: 'DELETE' },
        ).catch((err) => {
          this.logger.warn(
            `Failed to delete temporary Gemini file ${remoteFileName}: ${err}`,
          );
        });
      }
    }
  }

  /**
   * Transcribe audio using OpenAI Whisper or Groq Whisper.
   */
  private async transcribeWithWhisper(
    organizationId: string,
    ai: any,
    audio: Buffer,
    fileName: string,
    mimeType: string,
    configuredModel?: string,
    options?: {
      language?: string;
      prompt?: string;
      businessName?: string | null;
    },
  ): Promise<{ text: string; provider: string; model: string }> {
    const maxBytes = 25 * 1024 * 1024;
    if (audio.length > maxBytes) {
      throw new Error('Recording exceeds 25 MB Whisper transcription limit');
    }

    const providerType = String(ai.provider || 'openai').toLowerCase();
    let apiKey: string | undefined;
    let baseUrl = 'https://api.openai.com/v1';
    let model = configuredModel || 'whisper-1';
    let providerLabel = 'openai';

    const useGroq = (key?: string) => {
      baseUrl = 'https://api.groq.com/openai/v1';
      model = configuredModel || 'whisper-large-v3';
      providerLabel = 'groq';
      if (key) apiKey = key;
    };

    // Whisper only works on OpenAI / Groq — ignore chat-only providers (Anthropic, etc.).
    if (
      (providerType === 'groq' ||
        configuredModel?.includes('whisper-large') ||
        configuredModel?.includes('distil-whisper')) &&
      ai.apiKey
    ) {
      useGroq(ai.apiKey);
    } else if (providerType === 'openai' && ai.apiKey) {
      apiKey = ai.apiKey;
    } else if (
      String(ai.fallbackProvider || '').toLowerCase() === 'groq' &&
      ai.fallbackApiKey
    ) {
      useGroq(ai.fallbackApiKey);
    } else if (
      String(ai.fallbackProvider || '').toLowerCase() === 'openai' &&
      ai.fallbackApiKey
    ) {
      apiKey = ai.fallbackApiKey;
      providerLabel = 'openai';
    }

    if (!apiKey && process.env.GROQ_API_KEY) {
      useGroq(process.env.GROQ_API_KEY);
    }
    if (!apiKey && process.env.OPENAI_API_KEY) {
      apiKey = process.env.OPENAI_API_KEY;
      baseUrl = 'https://api.openai.com/v1';
      model = configuredModel || 'whisper-1';
      providerLabel = 'openai';
    }

    // Last resort: org key even if provider isn't openai/groq (may still be an OpenAI-compatible key).
    if (
      !apiKey &&
      ai.apiKey &&
      (providerType === 'openai' || providerType === 'groq')
    ) {
      apiKey = ai.apiKey;
    }

    if (!apiKey) {
      throw new Error(
        'Call transcription needs an OpenAI or Groq API key in AI settings (or OPENAI_API_KEY / GROQ_API_KEY on the server)',
      );
    }

    const form = new FormData();
    const blob = new Blob([new Uint8Array(audio)], {
      type: mimeType || 'application/octet-stream',
    });
    form.append('file', blob, fileName || 'recording.m4a');
    form.append('model', model);
    // Whisper models bill by audio length: verbose_json reports it (duration, seconds).
    // gpt-4o-*-transcribe take json only and report token usage instead.
    form.append('response_format', /whisper/i.test(model) ? 'verbose_json' : 'json');
    if (options?.language?.trim()) {
      form.append('language', options.language.trim());
    }
    if (options?.prompt?.trim()) {
      form.append('prompt', options.prompt.trim().slice(0, 1000));
    }

    const started = Date.now();
    const response = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form as any,
    });

    if (!response.ok) {
      const errText = await response.text();
      this.logger.error(
        `Transcription failed (${providerLabel}/${model}): ${errText}`,
      );
      throw new Error(`Transcription failed: ${response.status} ${errText}`);
    }

    const data = (await response.json()) as { text?: string; duration?: number; usage?: any };
    const text = (data.text || '').trim();
    // Billed by audio length (it was logged at $0 before 2026-11-12). The server's duration, else
    // the length from the file size at a low bitrate (errs towards more seconds).
    const reportedSeconds = Number(data.duration);
    const seconds =
      Number.isFinite(reportedSeconds) && reportedSeconds > 0
        ? reportedSeconds
        : Number(data.usage?.seconds) > 0
          ? Number(data.usage.seconds)
          : estimateAudioSeconds(audio.length);
    const costUsd = speechToTextCostUsd(providerLabel, model, seconds);
    if (!text) {
      await this.logFailure(
        organizationId,
        'transcription',
        providerLabel,
        model,
        new Error('Transcription returned empty text'),
        Date.now() - started,
        { audioSeconds: seconds, costUsdNotCharged: costUsd },
      );
      throw new Error('Transcription returned empty text');
    }

    await this.logUsage(
      organizationId,
      'transcription',
      {
        promptTokens: Number(data.usage?.input_tokens) || 0,
        completionTokens: Number(data.usage?.output_tokens) || 0,
        totalTokens: (Number(data.usage?.input_tokens) || 0) + (Number(data.usage?.output_tokens) || 0),
      },
      Date.now() - started,
      providerLabel,
      model,
      undefined,
      undefined,
      costUsd,
      undefined,
      { audioSeconds: Math.round(seconds * 10) / 10, secondsEstimated: !(reportedSeconds > 0) && !(Number(data.usage?.seconds) > 0) },
    );

    return { text, provider: providerLabel, model };
  }
}
