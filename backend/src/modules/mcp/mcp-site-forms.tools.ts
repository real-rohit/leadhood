/**
 * Website forms, CTAs, landing pages, submissions and extra domains (workstream D). Dispatched by
 * McpSiteFormsExecutor (mcp-site-forms.executor.ts). Same permissions as the app: manage_marketing
 * for the builder (owner/admin publish and delete), manage_leads for submissions.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const OUTWARD = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: true, readOnlyHint: false, destructiveHint: true };
const CONFIRM = B('Must be true (the owner agreed after seeing what will happen)');

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const FIELD = {
  type: 'object',
  properties: {
    label: S('Question shown to the visitor'),
    type: { type: 'string', enum: ['text', 'textarea', 'email', 'phone', 'number', 'select', 'checkbox', 'date'] },
    required: B('Visitor must answer'),
    placeholder: S('Hint inside the box'),
    help: S('Small help text under the box'),
    options: { type: 'array', items: { type: 'string' }, description: 'Choices for type select' },
    mapTo: S('Where the answer goes on the lead: name, phone, email, company, message, none, or field:<lead field key> (see get_lead_fields)'),
  },
  required: ['label', 'type'],
};

const FORM_PROPS = {
  name: S('Form name (internal, e.g. "Diwali offer form")'),
  fields: { type: 'array', items: FIELD, description: 'Up to 20 fields; needs a phone or email field' },
  settings: obj({
    submitLabel: S('Button text, e.g. "Get my quote"'),
    thankYouMessage: S('Shown after sending'),
    redirectUrl: S('Open this address after sending instead (https:// or a site path like /thank-you)'),
  }),
  routing: obj({
    source: { type: 'string', enum: ['website', 'own_website', 'manual'], description: 'Lead source (default website)' },
    sourceLabel: S('Free label kept on the lead, e.g. "Diwali hoarding"'),
    tags: { type: 'array', items: { type: 'string' }, description: 'Tags put on new leads (Lead Routing Rules can match them)' },
    stageId: S('Lead stage id for new leads (list_lead_stages)'),
    assign: { type: 'string', enum: ['rules', 'agent'], description: 'rules (default): the Lead Routing Rules decide; agent: always agentId' },
    agentId: S('Member user id (list_members) when assign is agent'),
    autoWhatsapp: obj({ enabled: B('Send it'), text: S('WhatsApp reply; {name}, {form}, {business} are filled in') }),
    autoEmail: obj({ enabled: B('Send it'), subject: S('Email subject'), text: S('Email text; {name}, {form}, {business} are filled in') }),
  }),
};

const BUTTON = {
  type: 'object',
  properties: {
    label: S('Button text'),
    action: { type: 'string', enum: ['call', 'whatsapp', 'form', 'download', 'link'] },
    href: S('For download / link: https:// address of the file or page, or a site path'),
    formId: S('For form: the site form the button scrolls to'),
  },
  required: ['label', 'action'],
};

export const MCP_SITE_FORMS_TOOLS: McpToolDef[] = [
  tool(
    'list_site_forms',
    'sites.read',
    'The website forms: name, active/archived, fields, routing (source, tags, stage, agent, auto replies) and the last 30 days of submissions, views and conversion %.',
    obj({ days: N('Period for the numbers (default 30)') }),
    READ,
  ),
  tool(
    'get_site_form',
    'sites.read',
    'One website form with every field and setting, and the pages it is placed on.',
    obj({ formId: S('Form id') }, ['formId']),
    READ,
  ),
  tool(
    'create_site_form',
    'sites.write',
    'Make a website form (a draft until a form block puts it on a page). Without fields it gets name, phone and message. Show the owner the fields and routing first.',
    obj(FORM_PROPS, ['name']),
    WRITE,
  ),
  tool(
    'update_site_form',
    'sites.write',
    'Change a form: name, fields (the whole list), settings, routing, or status active / archived (an archived form stops taking submissions). Live pages pick it up within minutes.',
    obj({ formId: S('Form id'), ...FORM_PROPS, status: { type: 'string', enum: ['active', 'archived'] } }, ['formId']),
    WRITE,
  ),
  tool(
    'delete_site_form',
    'sites.delete',
    'Delete a website form (owner/admin). Its past submissions are kept. Needs confirm: true after the owner said yes.',
    obj({ formId: S('Form id'), confirm: CONFIRM }, ['formId', 'confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'list_form_submissions',
    'sites.read',
    'Website form submissions, newest first: form, page, answers, UTM tags, the lead and whether auto replies went out. Owner, admin and managers see all; other members see the ones of their own leads.',
    obj({
      formId: S('Only this form'),
      pageId: S('Only this page (e.g. a landing page)'),
      days: N('Last N days (default 30)'),
      limit: N('Max rows (default 50, max 200)'),
      offset: N('Skip rows (paging)'),
    }),
    READ,
  ),
  tool(
    'get_site_conversion',
    'sites.read',
    'Conversion of the website: per form and per page, views, form submissions and submissions ÷ views %.',
    obj({ days: N('Period (default 30)') }),
    READ,
  ),
  tool(
    'list_landing_pages',
    'sites.read',
    'Campaign landing pages: title, address, live or draft, campaign (goal, form, UTM tags), the link with UTM tags for ads / QR codes, and 30-day views, submissions and conversion.',
    obj({}),
    READ,
  ),
  tool(
    'get_landing_page',
    'sites.read',
    'One landing page with its sections (blocks), campaign and links.',
    obj({ pageId: S('Landing page id') }, ['pageId']),
    READ,
  ),
  tool(
    'generate_landing_page',
    'sites.write',
    'Draft a landing page from a goal ("Granite kitchen tops in Jaipur, Diwali offer"): AI copy from the business facts (no invented prices or offers), a lead form (made when formId is not given), call / WhatsApp buttons and UTM tags. Stays a draft; uses a little AI credit.',
    obj(
      {
        goal: S('What the page is for, in the owner’s words'),
        title: S('Page name (else from the goal)'),
        formId: S('Use this form instead of making one'),
        utmSource: S('Default utm_source when a link has none (e.g. qr, hoarding)'),
        utmMedium: S('Default utm_medium'),
        utmCampaign: S('Default utm_campaign'),
        useAi: B('false = the template only, no AI'),
      },
      ['goal'],
    ),
    WRITE,
  ),
  tool(
    'create_landing_page',
    'sites.write',
    'Make an empty or ready landing page (a draft). With campaign.formId and no blocks it gets a banner, the form and buttons.',
    obj(
      {
        title: S('Page name'),
        slug: S('Address after the site, e.g. diwali-offer'),
        blocks: { type: 'array', items: { type: 'object' }, description: 'Sections, same shape as the site editor (hero, features, form, cta_buttons, faq …)' },
        campaign: obj({ goal: S('Goal'), formId: S('Form id'), utmSource: S('Default utm_source'), utmMedium: S('Default utm_medium'), utmCampaign: S('Default utm_campaign') }),
      },
      ['title'],
    ),
    WRITE,
  ),
  tool(
    'update_landing_page',
    'sites.write',
    'Change a landing page draft: title, address, sections, campaign or SEO (noindex keeps it out of Google). A live page needs publish_landing_page again to show section changes.',
    obj(
      {
        pageId: S('Landing page id'),
        title: S('Page name'),
        slug: S('Address'),
        blocks: { type: 'array', items: { type: 'object' }, description: 'All sections (replaces them)' },
        campaign: obj({ goal: S('Goal'), formId: S('Form id'), utmSource: S('utm_source'), utmMedium: S('utm_medium'), utmCampaign: S('utm_campaign') }),
        seo: obj({ title: S('Google title'), description: S('Google description'), noindex: B('Keep out of Google') }),
      },
      ['pageId'],
    ),
    WRITE,
  ),
  tool(
    'publish_landing_page',
    'sites.write',
    'Put a landing page live on its own (owner/admin; the website must be published). Needs confirm: true after the owner saw the page and said yes.',
    obj({ pageId: S('Landing page id'), confirm: CONFIRM }, ['pageId', 'confirm']),
    OUTWARD,
  ),
  tool(
    'unpublish_landing_page',
    'sites.write',
    'Take a landing page offline (owner/admin); it stays as a draft. Needs confirm: true.',
    obj({ pageId: S('Landing page id'), confirm: CONFIRM }, ['pageId', 'confirm']),
    OUTWARD,
  ),
  tool(
    'delete_landing_page',
    'sites.delete',
    'Delete a landing page (owner/admin). Its submissions are kept. Needs confirm: true after the owner said yes.',
    obj({ pageId: S('Landing page id'), confirm: CONFIRM }, ['pageId', 'confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'list_site_pages',
    'sites.read',
    'The website pages and landing pages: id, title, address, kind, live or draft, and their sections’ types (to place CTAs and forms).',
    obj({}),
    READ,
  ),
  tool(
    'add_site_cta_block',
    'sites.write',
    'Add a call-to-action section to a page draft: buttons (call, WhatsApp, form, download, link — up to 4) or a form block (formId). Show the owner first; the page goes live on the next publish.',
    obj(
      {
        pageId: S('Page id (list_site_pages)'),
        kind: { type: 'string', enum: ['cta_buttons', 'form'], description: 'cta_buttons: a row of buttons; form: a website form' },
        heading: S('Section heading'),
        text: S('Short text under the heading'),
        buttons: { type: 'array', items: BUTTON, description: 'For cta_buttons' },
        formId: S('For form'),
        position: N('Where (0 = top; default the end)'),
      },
      ['pageId', 'kind'],
    ),
    WRITE,
  ),
  tool(
    'list_site_domains',
    'sites.read',
    'All domains of the website: the main one and the extra ones (e.g. a campaign domain), each with its status (waiting_dns, certificate, live), problem in plain words, the DNS records to add, and the landing page it opens.',
    obj({}),
    READ,
  ),
  tool(
    'add_site_domain',
    'sites.write',
    'Add one more domain to the website (owner/admin), optionally opening a landing page at its root (offer.company.com → the Diwali page). Returns the DNS records to add. Needs confirm: true after the owner said yes.',
    obj({ domain: S('e.g. offer.company.com'), pageId: S('Landing page it opens (optional)'), confirm: CONFIRM }, ['domain', 'confirm']),
    OUTWARD,
  ),
  tool(
    'check_extra_site_domain',
    'sites.write',
    'Check an extra domain now (DNS, certificate) and save where it stands. Leadhood also checks every 10 minutes.',
    obj({ domainId: S('Extra domain id (list_site_domains)') }, ['domainId']),
    WRITE,
  ),
  tool(
    'set_site_domain_page',
    'sites.write',
    'Choose which page an extra domain opens at its root (owner/admin); empty pageId = the home page.',
    obj({ domainId: S('Extra domain id'), pageId: S('Page id, or empty for the home page') }, ['domainId']),
    WRITE,
  ),
  tool(
    'remove_extra_site_domain',
    'sites.delete',
    'Stop using an extra domain (owner/admin). Needs confirm: true after the owner said yes.',
    obj({ domainId: S('Extra domain id'), confirm: CONFIRM }, ['domainId', 'confirm']),
    DESTRUCTIVE,
  ),
];
