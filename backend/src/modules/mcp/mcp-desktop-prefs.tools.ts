/**
 * Desktop mode preferences over MCP (dispatched by McpDesktopPrefsExecutor, same
 * DesktopPrefsService and role rules as the app). A member changes their own desktop; the owner /
 * an admin also a member's (userId) and the team default.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const A = (description: string) => ({ type: 'array', description, items: { type: 'string' } });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };

const SECTIONS_HELP =
  'Sections (each optional): enabled: true | false (Desktop mode on); look: { wallpaper: fluid | dusk | makrana | jade | sandstone | galaxy, appearance: auto | light | dark, accent: auto | gold | navy | jade | saffron | ruby | teal | rose }; display: { density: compact | comfortable | spacious, textSize: 90-140 (percent), motion: full | less | off, windowFx: genie | scale }; dock: { pins: [app ids in order], position: bottom | left | right, size: small | medium | large, autoHide: bool, magnify: bool }; apps: { hidden: [app ids hidden from Launchpad], order: [app ids in Launchpad order] }; menubar: { hidden: [bell | whatsapp | clock | agent | credits | language | search] }; widgets: { v: 1, items: [{ i, kind, size }], layouts: { lg, md, sm } } (prefer the desktop agent for widget moves); quick: { aiMyChats, dnd, sounds, speakReplies }; notifications: { badges, banners, centerToday, centerAgent, agentNudges } (bools; agentNudges false = the agent stays quiet); shortcuts: { desks | launchpad | missionControl | closeWindow | agent | customize: [keys, e.g. "mod", "K"] }; windows: { zoomed: [app ids that open full size], normal: [app ids that open at the normal size even on a laptop screen, where windows otherwise open full size] }; desks: { order: [desk ids], lastId, openOnStart: bool }; onboarding: { done, skipped, step } (the Desktop tour).';

export const MCP_DESKTOP_PREFS_TOOLS: McpToolDef[] = [
  {
    name: 'get_agent_identity',
    scope: 'settings.read',
    description:
      'Name and character of the platform AI agent, the same in every workspace (default name "Veda"): name, hue (glow colour), glow (soft | bright), eyes (round | soft | focused | wide), persona (how it talks; part of its system prompt) and greeting (warm | brief | formal). Orgs and members cannot rename it; AI employees keep their own names.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_agent_identity',
    scope: 'settings.write',
    description:
      'Leadhood super admin only: rename the platform AI agent or change its character for EVERY workspace. Fields left out keep their value: name (1-24 letters), hue: primary | accent | success | warning | danger | info | highlight | series5 | caution, glow: soft | bright, eyes: round | soft | focused | wide, persona (max 600 chars, how it talks), greeting: warm | brief | formal. Show the change and get a yes first.',
    inputSchema: obj({
      name: S('Agent name, e.g. Veda'),
      hue: S('Glow colour (palette name)'),
      glow: S('soft | bright'),
      eyes: S('round | soft | focused | wide'),
      persona: S('How it talks (max 600 chars)'),
      greeting: S('warm | brief | formal'),
    }),
    annotations: WRITE,
  },
  {
    name: 'get_desktop_prefs',
    scope: 'settings.read',
    description:
      'Desktop mode preferences of you (or of one member, userId, owner / admin): prefs = what the member chose, orgDefault = the team default an owner set, effective = what they see (default + their choices), updatedAt. Kept in the database so they follow the member to every browser and phone. App ids are the Launchpad apps (dashboard, leads, inbox, tasks, followups, calendar, products, …).',
    inputSchema: obj({ userId: S('Member user id (owner / admin); default you') }),
    annotations: READ,
  },
  {
    name: 'update_desktop_prefs',
    scope: 'settings.write',
    description:
      `Change Desktop mode preferences: patch = { <section>: value }; an object section merges into what is saved (lists replace), null puts that section back to the team default. ${SECTIONS_HELP} The member's open Desktop updates at once. userId (owner / admin) changes one member's desktop; say so to the owner first. Examples: "dock on the left" → { dock: { position: "left" } }; "pin Tasks" → read dock.pins with get_desktop_prefs, then { dock: { pins: [...pins, "tasks"] } }; "dark mode, jade wallpaper" → { look: { appearance: "dark", wallpaper: "jade" } }.`,
    inputSchema: obj(
      {
        patch: { type: 'object', description: 'Sections to change (see description)' },
        userId: S('Member user id (owner / admin); default you'),
      },
      ['patch'],
    ),
    annotations: WRITE,
  },
  {
    name: 'reset_desktop_prefs',
    scope: 'settings.write',
    description:
      'Put Desktop mode back to the team default: every section (the tour progress stays) or only sections (e.g. ["dock", "look"]). userId (owner / admin) resets one member. Ask first: their own choices in those sections are gone.',
    inputSchema: obj({
      sections: A('Sections to reset (default all)'),
      userId: S('Member user id (owner / admin); default you'),
    }),
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  },
  {
    name: 'get_desktop_team_default',
    scope: 'settings.read',
    description:
      'The team default of Desktop mode: what a member sees until they change it (same sections as get_desktop_prefs, without the tour). canManageOrg tells whether you may change it.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'set_desktop_team_default',
    scope: 'settings.write',
    description:
      `Owner / admin: set the team default of Desktop mode (patch like update_desktop_prefs; null removes a section from the default). ${SECTIONS_HELP} apply: "new" (default) = members who already changed a section keep theirs; "everyone" = those sections are cleared from every member so all see the new default now (ask the owner first). Tip: enabled: true turns Desktop mode on for members who have not chosen.`,
    inputSchema: obj(
      {
        patch: { type: 'object', description: 'Sections of the default to change' },
        apply: S('new | everyone'),
      },
      ['patch'],
    ),
    annotations: WRITE,
  },
  {
    name: 'control_desktop',
    scope: 'settings.write',
    description:
      'Drive your open Desktop mode screen live (it runs in your open tabs; nothing happens when Desktop mode is not open): action = open_app (appId, or path like /dashboard/tasks), close_window, minimize_window, zoom_window, open_launchpad, close_launchpad, open_desk (desk = id or name from list_dashboard_desks), close_desks, open_mission_control, open_customize, start_tour, open_agent (prompt optional). Lasting changes (dock, look, widgets) go through update_desktop_prefs instead.',
    inputSchema: obj(
      {
        action: S('open_app | close_window | minimize_window | zoom_window | open_launchpad | close_launchpad | open_desk | close_desks | open_mission_control | open_customize | start_tour | open_agent'),
        appId: S('App id or /dashboard path (open_app)'),
        desk: S('Desk id or name (open_desk)'),
        prompt: S('Text for the desktop agent (open_agent)'),
      },
      ['action'],
    ),
    annotations: WRITE,
  },
];
