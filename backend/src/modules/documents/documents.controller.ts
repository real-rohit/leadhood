import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { safeOutboundSendAuditFromRequest } from '../inbox/utils/outbound-send-audit.util.js';
import { DocumentSettingsService } from './document-settings.service.js';
import { ProformaService } from './proforma.service.js';
import {
  AcceptProformaDto,
  AddPaymentDto,
  CreateDocumentTemplateDto,
  CreatePackingListDto,
  LinkPackingCustomerDto,
  CreateProformaDto,
  ImportHsnMasterDto,
  PackingImportDto,
  PublicAcceptDto,
  ReasonDto,
  SendProformaDto,
  SetHsnRateDto,
  UpdateDocumentSettingsDto,
  UpdateDocumentTemplateDto,
  UpdateProformaDto,
  UploadDocumentImageDto,
} from './dto/documents.dto.js';

/** Seller profile, PI templates, HSN list. Owner/admin edit; everyone who makes PIs can read. */
@Controller('documents')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class DocumentSettingsController {
  constructor(private readonly settings: DocumentSettingsService) {}

  @Get('settings')
  @RequirePermissions(Permission.MANAGE_LEADS)
  getSettings(@CurrentUser('organizationId') orgId: string) {
    return this.settings.getSettings(orgId);
  }

  @Put('settings')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  updateSettings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateDocumentSettingsDto,
  ) {
    return this.settings.updateSettings(orgId, userId ?? null, dto as any);
  }

  @Post('settings/image')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  uploadImage(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UploadDocumentImageDto,
  ) {
    return this.settings.uploadImage(orgId, userId ?? null, dto);
  }

  @Get('template-presets')
  @RequirePermissions(Permission.MANAGE_LEADS)
  presets() {
    return this.settings.presets();
  }

  @Get('templates')
  @RequirePermissions(Permission.MANAGE_LEADS)
  listTemplates(
    @CurrentUser('organizationId') orgId: string,
    @Query('kind') kind?: 'proforma' | 'packing_list',
    @Query('activeOnly') activeOnly?: string,
  ) {
    return this.settings.listTemplates(orgId, { kind, activeOnly: activeOnly === 'true' });
  }

  @Get('templates/:id')
  @RequirePermissions(Permission.MANAGE_LEADS)
  getTemplate(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.settings.getTemplate(orgId, id);
  }

  @Post('templates')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  createTemplate(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateDocumentTemplateDto,
  ) {
    return this.settings.createTemplate(orgId, userId ?? null, dto as any);
  }

  @Patch('templates/:id')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  updateTemplate(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDocumentTemplateDto,
  ) {
    return this.settings.updateTemplate(orgId, id, dto as any);
  }

  @Delete('templates/:id')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  deleteTemplate(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.settings.deleteTemplate(orgId, id);
  }

  @Get('chains')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  chains(@CurrentUser('organizationId') orgId: string) {
    return this.settings.listChains(orgId);
  }

  @Get('hsn/search')
  @RequirePermissions(Permission.MANAGE_LEADS)
  searchHsn(
    @CurrentUser('organizationId') orgId: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ) {
    return this.settings.searchHsn(orgId, q || '', Number(limit) || 20);
  }

  @Get('hsn/master-status')
  @RequirePermissions(Permission.MANAGE_LEADS)
  masterStatus() {
    return this.settings.masterStatus();
  }

  @Get('hsn/rates')
  @RequirePermissions(Permission.MANAGE_LEADS)
  rates(@CurrentUser('organizationId') orgId: string) {
    return this.settings.listHsnRates(orgId);
  }

  @Put('hsn/rates')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  setRate(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: SetHsnRateDto,
  ) {
    return this.settings.setHsnRate(orgId, userId ?? null, dto);
  }

  @Delete('hsn/rates/:id')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  deleteRate(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.settings.deleteHsnRate(orgId, id);
  }
}

