/**
 * The studio agent over MCP (Kiran by default; video-studio/agent/): chat with a Video Studio
 * project and the agent does the edit (language, length, hook, CTA, tone, scenes, voice, avatar,
 * music, captions, versions, undo, render). Same permission as the app (manage_marketing).
 * Dispatched by McpStudioAgentExecutor; hidden while the org's `videoStudio` module is off.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const PROJECT_ID = S('Studio project id (from studio_list_projects)');
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const OUTSIDE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_STUDIO_AGENT_TOOLS: McpToolDef[] = [
  tool(
    'studio_agent_send',
    'products.write',
    'Tell the studio agent (the Video Studio director, named in studio_agent_persona) what to change in one video, in plain words (English, Hinglish or Hindi): "Hindi mein kar do", "make it English", "shorten to 20 seconds", "new hook", "swap scene 3", "change the voice", "change the music", "fix the caption helo to hello", "make a new version", "undo last change", "why does scene 3 look bad", "render the final". Free changes are made at once (a version is saved and can be undone). Costly steps (AI edit, AI clips, avatar clip, render, dubbing) come back as pendingPlan with costCredits and do NOT run: show the plan and the cost to the person and, after a yes, call again with confirmPlanId = pendingPlan.id (or cancelPlanId). Answers the turn: messages (the person\'s line and the agent\'s reply with its steps), pendingPlan, canUndo, refresh.',
    {
      type: 'object',
      properties: {
        projectId: PROJECT_ID,
        text: S('What to change, in the person\'s words (max 4000 characters)'),
        confirmPlanId: S('The open plan the person said yes to (pendingPlan.id)'),
        cancelPlanId: S('The open plan the person said no to'),
        focus: {
          type: 'object',
          description: 'Optional: only this element changes. type line (id = script line id, or hook / cta) | scene (id = B-roll slot id) | caption (id = the word start in ms) | voice | music | avatar | field (id = "<form>:<field>") | step | preview; label = what the person sees; value = what it shows now',
          properties: {
            type: { type: 'string', enum: ['line', 'scene', 'caption', 'voice', 'music', 'avatar', 'field', 'step', 'preview'] },
            id: S('Element id'),
            label: S('What the person calls it, e.g. Line 2'),
            value: S('What it shows now'),
          },
          required: ['type'],
        },
      },
      required: ['projectId'],
    },
    OUTSIDE,
  ),
  tool(
    'studio_agent_fill_form',
    'products.read',
    'Fill a Studio form from what the person said (the new video form, the brief, any form): send its fields (id, label, type text | textarea | number | select | boolean, options for select, the current value) and the person\'s words. Answers values (field id → value), missing (fields not mentioned) and a short reply. Nothing is saved: show the values to the person and use them in the form or in studio_agent_start / studio_set_project_brief.',
    {
      type: 'object',
      properties: {
        fields: { type: 'array', items: { type: 'object' }, description: 'Form fields (max 30)' },
        text: S('What the person said'),
        current: { type: 'object', description: 'Current values by field id' },
      },
      required: ['fields', 'text'],
    },
    READ,
  ),
  tool(
    'studio_agent_thread',
    'products.read',
    "A Video Studio project's chat with the studio agent, oldest first: each message (user / assistant / system), the steps the agent ran, its plans, whether it can be undone and the saved version number; plus the open plan (pendingPlan), canUndo, busy and the agent's persona. Free to call.",
    {
      type: 'object',
      properties: { projectId: PROJECT_ID, limit: { type: 'number', description: 'Messages to return (1–200, default 50)' } },
      required: ['projectId'],
    },
    READ,
  ),
  tool(
    'studio_agent_start',
    'products.write',
    'Start a new Studio video from one prompt (what the video is about); the prompt becomes the first chat message. Then call studio_agent_send with that projectId and text "start" to have the agent write the script and propose the next step. Optional aspect (9:16, 1:1, 16:9), preset (on_camera, faceless, avatar, pure_ai) and language (en, hi, hinglish, ...). userScript = the person\'s own script, spoken word for word (the agent plans scenes but does not rewrite the lines). To add pictures or clips (e.g. a background photo) afterwards, use studio_add_project_asset on the new projectId. Nothing is generated or spent yet.',
    {
      type: 'object',
      properties: {
        prompt: S('What the video is about (3–2000 characters)'),
        aspect: { type: 'string', enum: ['9:16', '1:1', '16:9'] },
        preset: { type: 'string', enum: ['on_camera', 'faceless', 'avatar', 'pure_ai', 'custom'] },
        language: S('Script language code'),
        userScript: S('Optional: the exact words to speak (up to 8000 characters)'),
      },
      required: ['prompt'],
    },
    WRITE,
  ),
  tool(
    'studio_agent_undo',
    'products.write',
    "Undo the studio agent's last change on a project (script, language, voice, avatar, edit, title, shape go back to how they were before that turn). Rendered videos stay. Each call walks back one more turn. Tell the person what was undone.",
    { type: 'object', properties: { projectId: PROJECT_ID }, required: ['projectId'] },
    WRITE,
  ),
  tool(
    'studio_agent_recreate',
    'products.write',
    'Recreate an old Studio video with the new studio: a NEW project with the old one\'s brief, script, language, shape, build and voice / avatar choice, opened in the agent chat (the old project is not changed). Then call studio_agent_send with the new projectId and text "start". Nothing is spent until a plan is confirmed. Show the person which video will be recreated first.',
    { type: 'object', properties: { projectId: PROJECT_ID }, required: ['projectId'] },
    WRITE,
  ),
  tool(
    'studio_agent_persona',
    'products.read',
    "The studio agent's character for this organization: name, role, short bio, tone (warm, playful, crisp, calm), hue (0–359, the colour of its robot face), accessory and greeting; isDefault = not customised.",
    { type: 'object', properties: {} },
    READ,
  ),
  tool(
    'studio_agent_update_persona',
    'products.write',
    "Change the studio agent's character for the organization (owner / admin only): any of name, role, bio (≤ 200), tone (warm | playful | crisp | calm), hue (0–359), accessory (none | beret | headset | clapper), greeting; reset=true goes back to the default. Show the person the change and get a yes first.",
    {
      type: 'object',
      properties: {
        name: S('Agent name (max 40 characters)'),
        role: S('Short title, e.g. Video director'),
        bio: S('One-line bio'),
        tone: { type: 'string', enum: ['warm', 'playful', 'crisp', 'calm'] },
        hue: { type: 'number', minimum: 0, maximum: 359 },
        accessory: { type: 'string', enum: ['none', 'beret', 'headset', 'clapper'] },
        greeting: S('First line on an empty chat'),
        reset: { type: 'boolean', description: 'true = back to the default persona' },
      },
    },
    WRITE,
  ),
];

export const STUDIO_AGENT_TOOL_NAMES = new Set(MCP_STUDIO_AGENT_TOOLS.map((t) => t.name));
