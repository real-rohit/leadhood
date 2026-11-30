import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { BuyLeadService } from '../indiamart/buylead.service.js';
import {
  ApplyCoachDto,
  BuyLeadRoiQueryDto,
  UndoTuneDto,
  ApproveBuyLeadsDto,
  PauseBuyLeadDto,
  ProposeBuyLeadAutopilotDto,
  BuyLeadDecisionQueryDto,
  BuyLeadResultDto,
  EvaluateBuyLeadsDto,
  ReserveBuyLeadDto,
  UpdateBuyLeadSettingsDto,
} from '../indiamart/dto/buylead.dto.js';
import { MCP_BUYLEAD_TOOLS } from './mcp-buylead.tools.js';
import { validateMcpDto } from './mcp-upload.schemas.js';
import type { McpActor } from './mcp-tool.util.js';
import { CAPTURE_CLIENT_TYPE } from './mcp.constants.js';

const NAMES = new Set(MCP_BUYLEAD_TOOLS.map((t) => t.name));

/** IndiaMART BuyLead buying over MCP: same service, same MANAGE_LEADS rule as /indiamart/buyleads. */
@Injectable()
export class McpBuyLeadExecutor {
  constructor(private readonly buyleads: BuyLeadService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  /**
   * POST /api/mcp/capture/buylead-approval: a person pressed Buy in the Leadhood Capture confirm
   * window. Not an MCP tool, and refused for every connection except the extension's own sign-in,
   * so no AI can make a Buy press.
   */
  async issueApproval(actor: McpActor, key: unknown) {
    if (actor.clientType !== CAPTURE_CLIENT_TYPE) {
      throw new ForbiddenException(
        'Only the Leadhood Capture extension can confirm a Buy press.',
      );
    }
    this.assertCanManage(actor);
    if (typeof key !== 'string' || !key || key.length > 200) {
      throw new BadRequestException('key is required');
    }
    return this.buyleads.issueApproval(
      actor.organizationId,
      { userId: actor.userId, role: actor.role },
      key,
    );
  }

  private assertCanManage(actor: McpActor) {
    if (
      actor.role !== 'owner' &&
      actor.role !== 'super_admin' &&
      !hasEffectivePermission(
        actor.role,
        actor.grantedPermissions,
        Permission.MANAGE_LEADS,
      )
    ) {
      throw new ForbiddenException(
        `Your role (${actor.role}) cannot do this in Leadhood either`,
      );
    }
  }

  async dispatch(
    actor: McpActor,
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const org = actor.organizationId;
    this.assertCanManage(actor);
    const who = { userId: actor.userId, role: actor.role };
    switch (name) {
      case 'get_buylead_settings':
        return this.buyleads.getSettings(org);
      case 'update_buylead_settings':
        return this.buyleads.updateSettings(
          org,
          who,
          await validateMcpDto(UpdateBuyLeadSettingsDto, args),
        );
      case 'evaluate_buyleads':
        return this.buyleads.evaluate(
          org,
          await validateMcpDto(EvaluateBuyLeadsDto, args),
        );
      case 'reserve_buylead_purchase':
        return this.buyleads.reserve(
          org,
          who,
          await validateMcpDto(ReserveBuyLeadDto, args),
        );
      case 'record_buylead_purchase':
        return this.buyleads.recordResult(
          org,
          await validateMcpDto(BuyLeadResultDto, args),
        );
      case 'list_buylead_decisions':
        return this.buyleads.listDecisions(
          org,
          await validateMcpDto(BuyLeadDecisionQueryDto, args),
        );
      case 'list_buylead_queue':
        return this.buyleads.queue(org);
      case 'approve_buylead_picks':
        return this.buyleads.approve(
          org,
          who,
          await validateMcpDto(ApproveBuyLeadsDto, args),
        );
      case 'propose_buylead_autopilot':
        return this.buyleads.propose(
          org,
          who,
          await validateMcpDto(ProposeBuyLeadAutopilotDto, args),
        );
      case 'pause_buylead_autopilot':
        return this.buyleads.pause(
          org,
          await validateMcpDto(PauseBuyLeadDto, args),
        );
      case 'resume_buylead_autopilot':
        return this.buyleads.resume(org, who);
      case 'get_buylead_roi':
        return this.buyleads.roi(
          org,
          await validateMcpDto(BuyLeadRoiQueryDto, args),
        );
      case 'get_buylead_rule_suggestions':
        return this.buyleads.coach(org);
      case 'apply_buylead_rule_suggestions':
        return this.buyleads.applySuggestions(
          org,
          who,
          await validateMcpDto(ApplyCoachDto, args),
        );
      case 'undo_buylead_tuning':
        return this.buyleads.undoTune(
          org,
          who,
          await validateMcpDto(UndoTuneDto, args),
        );
      default:
        return { error: `Unhandled tool: ${name}` };
    }
  }
}