/** Proforma invoices + packing lists. Agents work on leads they can see. */
@Controller('proformas')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class ProformasController {
  constructor(private readonly service: ProformaService) {}

  @Get()
  @RequirePermissions(Permission.MANAGE_LEADS)
  list(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('leadId') leadId?: string,
    @Query('status') status?: string,
    @Query('kind') kind?: 'proforma' | 'packing_list',
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('unlinked') unlinked?: string,
  ) {
    return this.service.list(orgId, { userId, role }, { leadId, status, kind, q, unlinked: unlinked === 'true', limit: Number(limit), offset: Number(offset) });
  }

  @Get('report')
  @RequirePermissions(Permission.MANAGE_LEADS)
  report(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.report(orgId, { userId, role }, from, to);
  }

  @Get('prefill')
  @RequirePermissions(Permission.MANAGE_LEADS)
  prefill(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('leadId', ParseUUIDPipe) leadId: string,
    @Query('templateId') templateId?: string,
  ) {
    return this.service.prefill(orgId, leadId, templateId || undefined, { userId, role });
  }

  @Post()
  @RequirePermissions(Permission.MANAGE_LEADS)
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateProformaDto,
  ) {
    return this.service.create(orgId, { userId, role }, dto as any);
  }

  @Post('format-preview')
  @RequirePermissions(Permission.MANAGE_LEADS)
  previewFormat(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: { kind?: string; name?: string; config?: Record<string, unknown> },
  ) {
    return this.service.previewFormat(orgId, dto as any);
  }

  @Post('packing-lists')
  @RequirePermissions(Permission.MANAGE_LEADS)
  createPacking(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreatePackingListDto,
  ) {
    return this.service.createPackingList(orgId, { userId, role }, dto as any);
  }

  @Get(':id')
  @RequirePermissions(Permission.MANAGE_LEADS)
  get(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(orgId, id, { userId, role });
  }

  @Patch(':id')
  @RequirePermissions(Permission.MANAGE_LEADS)
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProformaDto,
  ) {
    return this.service.update(orgId, id, { userId, role }, dto as any);
  }

  @Delete(':id')
  @RequirePermissions(Permission.MANAGE_LEADS)
  remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(orgId, id, { userId, role });
  }

  @Get(':id/preview')
  @RequirePermissions(Permission.MANAGE_LEADS)
  async preview(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return { html: await this.service.previewHtml(orgId, id, { userId, role }) };
  }

  @Get(':id/csv')
  @RequirePermissions(Permission.MANAGE_LEADS)
  async csv(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: FastifyReply,
  ) {
    const { csv, fileName } = await this.service.packingCsv(orgId, id, { userId, role });
    res.header('Content-Type', 'text/csv; charset=utf-8');
    res.header('Content-Disposition', `attachment; filename="${fileName}"`);
    res.header('Cache-Control', 'private, no-store');
    return res.send(csv);
  }

  @Get(':id/pdf')
  @RequirePermissions(Permission.MANAGE_LEADS)
  async pdf(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: FastifyReply,
  ) {
    return sendPdf(res, await this.service.pdfStream(orgId, id, { userId, role }));
  }

  @Post(':id/link-customer')
  @RequirePermissions(Permission.MANAGE_LEADS)
  linkCustomer(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkPackingCustomerDto,
  ) {
    return this.service.linkPackingCustomer(orgId, id, { userId, role }, dto);
  }

  @Post(':id/generate')
  @RequirePermissions(Permission.MANAGE_LEADS)
  generate(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.generate(orgId, id, { userId, role });
  }

  @Post(':id/approve')
  @RequirePermissions(Permission.MANAGE_LEADS)
  approve(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.approve(orgId, id, { userId, role });
  }

  @Post(':id/reject-approval')
  @RequirePermissions(Permission.MANAGE_LEADS)
  rejectApproval(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.rejectApproval(orgId, id, { userId, role }, dto.reason);
  }

  @Post(':id/send')
  @RequirePermissions(Permission.WRITE_INBOX)
  send(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendProformaDto,
    @Req() req: FastifyRequest,
  ) {
    return this.service.send(orgId, id, { userId, role }, dto, safeOutboundSendAuditFromRequest(req));
  }

  @Post(':id/mark-sent')
  @RequirePermissions(Permission.MANAGE_LEADS)
  markSent(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.markSent(orgId, id, { userId, role });
  }

  @Post(':id/accept')
  @RequirePermissions(Permission.MANAGE_LEADS)
  accept(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcceptProformaDto,
  ) {
    return this.service.accept(orgId, id, { userId, role }, dto);
  }

  @Post(':id/reject')
  @RequirePermissions(Permission.MANAGE_LEADS)
  reject(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.reject(orgId, id, { userId, role }, dto.reason);
  }

  @Post(':id/cancel')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  cancel(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.service.cancel(orgId, id, { userId, role }, dto.reason);
  }

  @Post(':id/revise')
  @RequirePermissions(Permission.MANAGE_LEADS)
  revise(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.revise(orgId, id, { userId, role });
  }

  @Get(':id/packing-source')
  @RequirePermissions(Permission.MANAGE_LEADS)
  packingSource(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('q') q?: string,
  ) {
    return this.service.packingSource(orgId, id, { userId, role }, q);
  }

  @Post(':id/packing-import')
  @RequirePermissions(Permission.MANAGE_LEADS)
  packingImport(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackingImportDto,
  ) {
    return this.service.importPackingRows(orgId, id, { userId, role }, dto.submissionIds);
  }

  @Post(':id/payments')
  @RequirePermissions(Permission.MANAGE_LEADS)
  addPayment(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddPaymentDto,
  ) {
    return this.service.addPayment(orgId, id, { userId, role }, dto);
  }

  @Delete(':id/payments/:paymentId')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  deletePayment(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.service.deletePayment(orgId, id, paymentId, { userId, role });
  }
}

