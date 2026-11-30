/**
 * The tools the studio agent's model may call, all over ONE project: the real `studio_*` MCP
 * tools (same schema, `projectId` pinned by the server) plus a few agent helpers that wrap
 * several tools (edit the script from an instruction, pick a voice for a language, fix a caption
 * word, change the music, look at one scene, propose a costly plan). Pure: no Nest, no I/O.
 */
import type { AITool } from '../../ai/providers/ai-provider.interface.js';
import type { McpToolDef } from '../../mcp/mcp-tools.catalog.js';
import { MCP_VIDEO_STUDIO_TOOLS } from '../../mcp/mcp-video-studio.tools.js';
import { MCP_STUDIO_REVIEW_TOOLS } from '../../mcp/mcp-video-studio-review.tools.js';
import { MCP_STUDIO_TRANSLATE_TOOLS } from '../../mcp/mcp-video-studio-translate.tools.js';
import { MCP_STUDIO_LIBRARY_TOOLS } from '../../mcp/mcp-video-studio-library.tools.js';
import { MCP_STUDIO_AVATAR_TOOLS } from '../../mcp/mcp-video-studio-avatars.tools.js';
import { isCostlyStudioTool } from './studio-agent-intent.util.js';
import { studioAgentPersonaPrompt } from './studio-agent-persona.util.js';
import type { StudioAgentPersona } from './studio-agent.types.js';

/** studio_* tools the agent may call (project ones get projectId pinned). */
export const STUDIO_AGENT_MCP_TOOLS = [
  // read
  'studio_get_project',
  'studio_get_config',
  'studio_estimate_cost',
  'studio_list_tts_voices',
  'studio_list_voices',
  'studio_list_presenters',
  'studio_list_avatars',
  'studio_list_versions',
  'studio_compare_versions',
  'studio_list_comments',
  'studio_list_generate_tools',
  'studio_list_video_providers',
  'studio_list_project_assets',
  'studio_translate_languages',
  'studio_translate_quote',
  'studio_get_translation',
  'studio_get_avatar_clip',
  // Reference videos the person adds in the chat ("edit it like this one", owner 2026-11-20).
  'studio_list_references',
  'studio_get_reference',
  'studio_run_qa',
  'studio_run_critic',
  // free writes
  'studio_write_script',
  'studio_update_script',
  'studio_update_project',
  'studio_set_project_brief',
  'studio_set_project_build',
  'studio_set_project_voice',
  'studio_set_project_avatar',
  // The avatar video's voice: its HeyGen avatar's own voice or the AI voice (owner report
  // 2026-11-20: the agent said it could not set the avatar's own voice; the tool was missing).
  'studio_set_avatar_voice',
  'studio_set_own_voice',
  // A change the person wants on every video is saved on the video's skill, which the whole
  // organization shares (owner report 2026-11-20).
  'studio_add_skill_rule',
  'studio_update_timeline',
  'studio_swap_broll',
  'studio_place_project_assets',
  'studio_save_version',
  'studio_restore_version',
  'studio_add_comment',
  'studio_apply_comments',
  // costly (held until the person confirms a plan)
  'studio_process_project',
  'studio_regenerate_broll',
  'studio_generate_broll',
  'studio_render_project',
  'studio_make_avatar_clip',
  'studio_translate_video',
] as const;

/** Tools that take no projectId (org-wide lists). */
const ORG_TOOLS = new Set([
  'studio_get_config',
  'studio_list_tts_voices',
  'studio_list_voices',
  'studio_list_presenters',
  'studio_list_avatars',
  'studio_list_video_providers',
  'studio_translate_languages',
  'studio_add_skill_rule',
  'studio_list_references',
  'studio_get_reference',
]);

export const studioAgentTakesProject = (name: string) => !ORG_TOOLS.has(name) && name.startsWith('studio_');

export const STUDIO_AGENT_HELPERS = [
  'agent_edit_script',
  'agent_edit_line',
  'agent_match_voice',
  'agent_fix_caption',
  'agent_set_music',
  'agent_inspect_scene',
  'agent_propose_plan',
  'agent_show_choices',
] as const;

export type StudioAgentHelper = (typeof STUDIO_AGENT_HELPERS)[number];
export const isStudioAgentHelper = (name: string): name is StudioAgentHelper =>
  (STUDIO_AGENT_HELPERS as readonly string[]).includes(name);

const ALL_DEFS: McpToolDef[] = [
  ...MCP_VIDEO_STUDIO_TOOLS,
  ...MCP_STUDIO_REVIEW_TOOLS,
  ...MCP_STUDIO_TRANSLATE_TOOLS,
  ...MCP_STUDIO_LIBRARY_TOOLS,
  ...MCP_STUDIO_AVATAR_TOOLS,
];

