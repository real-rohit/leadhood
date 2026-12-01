export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];
export const MCP_KEY_PREFIX = 'viq_mcp_';

export const MCP_SCOPE_GROUPS = [
  {
    id: '*',
    label: 'Full access (read + write + delete)',
    description: 'Every module. The AI can read and change everything in Leadhood.',
  },
  { id: 'leads.read', label: 'Leads — read' },
  { id: 'leads.write', label: 'Leads — create / update / assign' },
  { id: 'leads.delete', label: 'Leads — delete' },
  { id: 'inbox.read', label: 'Inbox — read chats' },
  { id: 'inbox.write', label: 'Inbox — send / pause AI / assign' },
  { id: 'inbox.delete', label: 'Inbox — delete chats' },
  { id: 'gallery.read', label: 'Photo gallery — read' },
  { id: 'gallery.write', label: 'Photo gallery — check AI matches on customer photos' },
  { id: 'calls.read', label: 'Calls — read' },
  { id: 'customers.read', label: 'Customers — read' },
  { id: 'customers.write', label: 'Customers — update' },
  { id: 'products.read', label: 'Products — read' },
  { id: 'products.write', label: 'Products — create / update' },
  { id: 'products.delete', label: 'Products — delete' },
  { id: 'analytics.read', label: 'Analytics / reports — read' },
  { id: 'followups.read', label: 'Follow-ups — read' },
  { id: 'followups.write', label: 'Follow-ups — schedule / complete' },
  { id: 'followups.delete', label: 'Follow-ups — delete' },
  { id: 'tasks.read', label: 'Tasks — read' },
  { id: 'tasks.write', label: 'Tasks — create / complete' },
  { id: 'team.read', label: 'Team — read' },
  { id: 'team.write', label: 'Team — invite / roles' },
  { id: 'knowledge.read', label: 'Knowledge — read' },
  { id: 'knowledge.write', label: 'Knowledge — create / update' },
  { id: 'knowledge.delete', label: 'Knowledge — delete' },
  { id: 'escalations.read', label: 'Escalations — read' },
  { id: 'escalations.write', label: 'Escalations — assign / mark lost' },
  { id: 'broadcasts.read', label: 'Broadcasts — read' },
  { id: 'broadcasts.write', label: 'Broadcasts — create / send' },
  { id: 'operations.read', label: 'Operations — read forms / flows / records' },
  {
    id: 'operations.write',
    label: 'Operations — create / edit / fill forms and flows',
  },
  {
    id: 'operations.delete',
    label: 'Operations — delete forms / flows / records',
  },
  { id: 'settings.read', label: 'WhatsApp / settings — read' },
  { id: 'settings.write', label: 'WhatsApp / settings — update' },
  { id: 'meta.read', label: 'Meta ads + Instagram insights — read' },
  { id: 'meta.write', label: 'Meta ads + Instagram insights — sync' },
  { id: 'nurture.read', label: 'Nurture — read' },
  { id: 'nurture.write', label: 'Nurture — update playbooks' },
  { id: 'enquiries.read', label: 'Enquiries — read' },
  { id: 'enquiries.write', label: 'Enquiries — review / map / reject' },
  { id: 'indiamart.read', label: 'IndiaMART — read' },
  { id: 'indiamart.write', label: 'IndiaMART — pull leads' },
  { id: 'reports.read', label: 'Agent reports / calls / health — read' },
  { id: 'catalogs.read', label: 'WhatsApp catalogues — read' },
  { id: 'ai.read', label: 'AI agents / processes / rules — read' },
  {
    id: 'ai.write',
    label:
      'AI orchestration — configure (rules, customer types, offers, playbooks)',
  },
  { id: 'notifications.read', label: 'Notifications — read' },
  { id: 'notifications.write', label: 'Notifications — mark read' },
  { id: 'work_targets.write', label: 'Daily work targets — set' },
  { id: 'approvals.read', label: 'Approval inbox — read' },
  { id: 'approvals.write', label: 'Approvals — approve / reject' },
  { id: 'dashboards.read', label: 'Custom dashboards — read' },
  { id: 'dashboards.write', label: 'Custom dashboards — create / edit' },
  { id: 'dashboards.delete', label: 'Custom dashboards — delete' },
  {
    id: 'vastu.read',
    label: 'Vastu Map — read projects / reports, read plans',
  },
  { id: 'vastu.write', label: 'Vastu Map — create projects' },
  { id: 'pitches.read', label: 'Digital pitches — read' },
  { id: 'pitches.write', label: 'Digital pitches — create / edit' },
  { id: 'pitches.delete', label: 'Digital pitches — delete' },
  { id: 'blog.read', label: 'Blog — read posts, health and results' },
  { id: 'blog.write', label: 'Blog — write, publish and unpublish posts' },
  { id: 'sites.read', label: 'Website — read forms, landing pages, submissions and domains' },
  { id: 'sites.write', label: 'Website — build forms, CTAs and landing pages, publish, add domains' },
  { id: 'sites.delete', label: 'Website — delete forms, landing pages and extra domains' },
] as const;

