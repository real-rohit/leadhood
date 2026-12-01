/**
 * Onboarding: connect WhatsApp numbers over MCP, the same steps as Settings → WhatsApp in the app
 * (add a WhatsApp Web number and scan its QR, connect a WhatsApp Cloud API number with the
 * customer's own Meta app, and check whether a number is connected). The browser-agent setup
 * playbooks (evolution_qr, meta_embedded, meta_own_app) end with these tools.
 * Dispatched by McpOnboardingExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
// Creates or connects a number in WhatsApp's or Meta's systems: never read-only.
const CONNECT = {
  openWorldHint: true,
  readOnlyHint: false,
  destructiveHint: false,
};

export const MCP_ONBOARDING_TOOLS: McpToolDef[] = [
  {
    name: 'create_whatsapp_instance',
    scope: 'settings.write',
    description:
      'Add a WhatsApp Web (QR) number to Leadhood (owner, admin or manager; sales agents cannot). Returns the new number with status QR_REQUIRED; then call get_whatsapp_qr and scan the code on the phone. Counts against the plan limit of WhatsApp numbers. purpose status_only makes a number that only posts WhatsApp Status (it never reads, stores or answers chats). For WhatsApp Cloud API use connect_meta_cloud_manual or the Meta panel in Settings → WhatsApp. Show the user the name first and add it only after they say yes.',
    inputSchema: obj(
      {
        name: S(
          'Name shown for the number, e.g. Sales 2 (up to 80 characters)',
        ),
        provider: S(
          'evolution (WhatsApp Web, QR). The only provider this tool adds',
        ),
        purpose: S('full (default): a normal number (chats, AI, follow-ups), or status_only'),
      },
      ['name'],
    ),
    annotations: CONNECT,
  },
  {
    name: 'get_whatsapp_qr',
    scope: 'settings.write',
    description:
      'The QR code to link a WhatsApp Web number (owner, admin or manager). Returns {ready, connected, status, image, pairingCode, expiresInSeconds, message}: image is a data:image/png;base64 picture to show the user, who scans it on the phone (WhatsApp → Linked devices → Link a device). A code lasts about 20 seconds; call again for a fresh one. Give number (the phone number with country code) to get an 8-character pairingCode instead of a QR (Link with phone number instead). ready=false with a message means the code is not ready yet: wait a few seconds and call again. connected=true means the number is already linked. Then check with get_whatsapp_connect_status.',
    inputSchema: obj(
      {
        instanceId: S(
          'WhatsApp number id (from create_whatsapp_instance or get_whatsapp_connect_status)',
        ),
        number: S(
          'Optional: the phone number with country code, for a pairing code instead of a QR',
        ),
      },
      ['instanceId'],
    ),
    annotations: CONNECT,
  },
  {
    name: 'connect_meta_cloud_manual',
    scope: 'settings.write',
    description:
      "Connect a WhatsApp Cloud API number from the customer's own Meta app (owner, admin or manager): the WhatsApp Business Account id, the phone number id and a permanent access token from Meta (System user token with whatsapp_business_messaging and whatsapp_business_management). Leadhood checks the number on Meta, points the account's webhooks at Leadhood and saves it as connected; the same number again updates its token. The token is write-only: it is never shown again, never logged and never returned. Returns {connected, instance}. Show the user the ids first and connect only after they say yes.",
    inputSchema: obj(
      {
        wabaId: S('WhatsApp Business Account id (numbers only)'),
        phoneNumberId: S(
          'Phone number id from Meta (numbers only, not the phone number itself)',
        ),
        accessToken: S('Permanent access token from Meta (write-only)'),
        name: S(
          'Optional name shown for the number (default: the name Meta has for it)',
        ),
      },
      ['wabaId', 'phoneNumberId', 'accessToken'],
    ),
    annotations: CONNECT,
  },
  {
    name: 'get_whatsapp_connect_status',
    scope: 'settings.read',
    description:
      'Whether WhatsApp numbers are connected. With instanceId: that number with its live status ({connected, instance}). Without it: every WhatsApp number newest first ({items, total, connectedCount}), optionally only one provider (evolution, meta_cloud or doubletick) or only numbers added or connected after since (an ISO time, e.g. when a setup started). Sales agents see only their own numbers and the ones they may send from. A number with wrongNumber {expected, linked, at} had its QR scanned with a different WhatsApp number (linked) than the saved one (expected): Leadhood unlinked it, so it must be linked again with the phone of expected. No keys or tokens are returned.',
    inputSchema: obj({
      instanceId: S('Optional WhatsApp number id'),
      provider: S('Optional: evolution, meta_cloud or doubletick'),
      since: S('Optional ISO time: only numbers added or connected after it'),
    }),
    annotations: READ,
  },
  {
    name: 'get_setup_checklist',
    scope: 'settings.read',
    description:
      "The workspace's setup checklist, the same one the Setup page shows (owner or admin; others get their own short tour list). Returns steps (id, title, done, required, href = the app page that does it) and, for workspaces created on or after 2026-11-17 (IST), checklistVersion 2 with each step's stage (basics = filled from the sign-up answers, today, this_week, later), minutes, why (one line on why it matters), groups ({id, title, stepIds, done, total, minutesLeft} in order) and trial ({state: waiting = starts when WhatsApp connects | running | ended | none, endsAt, daysLeft}). Steps tick themselves from real data (connected WhatsApp, products, team, rules…). Hidden steps (hidden=true, e.g. the own AI key while Leadhood AI credits cover the workspace) are not shown to the owner. Use it to tell the owner what to do next, group by group.",
    inputSchema: obj({}),
    annotations: READ,
  },
];
