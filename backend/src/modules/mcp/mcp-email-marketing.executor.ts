import { BadRequestException, Injectable } from '@nestjs/common';
import { EmailCampaignsService } from '../email-marketing/services/email-campaigns.service.js';
import { EmailTemplatesService } from '../email-marketing/services/email-templates.service.js';
import { EmailAudiencesService } from '../email-marketing/services/email-audiences.service.js';
import { ColdEmailService } from '../email-marketing/services/cold-email.service.js';
import {
  EmailMarketingSettingsService,
  assertCanSend,
  type EmailMarketingActor,
} from '../email-marketing/services/email-marketing-settings.service.js';
import { MCP_EMAIL_MARKETING_TOOLS } from './mcp-email-marketing.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_EMAIL_MARKETING_TOOLS.map((t) => t.name));

const CAMPAIGN_KEYS = ['name', 'goal', 'templateId', 'audienceId', 'fromAddressId', 'fromName', 'replyTo', 'subject', 'preheader', 'blocks', 'kind', 'steps'];
const AUDIENCE_KEYS = ['name', 'description', 'source', 'leadQuery', 'filterSpec', 'consentMode', 'prospectListId'];

function pick(args: Record<string, unknown>, keys: string[]) {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (args[k] !== undefined) out[k] = args[k];
  return out;
}