export type McpScope = (typeof MCP_SCOPE_GROUPS)[number]['id'];

export function hasMcpScope(granted: string[], needed: string): boolean {
  if (!needed) return true;
  // The device bridge is never implied by `*`: only a key that names it holds it.
  if (needed === BROWSER_BRIDGE_SCOPE) return granted.includes(needed);
  if (granted.includes('*')) return true;
  if (granted.includes(needed)) return true;
  const [mod, verb] = needed.split('.');
  if (!mod || !verb) return false;
  if (verb === 'read') {
    return (
      granted.includes(`${mod}.write`) || granted.includes(`${mod}.delete`)
    );
  }
  if (verb === 'write') {
    return granted.includes(`${mod}.delete`);
  }
  return false;
}

export const ALLOWED_OAUTH_REDIRECT_HOSTS = [
  'claude.ai',
  'www.claude.ai',
  'claude.com',
  'chatgpt.com',
  'chat.openai.com',
  'platform.openai.com',
  'gemini.google.com',
  'aistudio.google.com',
  // Gemini web custom apps return authorization codes through Google's relay.
  'oauth-redirect.googleusercontent.com',
  'copilot.microsoft.com',
  'vscode.dev',
  'github.com',
  'cursor.com',
  'perplexity.ai',
  'www.perplexity.ai',
  'jetbrains.com',
  'aws.amazon.com',
  'localhost',
  '127.0.0.1',
];

// ── Leadhood Capture browser extension ──
// Signs in with chrome.identity, redirect https://<extension id>.chromiumapp.org/. Only our own
// extension IDs may use that redirect (any other extension could otherwise receive a CRM key).

/** Pinned by the manifest "key": every unpacked install of the zip has this ID. */
export const CAPTURE_EXTENSION_ID = 'mnabanljigflkocdiplpodglaeggfcna';
/** Env: extra IDs, comma separated (e.g. the Chrome Web Store ID once published). */
export const CAPTURE_EXTENSION_IDS_ENV = 'CAPTURE_EXTENSION_IDS';
export const CAPTURE_CLIENT_TYPE = 'capture';
/**
 * Browser hands (WS8): the device bridge. Held only by Capture extension OAuth keys and matched only
 * by name (never by `*` or a module scope), so no other key or role can ever reach a member's Chrome.
 */
export const BROWSER_BRIDGE_SCOPE = 'browser_bridge';
/** The extension's key: only the scopes its tools need, and only those tools (CAPTURE_TOOLS). */
export const CAPTURE_SCOPES = [
  'leads.write',
  'products.write',
  BROWSER_BRIDGE_SCOPE,
];
/** Access token life (refresh token rotates it); refresh token life, renewed on each refresh. */
export const CAPTURE_ACCESS_TTL_S = 24 * 60 * 60;
export const CAPTURE_REFRESH_TTL_S = 90 * 24 * 60 * 60;
/**
 * Tokens from extension 1.5.0 and older (name "… OAuth · <id>.chromiumapp.org", every scope, no
 * expiry) keep working until this date, limited to CAPTURE_TOOLS; then the person connects again.
 */
