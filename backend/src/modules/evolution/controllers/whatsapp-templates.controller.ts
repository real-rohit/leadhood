import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
  forwardRef,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { isAgent } from '../../../core/auth/rbac/scope.util.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { WhatsappTemplatesService } from '../services/whatsapp-templates.service.js';
import { WhatsappTemplateSendService } from '../services/whatsapp-template-send.service.js';
import { WHATSAPP_TEMPLATE_PURPOSES } from '../utils/whatsapp-template.util.js';
import { META_TEMPLATE_LANGUAGES } from '../utils/meta-cloud-template.util.js';

function assertSameOrg(req: any, organizationId: string) {
  if (req.user?.organizationId !== organizationId) {
    throw new ForbiddenException('Unauthorized');
  }
}

/** Creating / changing templates is admin work (Meta review, cost). Agents only send. */
function assertCanManageTemplates(req: any, organizationId: string) {
  assertSameOrg(req, organizationId);
  if (isAgent(req.user?.role)) {
    throw new ForbiddenException('Only admins can manage WhatsApp templates');
  }
}

/** Official WhatsApp (DoubleTick) templates: approval, follow-up settings, inbox send. */
@Controller('organizations/:organizationId/whatsapp-templates')
@UseGuards(JwtAuthGuard)
export class WhatsappTemplatesController {
  constructor(
    private readonly templates: WhatsappTemplatesService,
    private readonly sender: WhatsappTemplateSendService,
    @Inject(forwardRef(() => InboxService))
    private readonly inbox: InboxService,
  ) {}

  /** Purposes, variable sources and DoubleTick numbers for the template screens. */
  @Get('options')
  async options(@Param('organizationId') organizationId: string, @Request() req: any) {
    assertSameOrg(req, organizationId);
    const fallback = await this.templates.getProductFallback(organizationId);
    return {
      purposes: WHATSAPP_TEMPLATE_PURPOSES,
      variableSources: await this.templates.variableSourcesFor(organizationId),
      productFallback: fallback.productFallback,
      productFallbackCustom: fallback.custom,
      productFallbackSource: fallback.source,
      instances: await this.templates.listTemplateInstances(organizationId),
      languages: META_TEMPLATE_LANGUAGES,
    };
  }

  /** Org-wide product written when a lead has no product; empty → top product category. */
  @Patch('settings/product-fallback')
  async setProductFallback(
    @Param('organizationId') organizationId: string,
    @Body('productFallback') productFallback: string | null,
    @Request() req: any,
  ) {
    assertCanManageTemplates(req, organizationId);
    return this.templates.setProductFallback(organizationId, productFallback);
  }

  @Get()
  async list(
    @Param('organizationId') organizationId: string,
    @Query('instanceId') instanceId: string | undefined,
    @Query('status') status: string | undefined,
    @Query('purpose') purpose: string | undefined,
    @Request() req: any,
  ) {
    assertSameOrg(req, organizationId);
    return { templates: await this.templates.list(organizationId, { instanceId, status, purpose }) };
  }

  @Post('sync')
  async sync(
    @Param('organizationId') organizationId: string,
    @Body('instanceId') instanceId: string,
    @Request() req: any,
  ) {
    assertCanManageTemplates(req, organizationId);
    return this.templates.sync(organizationId, instanceId);
  }

  @Post()
  async create(@Param('organizationId') organizationId: string, @Body() body: any, @Request() req: any) {
    assertCanManageTemplates(req, organizationId);
    return this.templates.create(organizationId, req.user?.id || null, body?.instanceId, {
      name: body?.name,
      language: body?.language || 'en',
      category: body?.category,
      bodyText: body?.bodyText,
      bodyExamples: body?.bodyExamples,
      headerFormat: body?.headerFormat,
      headerText: body?.headerText,
      headerMediaUrl: body?.headerMediaUrl,
      footerText: body?.footerText,
      buttons: body?.buttons,
      allowCategoryUpdate: body?.allowCategoryUpdate,
      purpose: body?.purpose,
      variableMap: body?.variableMap,
      autoFollowup: body?.autoFollowup,
    });
  }

  /** Resubmit changed content to Meta (status goes back to PENDING). */
  @Patch(':id')
  async edit(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    assertCanManageTemplates(req, organizationId);
    return this.templates.edit(organizationId, id, {
      category: body?.category,
      bodyText: body?.bodyText,
      bodyExamples: body?.bodyExamples,
      headerFormat: body?.headerFormat,
      headerText: body?.headerText,
      headerMediaUrl: body?.headerMediaUrl,
      footerText: body?.footerText,
      buttons: body?.buttons,
      allowCategoryUpdate: body?.allowCategoryUpdate,
      purpose: body?.purpose,
      variableMap: body?.variableMap,
      autoFollowup: body?.autoFollowup,
    });
  }

  /** CRM-only settings: purpose, variable mapping, auto follow-up, header media link. */
  @Patch(':id/settings')
  async updateSettings(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body() body: any,
    @Request() req: any,
  ) {
    assertCanManageTemplates(req, organizationId);
    return this.templates.updateSettings(organizationId, id, {
      purpose: body?.purpose,
      variableMap: body?.variableMap,
      autoFollowup: body?.autoFollowup,
      headerMediaUrl: body?.headerMediaUrl,
    });
  }

  @Delete(':id')
  async remove(@Param('organizationId') organizationId: string, @Param('id') id: string, @Request() req: any) {
    assertCanManageTemplates(req, organizationId);
    return this.templates.remove(organizationId, id);
  }

  /** Inbox picker: window status + approved templates with the text this customer would get. */
  @Get('conversations/:conversationId')
  async forConversation(
    @Param('organizationId') organizationId: string,
    @Param('conversationId') conversationId: string,
    @Request() req: any,
  ) {
    assertSameOrg(req, organizationId);
    await this.inbox.assertCanAccessConversation(organizationId, conversationId, {
      userId: req.user?.id,
      role: req.user?.role,
    });
    const [window, instance] = await Promise.all([
      this.sender.windowStatus(organizationId, conversationId),
      this.sender.doubletickInstanceForConversation(organizationId, conversationId),
    ]);
    const approved = await this.templates.list(organizationId, {
      status: 'APPROVED',
      ...(instance ? { instanceId: instance.id } : {}),
    });
    const templates = await Promise.all(
      approved.map(async (t) => ({
        ...t,
        preview: await this.sender.preview(organizationId, conversationId, t),
      })),
    );
    return { window, instanceId: instance?.id || null, templates };
  }

  @Post(':id/send')
  async send(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body('conversationId') conversationId: string,
    @Body('values') values: Record<string, string> | undefined,
    @Request() req: any,
  ) {
    assertSameOrg(req, organizationId);
    return this.sender.send({
      organizationId,
      userId: req.user?.id,
      conversationId,
      templateId: id,
      values,
      scope: { userId: req.user?.id, role: req.user?.role },
    });
  }
}
