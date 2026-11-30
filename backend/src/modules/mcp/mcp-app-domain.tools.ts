/**
 * White-label Leadhood on the business's own domain (app.company.com), Slack-style. Dispatched
 * by McpAppDomainExecutor (mcp-app-domain.executor.ts). Same MANAGE_SETTINGS permission as
 * Settings → App domain; owner/admin change it.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const BRAND = {
  name: S('Name on the login page and the browser tab (empty = the company name)'),
  primaryColor: S('Main colour as #rrggbb, e.g. #1a73e8 (empty = Leadhood colours)'),
  logoUrl: S('https:// logo image (empty = the organization logo)'),
  faviconUrl: S('https:// favicon image (empty = the logo)'),
};

export const MCP_APP_DOMAIN_TOOLS: McpToolDef[] = [
  tool(
    'get_app_domain',
    'settings.read',
    "Leadhood on the business's own domain (app.company.com): the domain, where its setup stands (waiting_dns, certificate, live), the problem in plain words, the DNS records to add (a CNAME to the Leadhood app address, or an A record for company.com, plus a TXT record with the workspace's code) and the branding (name, colour, logo, favicon) the login page shows.",
    obj({}),
    { openWorldHint: false, readOnlyHint: true, destructiveHint: false },
  ),
  tool(
    'set_app_domain',
    'settings.write',
    "Open this workspace's Leadhood on the business's own domain, like app.company.com, then check it. Owner/admin only. Returns the DNS records to add. Once live, the team logs in there with the business's name and logo, only this workspace's members can log in on it, and invite, login and notification links use it. Branding fields are optional; an empty value goes back to the default. Needs confirm: true after the owner said yes.",
    obj(
      {
        domain: S('The domain, like app.company.com'),
        ...BRAND,
        confirm: B('Must be true (the owner agreed)'),
      },
      ['domain', 'confirm'],
    ),
    { openWorldHint: true, readOnlyHint: false, destructiveHint: false },
  ),
  tool(
    'check_app_domain',
    'settings.write',
    'Check the app domain now (DNS, TXT code, certificate, does it open Leadhood) and save where it stands. Leadhood also checks every 10 minutes.',
    obj({}),
    { openWorldHint: false, readOnlyHint: false, destructiveHint: false },
  ),
  tool(
    'remove_app_domain',
    'settings.write',
    'Stop opening Leadhood on the own domain: the team uses the Leadhood address again and links go back to it. Owner/admin only. Needs confirm: true after the owner said yes.',
    obj({ confirm: B('Must be true (the owner agreed)') }, ['confirm']),
    { openWorldHint: true, readOnlyHint: false, destructiveHint: true },
  ),
];