export const LEGACY_CAPTURE_KEY_SUNSET = new Date('2026-12-10T00:00:00Z');
/** Every MCP tool the extension calls (extensions/ventaiq-capture/background.js callTool). */
export const CAPTURE_TOOLS: ReadonlySet<string> = new Set([
  'import_vendors',
  'evaluate_buyleads',
  'reserve_buylead_purchase',
  'record_buylead_purchase',
  'pause_buylead_autopilot',
  'get_buylead_settings',
  // Live panel on the BuyLeads page: today's bought BuyLeads and their card details.
  'list_buylead_decisions',
  'report_capture_run',
  'get_capture_health',
  // Live panel history: each BuyLeads page check, read back from Leadhood (owner, admin or manager).
  'list_capture_runs',
  'list_capture_sources',
  'extract_capture_page',
  'save_capture_rows',
  'save_capture_detail',
  // "Teach this site with AI" in the popup (owner, admin or manager; checked by the service).
  'propose_capture_recipe',
  'save_capture_source',
  // Agent panel (1.9.0): show a data set, find phone numbers for its rows, save rows as leads.
  // Each keeps its own checks (import: owner, admin or manager; lookups: your own jobs).
  'get_capture_dataset',
  'start_phone_lookup',
  'get_phone_lookup_jobs',
  'cancel_phone_lookup',
  'import_capture_dataset',
  'next_comment_post',
  'mark_comment_post',
  'redraft_comment_post',
  'add_comment_post',
  'claim_comment_post',
  // LinkedIn outreach panel (linkedin.js) and the popup's Add this profile.
  'next_linkedin_person',
  'claim_linkedin_person',
  'add_linkedin_person',
  'get_linkedin_person',
  'mark_linkedin_person',
  'mark_linkedin_accepted',
  'redraft_linkedin_note',
  'set_linkedin_profile',
  'draft_linkedin_message',
  // Prospecting: save people from LinkedIn search pages, and a connection's Contact info.
  'list_linkedin_prospect_lists',
  'save_linkedin_prospects',
  'save_linkedin_contact_info',
]);

/** A Capture extension connection may call only CAPTURE_TOOLS; every other connection is unaffected. */
export function captureToolAllowed(
  clientType: string | undefined,
  tool: string,
): boolean {
  return clientType !== CAPTURE_CLIENT_TYPE || CAPTURE_TOOLS.has(tool);
}

export function captureExtensionIds(envValue?: string | null): string[] {
  const extra = String(envValue || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-p]{32}$/.test(s));
  return [...new Set([CAPTURE_EXTENSION_ID, ...extra])];
}

/** The extension ID of a chrome.identity redirect (https://<id>.chromiumapp.org/), else null. */
export function chromiumAppExtensionId(uri: string): string | null {
  try {
    const url = new URL(uri);
    const m = /^([a-p]{32})\.chromiumapp\.org$/.exec(
      url.hostname.toLowerCase(),
    );
    return url.protocol === 'https:' && m ? m[1] : null;
  } catch {
    return null;
  }
}

/** Key made by extension 1.5.0 or older (before the capture client type existed). */
export function isLegacyCaptureKeyName(
  name: string | null | undefined,
): boolean {
  return /\.chromiumapp\.org$/i.test(String(name || '').trim());
}

export const MCP_CLIENTS = [
  {
    id: 'claude',
    label: 'Claude',
    auth: 'oauth',
    simultaneous: true,
    steps: [
      'Copy the MCP URL above. No key or secret is required.',
      'claude.ai → Customize → Connectors → "+ Add" → "Add custom connector" (Team / Enterprise owners: Organization settings → Connectors → Add → Custom → Web)',
      'Name: Leadhood, URL: the MCP URL → Continue. Leave the other settings unchanged → Add.',
      'Click Connect. The Leadhood sign-in page opens. Keep "Full access" selected and click Allow.',
      'In a chat, click "+" → Connectors → turn Leadhood on. The Free plan includes one custom connector.',
    ],
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    auth: 'oauth',
    simultaneous: true,
    steps: [
      'Requires a paid plan (Plus / Pro / Business / Enterprise) on ChatGPT web. On Business / Enterprise, a workspace admin must first allow Developer mode.',
      'chatgpt.com → Settings → Apps → Advanced settings → Developer mode ON',
      'In Apps, click "Create app": Name Leadhood, MCP Server URL: the MCP URL above, Authentication: OAuth → tick "I understand and want to continue" → Create. No key or secret is required.',
      'The Leadhood sign-in page opens. Keep "Full access" selected and click Allow.',
      'In a chat, click "+" → More → Developer mode → select Leadhood.',
    ],
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    auth: 'oauth',
    simultaneous: true,
    steps: [
      'Gemini web → Settings → Connected Apps → Custom apps → paste the MCP URL → Next.',
      'The Leadhood sign-in page opens. Choose the permissions and click Allow.',
      'If asked for credentials, enter the Client ID and Client secret shown above.',
    ],
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    auth: 'oauth',
    simultaneous: true,
    steps: [
      'Perplexity → Settings → Connectors → add a custom MCP connector with the MCP URL above.',
      'Authentication: OAuth. If asked for a Client ID / secret, enter the ones shown above.',
      'The Leadhood sign-in page opens. Click Allow.',
    ],
  },
  {
    id: 'cursor',
    label: 'Cursor',
    auth: 'oauth',
    simultaneous: true,
    steps: [
      'Cursor Settings → MCP → Add new global MCP server',
      'In mcp.json: "leadhood": { "type": "http", "url": "<MCP URL>" }',
      'Click Login / Connect next to the server, then click Allow on the Leadhood sign-in page in the browser.',
    ],
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot / VS Code',
    auth: 'oauth',
    simultaneous: true,
    steps: [
      'VS Code: Command Palette → "MCP: Add Server" → HTTP → paste the MCP URL.',
      'On the first call VS Code asks you to sign in → click Allow on the Leadhood page in the browser.',
    ],
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    auth: 'oauth',
    simultaneous: true,
    steps: [
      'Windsurf → MCP settings → Add server → "serverUrl": "<MCP URL>"',
      'Click Connect, then click Allow on the Leadhood sign-in page in the browser.',
    ],
  },
  {
    id: 'jetbrains',
    label: 'JetBrains AI',
    auth: 'oauth',
    simultaneous: true,
    steps: [
      'JetBrains AI Assistant → Settings → MCP → Add → HTTP, URL: the MCP URL above.',
      'If asked to sign in, click Allow on the Leadhood page in the browser. If asked for a Client ID / secret, enter the ones shown above.',
    ],
  },
  {
    // The Leadhood Capture browser extension. Its keys come only from its own sign-in (known by the
    // extension redirect), so it is not offered as a Live Connect tab.
    id: 'capture',
    label: 'Leadhood Capture',
    auth: 'oauth',
    simultaneous: true,
    hidden: true,
    steps: [
      'Install the Leadhood Capture extension and sign in from its popup. No key is needed here.',
    ],
  },
  {
    id: 'custom',
    label: 'Any other MCP client',
    auth: 'oauth',
    simultaneous: true,
    steps: [
      'Cline, Continue, Goose, Codex, Claude Code or any Streamable HTTP MCP client.',
      'Enter only the MCP URL. The client signs in with OAuth; if asked for a Client ID / secret, enter the ones shown above.',
    ],
  },
] as const;