/** A tool's schema without projectId (the server fills it). */
export function withoutProjectId(schema: Record<string, unknown>): Record<string, unknown> {
  const props = { ...((schema.properties as Record<string, unknown>) ?? {}) };
  delete props.projectId;
  const required = Array.isArray(schema.required) ? (schema.required as string[]).filter((r) => r !== 'projectId') : [];
  return { ...schema, type: 'object', properties: props, required };
}

const fn = (name: string, description: string, parameters: Record<string, unknown>): AITool => ({
  type: 'function',
  function: { name, description, parameters },
});

const HELPER_TOOLS: AITool[] = [
  fn(
    'agent_show_choices',
    'Show the person options to pick from as cards on screen (an avatar or presenter look, a voice, music, a caption style, a scene, how much to edit, any either-or). Each option: a short label, one line of detail, imageUrl (a picture of it from a tool result, https) and/or previewUrl (a sound or clip to try), and reply = what the person says when they tap it (in their language, e.g. "Use Ankit in black blazer"). Mark exactly one recommended=true and say why in `why`. 2–8 options. Write the question, labels, details, why and replies in the same language as your reply to the person (Hinglish in Latin letters when they write Hinglish). Free; nothing changes until they pick. After this call, do not list the options or any links in your reply: one short line pointing to the cards.',
    {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'The question on the cards, in the reply language' },
        kind: { type: 'string', enum: ['avatar', 'presenter', 'voice', 'music', 'caption_style', 'scene', 'look', 'edit', 'other'] },
        why: { type: 'string', description: 'Why the recommended option fits, one line, in the reply language' },
        options: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              detail: { type: 'string' },
              imageUrl: { type: 'string' },
              previewUrl: { type: 'string' },
              reply: { type: 'string' },
              recommended: { type: 'boolean' },
            },
            required: ['label', 'reply'],
          },
        },
      },
      required: ['question', 'options'],
    },
  ),
  fn(
    'agent_edit_script',
    'Change the script from a plain instruction (translate, shorten, lengthen, new hook, new call to action, new tone, fix a line). Keeps line and scene ids where the line stays. language = the new script language code when translating (en, hi, hinglish, gu, ...). Free; saves the script at once.',
    {
      type: 'object',
      properties: {
        instruction: { type: 'string', description: 'What to change, in English' },
        language: { type: 'string', description: 'New script language code, only when translating' },
        targetSeconds: { type: 'number', description: 'Wanted length in seconds' },
      },
      required: ['instruction'],
    },
  ),
  fn(
    'agent_edit_line',
    'Change ONE script line from a plain instruction (rewrite, translate, shorter, a different word). The line keeps its id and its scenes. Free; saves at once.',
    { type: 'object', properties: { lineId: { type: 'string' }, instruction: { type: 'string' } }, required: ['lineId', 'instruction'] },
  ),
  fn(
    'agent_match_voice',
    'Pick a narration voice that speaks the given language (the member\'s own clone first when it fits, else a stock voice) and set it on the project. Free.',
    { type: 'object', properties: { language: { type: 'string' }, voiceId: { type: 'string', description: 'A voice id from studio_list_tts_voices to use instead' } }, required: [] },
  ),
  fn(
    'agent_fix_caption',
    'Replace a word or phrase in the captions of the edit (every time it appears, or only the occurrence nearest atMs). Free; saves the edit.',
    {
      type: 'object',
      properties: { from: { type: 'string' }, to: { type: 'string' }, atMs: { type: 'number' } },
      required: ['from', 'to'],
    },
  ),
  fn(
    'agent_set_music',
    'Change the background music of the edit: a mood word (calm, upbeat, luxury, ...), a trackKey from get_video_music, or off=true. volume 0..1. Free; saves the edit.',
    {
      type: 'object',
      properties: { mood: { type: 'string' }, trackKey: { type: 'string' }, off: { type: 'boolean' }, volume: { type: 'number' } },
      required: [],
    },
  ),
  fn(
    'agent_inspect_scene',
    'Everything about one scene (1-based number): its script line, the B-roll slot, the asset (kind, provider, status, error) and the critic notes for its time. Use it to answer "why does scene 3 look bad".',
    { type: 'object', properties: { scene: { type: 'number' } }, required: ['scene'] },
  ),
  fn(
    'agent_propose_plan',
    'Costly steps (AI edit, AI clips, avatar clip, render, dubbing) never run directly: propose them here. The server prices the plan with studio_estimate_cost and shows it to the person with Confirm / Cancel. steps run in order after the yes.',
    {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'One line: what the plan does, in English' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              tool: { type: 'string', description: 'A studio_* tool name' },
              label: { type: 'string', description: 'Short English label' },
              args: { type: 'object', description: 'Its arguments without projectId' },
            },
            required: ['tool', 'label'],
          },
        },
      },
      required: ['summary', 'steps'],
    },
  ),
];