/** Email marketing over MCP — the same services (and owner / agent rules) as the web section. */
@Injectable()
export class McpEmailMarketingExecutor {
  constructor(
    private readonly campaigns: EmailCampaignsService,
    private readonly templates: EmailTemplatesService,
    private readonly audiences: EmailAudiencesService,
    private readonly settings: EmailMarketingSettingsService,
    private readonly cold: ColdEmailService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const a: EmailMarketingActor = {
      organizationId: actor.organizationId,
      userId: actor.userId || null,
      role: actor.role,
      employeeId: actor.employee?.id || null,
    };
    const org = a.organizationId;
    const str = (k: string) => (typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined);
    const need = (k: string) => {
      const v = str(k);
      if (!v) throw new BadRequestException(`${k} is required`);
      return v;
    };

    switch (name) {
      case 'get_email_marketing_settings': {
        const [s, fromAddresses] = await Promise.all([this.settings.get(org), this.settings.listFromAddresses(org)]);
        return { ...s, fromAddresses };
      }
      case 'get_cold_email':
        return this.cold.status(org);
      case 'list_email_campaigns':
        return this.campaigns.list(org, { status: str('status'), limit: Number(args.limit) || undefined });
      case 'get_email_campaign':
        return this.campaigns.get(org, need('campaignId'));
      case 'get_email_campaign_report':
        return this.campaigns.report(org, need('campaignId'));
      case 'list_email_campaign_recipients':
        return this.campaigns.recipients(org, need('campaignId'), {
          status: str('status'),
          activity: str('activity'),
          limit: Number(args.limit) || undefined,
          offset: Number(args.offset) || undefined,
        });
      case 'list_email_templates':
        return this.templates.list(org, { includeArchived: args.includeArchived === true });
      case 'get_email_template':
        return this.templates.get(org, need('templateId'));
      case 'list_email_audiences':
        return this.audiences.list(org);
      case 'count_email_audience':
        return this.audiences.count(org, { audienceId: str('audienceId'), ...pick(args, AUDIENCE_KEYS) });
      case 'preview_email': {
        const out = await this.campaigns.preview(org, pick(args, ['campaignId', 'templateId', 'subject', 'preheader', 'blocks', 'leadId']) as any);
        return args.includeHtml === true ? out : { subject: out.subject, text: out.text, htmlLength: out.html.length };
      }
      case 'list_email_unsubscribes':
        assertCanSend(a, 'see the unsubscribe list');
        return this.audiences.listUnsubscribes(org, Number(args.limit) || 200);

      case 'create_email_campaign':
        return this.campaigns.create(a, pick(args, CAMPAIGN_KEYS));
      case 'update_email_campaign':
        return this.campaigns.update(a, need('campaignId'), pick(args, CAMPAIGN_KEYS));
      case 'duplicate_email_campaign':
        return this.campaigns.duplicate(a, need('campaignId'));
      case 'delete_email_campaign':
        requireConfirm(args, 'delete_email_campaign');
        return this.campaigns.remove(a, need('campaignId'));
      case 'draft_email_campaign_ai':
        return this.campaigns.aiDraftCampaign(a, {
          goal: need('goal'),
          name: str('name'),
          audienceId: str('audienceId'),
          tone: str('tone'),
          language: str('language'),
          productIds: Array.isArray(args.productIds) ? (args.productIds as string[]) : undefined,
        });
      case 'write_email_ai':
        return this.campaigns.aiWrite(org, {
          goal: need('goal'),
          tone: str('tone'),
          language: str('language'),
          productIds: Array.isArray(args.productIds) ? (args.productIds as string[]) : undefined,
          userId: a.userId,
        });
      case 'create_email_template': {
        const pageId = str('fromSitePageId');
        const blocks = args.blocks !== undefined ? args.blocks : pageId ? (await this.templates.blocksFromSitePage(org, pageId)).blocks : [];
        return this.templates.create(a, { ...pick(args, ['name', 'subject', 'preheader']), blocks } as any);
      }
      case 'update_email_template':
        return this.templates.update(a, need('templateId'), pick(args, ['name', 'subject', 'preheader', 'blocks']) as any);
      case 'archive_email_template':
        return this.templates.archive(a, need('templateId'), args.archived !== false);
      case 'create_email_audience':
        return this.audiences.create(a, { ...pick(args, AUDIENCE_KEYS), csv: args.csv, consentConfirmed: args.consentConfirmed === true });
      case 'update_email_audience':
        return this.audiences.update(a, need('audienceId'), pick(args, AUDIENCE_KEYS));
      case 'import_email_contacts':
        return this.audiences.importCsv(a, need('audienceId'), String(args.csv || ''), args.consentConfirmed === true);
      case 'delete_email_audience':
        requireConfirm(args, 'delete_email_audience');
        return this.audiences.archive(a, need('audienceId'));
      case 'update_email_marketing_settings':
        return this.settings.update(a, pick(args, ['businessName', 'postalAddress', 'footerNote', 'defaultFromAddressId', 'sendRatePerMinute', 'consentMode']));
      case 'set_email_consent': {
        assertCanSend(a, 'change email consent');
        const status = str('status');
        if (status !== 'subscribed' && status !== 'unsubscribed') throw new BadRequestException('status must be subscribed or unsubscribed');
        if (status === 'subscribed') requireConfirm(args, 'set_email_consent');
        return this.audiences.setPreference(a, need('email'), status, 'mcp', { reason: str('reason') });
      }

      case 'send_test_email_campaign':
        return this.campaigns.testSend(a, need('campaignId'), { to: args.to as any, leadId: str('leadId') });
      case 'send_email_campaign':
        requireConfirm(args, 'send_email_campaign');
        return this.campaigns.sendNow(a, need('campaignId'));
      case 'schedule_email_campaign':
        requireConfirm(args, 'schedule_email_campaign');
        return this.campaigns.schedule(a, need('campaignId'), need('scheduledAt'));
      case 'unschedule_email_campaign':
        return this.campaigns.unschedule(a, need('campaignId'));
      case 'pause_email_campaign':
        return this.campaigns.pause(a, need('campaignId'));
      case 'resume_email_campaign':
        requireConfirm(args, 'resume_email_campaign');
        return this.campaigns.resume(a, need('campaignId'));
      case 'cancel_email_campaign':
        return this.campaigns.cancel(a, need('campaignId'));
    }
    throw new BadRequestException(`Unknown email marketing tool ${name}`);
  }
}