export type McpClientId = (typeof MCP_CLIENTS)[number]['id'];

export function isMcpClientId(value: string): value is McpClientId {
  return MCP_CLIENTS.some((c) => c.id === value);
}

/**
 * ChatGPT / Claude OAuth clients rarely send client_type. Infer from
 * redirect_uri host (and optional DCR client_name) so Live Connect keys
 * are not all labeled "Claude OAuth".
 */
export function inferMcpClientTypeFromOAuth(opts: {
  redirectUri?: string | null;
  clientName?: string | null;
  explicitType?: string | null;
}): McpClientId {
  const host = (() => {
    try {
      return new URL(String(opts.redirectUri || '')).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();
  const name = String(opts.clientName || '').toLowerCase();

  const hostRules: Array<{ id: McpClientId; hosts: string[] }> = [
    {
      id: 'chatgpt',
      hosts: [
        'chatgpt.com',
        'chat.openai.com',
        'openai.com',
        'platform.openai.com',
      ],
    },
    {
      id: 'claude',
      hosts: ['claude.ai', 'claude.com', 'anthropic.com'],
    },
    {
      id: 'gemini',
      hosts: [
        'gemini.google.com',
        'aistudio.google.com',
        'oauth-redirect.googleusercontent.com',
      ],
    },
    {
      id: 'copilot',
      hosts: ['copilot.microsoft.com', 'github.com', 'vscode.dev'],
    },
    { id: 'cursor', hosts: ['cursor.com'] },
    {
      id: 'perplexity',
      hosts: ['perplexity.ai', 'www.perplexity.ai'],
    },
    { id: 'jetbrains', hosts: ['jetbrains.com'] },
  ];

  for (const rule of hostRules) {
    if (rule.hosts.some((h) => host === h || host.endsWith(`.${h}`))) {
      return rule.id;
    }
  }

  const nameRules: Array<{ id: McpClientId; needles: string[] }> = [
    { id: 'chatgpt', needles: ['chatgpt', 'openai'] },
    { id: 'claude', needles: ['claude', 'anthropic'] },
    { id: 'gemini', needles: ['gemini', 'google'] },
    { id: 'cursor', needles: ['cursor'] },
    { id: 'perplexity', needles: ['perplexity'] },
    { id: 'copilot', needles: ['copilot', 'vscode'] },
    { id: 'jetbrains', needles: ['jetbrains'] },
  ];
  for (const rule of nameRules) {
    if (rule.needles.some((n) => name.includes(n))) return rule.id;
  }

  const explicit = String(opts.explicitType || '').trim();
  if (explicit && isMcpClientId(explicit)) return explicit;
  return 'custom';
}