async function sendPdf(
  res: FastifyReply,
  file: { stream?: NodeJS.ReadableStream; buffer?: Buffer; path?: string; fileName: string; contentLength?: number },
  inline = false,
) {
  res.header('Content-Type', 'application/pdf');
  res.header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${file.fileName}"`);
  res.header('Cache-Control', 'private, no-store');
  if (file.buffer) return res.send(file.buffer);
  if (file.stream) return res.send(file.stream);
  if (file.path) {
    const { createReadStream } = await import('fs');
    return res.send(createReadStream(file.path));
  }
  return res.status(404).send();
}

/** Buyer's link: view, download, accept. Token is the only key. */
@Controller('public/proformas')
export class PublicProformasController {
  constructor(private readonly service: ProformaService) {}

  @Get(':token')
  async view(@Param('token') token: string, @Res() res: FastifyReply) {
    const { row, status, html } = await this.service.publicView(token);
    const canAccept = row.kind === 'proforma' && (status === 'sent' || status === 'viewed');
    const bar = `<div id="vq-bar" style="position:sticky;top:0;background:#1d1d1b;color:#fff;padding:10px 14px;font:14px Helvetica,Arial,sans-serif;display:flex;gap:10px;align-items:center;flex-wrap:wrap;z-index:9">
<strong style="flex:1">${status === 'accepted' ? 'Accepted – thank you' : status === 'expired' ? 'This proforma invoice has expired' : status === 'rejected' ? 'Marked as not accepted' : 'Proforma invoice'}</strong>
<a href="${token}/pdf" style="color:#fff">Download PDF</a>
${canAccept ? `<input id="vq-name" placeholder="Your name" style="padding:6px;border-radius:4px;border:0"/><button id="vq-accept" style="padding:6px 12px;border:0;border-radius:4px;background:#e6c27a;font-weight:700;cursor:pointer">Accept</button>` : ''}
</div>
<script>
const b=document.getElementById('vq-accept');if(b){b.onclick=async()=>{const n=document.getElementById('vq-name').value.trim();if(!n){alert('Please type your name');return;}
if(!confirm('Accept this proforma invoice and its terms?'))return;b.disabled=true;
const r=await fetch(location.pathname.replace(/\\/$/,'')+'/accept',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:n})});
if(r.ok){location.reload()}else{b.disabled=false;const j=await r.json().catch(()=>({}));alert(j.message||'Could not accept')}}}
</script>`;
    const page = html
      .replace('<body>', `<body style="background:#f4f3ef"><meta name="viewport" content="width=device-width,initial-scale=1"/>${bar}<div style="max-width:860px;margin:16px auto;background:#fff;padding:24px;box-shadow:0 1px 4px rgba(0,0,0,.08)">`)
      .replace('</body>', '</div></body>');
    res.header('Content-Type', 'text/html; charset=utf-8');
    res.header('Cache-Control', 'no-store');
    res.header('X-Robots-Tag', 'noindex');
    return res.send(page);
  }

  @Get(':token/pdf')
  async pdf(@Param('token') token: string, @Res() res: FastifyReply) {
    return sendPdf(res, await this.service.publicPdf(token), true);
  }

  @Post(':token/accept')
  accept(@Param('token') token: string, @Body() dto: PublicAcceptDto) {
    return this.service.publicAccept(token, dto);
  }
}

/** System Console (super admin only): the shared HSN directory from the GST portal. */
@Controller('admin/hsn')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AdminHsnController {
  constructor(private readonly settings: DocumentSettingsService) {}

  @Get('status')
  status() {
    return this.settings.masterStatus();
  }

  @Get('search')
  search(@Query('q') q?: string) {
    return this.settings.searchHsnMaster(q || '', 30);
  }

  @Post('refresh')
  refresh() {
    return this.settings.refreshHsnFromGstPortal();
  }

  @Post('import')
  import(@Body() dto: ImportHsnMasterDto) {
    return this.settings.importHsnMaster(dto);
  }
}
