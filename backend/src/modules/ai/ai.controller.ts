import {
  BadRequestException,
  Controller,
  Post,
  Body,
  Get,
  Put,
  UseGuards,
  Request,
  Query,
} from '@nestjs/common';
import { AiOperationsService } from './services/ai-operations.service.js';
import { AiCoreService } from './services/ai-core.service.js';
import { ContextBuilderService } from './services/context-builder.service.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { leadStages } from '../../core/database/schema/leads.js';
import { eq } from 'drizzle-orm';
import { TranscriptionBackfillService } from './services/transcription-backfill.service.js';
import { ReopenGuardSettingsDto } from './dto/reopen-guard-settings.dto.js';
import { RuleImprovementSettingsDto } from './dto/rule-improvement.dto.js';
import { SegmentClassificationSettingsDto } from './dto/segment-classification.dto.js';
import { cleanAiSettingsSave, publicAiSettings } from './utils/ai-model-settings.util.js';
import { BUDGET_SETTING_FIELDS, buildBudgetPatch } from './utils/ai-spend-cap.util.js';
import { buildSalesGuardPatch } from './utils/sales-guards.util.js';

@Controller('ai')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class AiController {
  constructor(
    private readonly aiOperations: AiOperationsService,
    private readonly aiCore: AiCoreService,
    private readonly contextBuilder: ContextBuilderService,
    private readonly db: DatabaseService,
    private readonly backfillService: TranscriptionBackfillService,
  ) {}

  @Post('intent')
  async classifyIntent(@Request() req: any, @Body() body: { text: string }) {
    const orgId = req.organizationId;
    return this.aiOperations.analyzeMessageContext(orgId, body.text);
  }

  @Post('extract')
  async extractEntities(@Request() req: any, @Body() body: { text: string }) {
    const orgId = req.organizationId;
    return this.aiOperations.extractEntities(orgId, body.text);
  }

  @Get('settings')
  async getSettings(@Request() req: any) {
    const orgId = req.organizationId;
    // API keys are write-only: the browser gets hasApiKey / apiKeyHint, never the key.
    const [settings, keyAccess] = await Promise.all([this.aiCore.getSettings(orgId), this.aiCore.keyAccess(orgId)]);
    const view = publicAiSettings(settings);
    // Leadhood's keys: say which providers are set up, never even a hint of the key.
    if (keyAccess.managedBy === 'platform') {
      for (const k of ['providerKeyStatus', 'mediaKeyStatus'] as const) {
        view[k] = Object.fromEntries(Object.entries(view[k] || {}).map(([p, v]: [string, any]) => [p, { saved: !!v?.saved, hint: null }])) as any;
      }
      view.apiKeyHint = null;
      view.fallbackApiKeyHint = null;
    }
    return { ...view, keyAccess };
  }

  /** Closed-deal reopen guard (on/off, word lists, Greeting Sender numbers). */
  @Get('settings/reopen-guard')
  async getReopenGuardSettings(@Request() req: any) {
    return this.aiCore.getReopenGuardSettings(req.organizationId);
  }

  @Put('settings/reopen-guard')
  async updateReopenGuardSettings(@Request() req: any, @Body() body: ReopenGuardSettingsDto) {
    return this.aiCore.updateReopenGuardSettings(req.organizationId, body);
  }

  /** Self-improving rules: always-on rule limit (maxCoreRules) + auto-approve limits (off by default). */
  @Get('settings/rule-improvement')
  async getRuleImprovementSettings(@Request() req: any) {
    return this.aiCore.getRuleImprovementSettings(req.organizationId);
  }

  @Put('settings/rule-improvement')
  async updateRuleImprovementSettings(@Request() req: any, @Body() body: RuleImprovementSettingsDto) {
    return this.aiCore.updateRuleImprovementSettings(req.organizationId, body);
  }

  @Get('settings/segment-classification')
  async getSegmentClassificationSettings(@Request() req: any) {
    return this.aiCore.getSegmentClassificationSettings(req.organizationId);
  }

  @Put('settings/segment-classification')
  async updateSegmentClassificationSettings(
    @Request() req: any,
    @Body() body: SegmentClassificationSettingsDto,
  ) {
    return this.aiCore.updateSegmentClassificationSettings(req.organizationId, body);
  }

  @Get('settings/spend-cap-status')
  async getSpendCapStatus(@Request() req: any) {
    const orgId = req.organizationId;
    return this.aiCore.getSpendCapStatus(orgId);
  }

  @Post('generate-goal-schema')
  async generateGoalSchema(
    @Request() req: any,
    @Body() body: { name: string; description: string },
  ) {
    const orgId = req.organizationId;

    // Fetch business context in parallel
    const [context, stages] = await Promise.all([
      this.contextBuilder.buildContext(orgId),
      this.db.db
        .select({ id: leadStages.id, name: leadStages.name })
        .from(leadStages)
        .where(eq(leadStages.organizationId, orgId)),
    ]);

    const businessCtx = [
      context.businessProfile.companyName
        ? `Company: ${context.businessProfile.companyName}`
        : '',
      context.businessProfile.industry
        ? `Industry: ${context.businessProfile.industry}`
        : '',
      context.businessProfile.description
        ? `About: ${context.businessProfile.description}`
        : '',
      context.businessProfile.targetAudience
        ? `Target Audience: ${context.businessProfile.targetAudience}`
        : '',
      stages.length
        ? `Lead Pipeline Stages: ${stages.map((s) => s.name).join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const prompt = `You are an AI assistant helping a Leadhood user build a workflow goal.

BUSINESS CONTEXT:
${businessCtx || 'No specific business context set.'}

USER'S GOAL DESCRIPTION: "${body.description}"
CURRENT GOAL NAME (may be empty): "${body.name || ''}"

Your task is to generate a complete JSON configuration for this Leadhood workflow goal.
Rules:
- Output ONLY raw JSON (do not wrap in markdown blocks).
- The JSON must have exactly this structure:
{
  "name": "<concise goal name, e.g. Collect Budget>",
  "description": "<clear 1-2 sentence description of what AI should do>",
  "extractionSchema": { 
    "type": "object", 
    "properties": { ... },
    "required": ["..."]
  }
}

Guidelines:
- Name: 2-4 words, concise (e.g. "Collect Customer Type", "Gather Project Budget")
- Description: 1-2 sentences describing what the AI should do/ask in this step.
- Use the business context to generate industry-relevant field names and realistic enum values.
- Choose field types smartly (do NOT force array everywhere):
  * Enum fields are STRICT by default (only listed values). Set "x-enumStrict": false for permissive (off-list allowed; Other + "{fieldKey}Other" companion).
  * Single fixed choice → "string" + "enum". Multiple closed catalog → "array" + items.enum.
  * Open multi-value → "array" + items string only (no enum).
  * Single free text → "string" without enum.
- If a field has a fixed set of single-choice options, add an "enum" array — this enables routing branches.
- Use the lead pipeline stages (if provided) as possible enum values for status/stage fields.
- Include a "required" array listing ONLY fields that MUST be collected for this goal to succeed.
- Do NOT put optional/nice-to-have fields in "required" (e.g. target price, follow-up date, import experience) — if too many fields are required, the AI will get stuck re-asking customers.
- Fields in "properties" but not in "required" are optional and will not block goal completion.
`;

    const response = await this.aiCore.generateText(
      orgId,
      'generate_goal_schema',
      prompt,
      undefined,
      false,
      'high',
      undefined,
      true,
    );
    try {
      return JSON.parse(response.text);
    } catch (e) {
      const cleaned = response.text
        .replace(/```json/g, '')
        .replace(/```/g, '')
        .trim();
      return JSON.parse(cleaned);
    }
  }

  @Post('models')
  async getAvailableModels(
    @Request() req: any,
    @Body() body: {
      provider: string;
      apiKey?: string;
      purpose?: 'chat' | 'transcription' | 'image';
      /** No key typed: list with the saved fallback key instead of the main one. */
      keySlot?: 'main' | 'fallback';
    },
  ) {
    const orgId = req.organizationId;
    let apiKey = body.apiKey?.trim() || undefined;
    if (!apiKey && body.keySlot === 'fallback') {
      apiKey = (await this.aiCore.getSettings(orgId))?.fallbackApiKey || undefined;
    }
    return this.aiCore.getAvailableModels(
      orgId,
      body.provider,
      apiKey,
      body.purpose === 'transcription' || body.purpose === 'image' ? body.purpose : 'chat',
    );
  }

  @Get('monitoring')
  @RequirePermissions(Permission.READ_ANALYTICS)
  async getMonitoringStats(
    @Request() req: any,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const orgId = req.organizationId;
    return this.aiCore.getMonitoringStats(orgId, startDate, endDate);
  }

  @Get('logs')
  async getLogs(
    @Request() req: any,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const orgId = req.organizationId;
    return this.aiCore.getUsageLogs(
      orgId,
      startDate,
      endDate,
      limit ? parseInt(limit, 10) : 100,
      offset ? parseInt(offset, 10) : 0,
      { includeBodies: true },
    );
  }

  @Put('settings')
  async saveSettings(@Request() req: any, @Body() body: any) {
    const orgId = req.organizationId;
    // An empty / masked key field keeps the saved key; the reply never carries keys.
    const clean = cleanAiSettingsSave(body);
    // Budget fields (R4) are validated the same way as over MCP; bad values are a 400.
    const budgetArgs: Record<string, unknown> = {};
    for (const f of BUDGET_SETTING_FIELDS) {
      if (f in clean) {
        budgetArgs[f] = clean[f];
        delete clean[f];
      }
    }
    let budgetPatch: Record<string, unknown> = {};
    let guardPatch: Record<string, unknown> = {};
    try {
      budgetPatch = Object.keys(budgetArgs).length
        ? buildBudgetPatch(budgetArgs, {
            creditsPerUsd: await this.aiCore.estimateCredits(1).catch(() => 0),
            current: await this.aiCore.getSettings(orgId),
          })
        : {};
      // R6 sales guard modes merge over the saved object (one guard at a time is fine).
      if ('salesGuards' in clean) {
        guardPatch = buildSalesGuardPatch(clean, await this.aiCore.getSettings(orgId)) || {};
        delete clean.salesGuards;
      }
    } catch (err: any) {
      throw new BadRequestException(err?.message || 'Invalid AI setting');
    }
    return publicAiSettings(await this.aiCore.updateSettings(orgId, { ...clean, ...budgetPatch, ...guardPatch }));
  }

  /**
   * Keys per provider, models per service and the other model fields — same rules as MCP
   * update_ai_model_settings: each new key is tested first, lists merge by key.
   */
  @Put('settings/models')
  async saveModelSettings(@Request() req: any, @Body() body: Record<string, unknown>) {
    const { saved, changed, keyChecks } = await this.aiCore.applyModelSettings(req.organizationId, body || {});
    return { changed, keyChecks, settings: publicAiSettings(saved) };
  }

  @Get('transcription/backfill/status')
  async getBackfillStatus(@Request() req: any) {
    const orgId = req.organizationId;
    return this.backfillService.getStatus(orgId);
  }

  @Post('transcription/backfill/start')
  async startBackfill(
    @Request() req: any,
    @Body() body: { type?: 'all' | 'calls' | 'chat'; limit?: number; delay?: number },
  ) {
    const orgId = req.organizationId;
    return this.backfillService.startBackfill(orgId, body);
  }

  @Post('transcription/backfill/cancel')
  async cancelBackfill(@Request() req: any) {
    const orgId = req.organizationId;
    return this.backfillService.cancelBackfill(orgId);
  }
}