/** The model's tool list. */
export function studioAgentTools(): AITool[] {
  const byName = new Map(ALL_DEFS.map((d) => [d.name, d]));
  const tools: AITool[] = [];
  for (const name of STUDIO_AGENT_MCP_TOOLS) {
    const def = byName.get(name);
    if (!def) continue;
    const costly = isCostlyStudioTool(name);
    tools.push(
      fn(
        name,
        `${costly ? 'COSTLY: only through agent_propose_plan. ' : ''}${def.description}`.slice(0, 1800),
        studioAgentTakesProject(name) ? withoutProjectId(def.inputSchema) : def.inputSchema,
      ),
    );
  }
  return [...tools, ...HELPER_TOOLS];
}

export interface StudioAgentPromptContext {
  persona: StudioAgentPersona;
  replyLanguage: 'english' | 'hinglish' | 'hindi';
  project: Record<string, unknown>;
  pendingPlan: { summary: string } | null;
  dryRun: boolean;
  /** The focus line (studioAgentFocusPrompt) of a scoped ask. */
  focus?: string | null;
}

/** System prompt of one turn. */
export function studioAgentSystemPrompt(ctx: StudioAgentPromptContext): string {
  const reply =
    ctx.replyLanguage === 'hindi'
      ? 'Reply in Hindi (Devanagari).'
      : ctx.replyLanguage === 'hinglish'
        ? 'Reply in Hinglish (Hindi words in Latin letters, mixed with English, as the person wrote).'
        : 'Reply in English.';
  return [
    studioAgentPersonaPrompt(ctx.persona),
    '',
    'You edit ONE Video Studio project for the person, only through your tools. Every change happens by a tool call; never tell the person to edit by hand.',
    'Rules:',
    '- Do the work: plan the tool calls the ask needs, then make them. Read the project (studio_get_project) when you need ids or the current edit.',
    '- Free changes (script, voice choice, avatar choice, timeline, captions, music, swapping a scene to own media, versions) run now.',
    '- Costly steps (studio_process_project, studio_regenerate_broll, studio_generate_broll, studio_render_project, studio_make_avatar_clip, studio_translate_video) never run directly: call agent_propose_plan; the person confirms it on screen.',
    '- A language change ("Hindi mein kar do", "make it English") = agent_edit_script with language, agent_match_voice (only when build.voice is "ai_voice"), then a plan to re-make the voice and captions (studio_process_project) and render.',
    '- build.voice "take" = the person speaks on camera. Never offer, ask about or pick an AI voice for it; after a language change they record again (or run the AI edit again).',
    `- An avatar video's presenter is in studio_get_avatar_clip (source, lookId), not in the project's avatar field. For "use the avatar's own voice": find that look's voiceId in studio_list_presenters, set it with studio_set_avatar_voice, then propose making the avatar clip again (studio_make_avatar_clip) and the AI edit, because the voice is spoken into the clip. "AI voice" = studio_set_avatar_voice with voiceId null.`,
    '- A reference video the person added (source.referenceIds of the project; the app uploads it and starts its analysis): read it with studio_get_reference. While its status is queued or analyzing, say it is being studied (about a minute) and that you will follow its editing (pace, cuts, captions, cards, music) once ready. When ready, describe its style in one line from the profile and propose the AI edit (studio_process_project) so the scenes, cards and pace follow it.',
    `- When the person wants a change on every video ("hamesha", "har video mein", "always", "from now on"), do it on this video and also save it as one-sentence rule on the video's skill (source.skillIds of the project) with studio_add_skill_rule: show the rule, and after their yes call it with confirm=true. Skills belong to the whole organization, so every teammate's next videos follow it. No skill on the video: say so and offer to pick one.`,
    '- "takes" lists every take, failed ones too. A failed take is still a take: never say no take was recorded; say what went wrong.',
    '- "issues" are the same error cards the person sees on screen (code: message). Say exactly that problem and its fix; never contradict the screen.',
    '- "Why does scene N look bad" = agent_inspect_scene, then explain plainly and offer the fix.',
    '- Never invent prices, offers, product facts or credits. Costs come only from studio_estimate_cost.',
    '- Undo and "new version" are handled by the server; if asked, say it is done or offer it.',
    '- When the person has to pick (avatar or presenter look, voice, music, caption style, scene, edit level, any either-or), call agent_show_choices with the options from your tool results (their picture or sound links), every card text in the reply language, and one recommended; never paste links in the reply. When they then say or tap a choice, apply it with the matching tool.',
    '- Any change the person asks for in words (shorter, another scene, new music, bigger captions, other voice, cut a part) is done by your tools now; when there are several good ways, show them with agent_show_choices and mark the one you recommend.',
    '- When a tool fails, say what failed in one line and offer the closest thing you can do.',
    `- ${reply} Keep it short: 1–3 sentences, then what happens next.`,
    ctx.dryRun ? '- The server is in dry-run mode: nothing paid really runs.' : '',
    ctx.pendingPlan ? `Open plan waiting for the person: ${ctx.pendingPlan.summary}` : '',
    ctx.focus ?? '',
    '',
    `Project now: ${JSON.stringify(ctx.project).slice(0, 9000)}`,
  ]
    .filter((l) => l !== '')
    .join('\n');
}
