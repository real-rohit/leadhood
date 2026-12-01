/**
 * Video Studio skills, reference videos / photos and the project brief over MCP
 * (docs/video-studio/skills-references-review.md §6). Dispatched by McpVideoStudioExecutor with
 * the same module switch and permission (manage_marketing) as the web app; hidden while the
 * org's `videoStudio` module is off.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const A = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const OUTSIDE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: false, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const SKILL_ID = S('Skill id from studio_list_skills (a uuid, or starter:<slug> for a built-in starter)');
const REFERENCE_ID = S('Reference id from studio_list_references');
const DRAFT = {
  type: 'object',
  description:
    'The skill parts: name, description, instructions (markdown), outputSteps[], promptTemplates[{title, body with [SLOTS]}], brandRules[], qaChecklist[], varietyRules[], docs[{path,title,content}], assets[{key,name,role: logo|screenshot|end_card|other}] (asset keys only from a studio_import_skill result), and optional autoEdit (how picking the skill sets up an uploaded talking-head video; null = defaults): {editLevel: keep|clean|full, editQuality: high|medium|fast, scenes: auto|product|ai_image|ai_video|none, aiVideo: boolean, maxAiVideoClips: 0-6, background: {replace: boolean, removal: portrait|chroma|soft, fill: ai_from_theme|library|brand|blur, polish: boolean}, captions, music, sfx, endCard, faceSafeOverlays: booleans}. On update, autoEdit is replaced as a whole: send every field you want kept',
};

export const MCP_STUDIO_LIBRARY_TOOLS: McpToolDef[] = [
  tool(
    'studio_list_skills',
    'products.read',
    "The organization's video skills (one per kind of video: instructions, output steps, prompt templates with [SLOTS], brand rules, QA checklist, variety rules, brand images) plus the built-in starter skills (id starter:<slug>; starter:presenter-explainer is the default for a video with no skill picked), and the plan's limits. Free to call.",
    obj({}),
    READ,
  ),
  tool('studio_get_skill', 'products.read', 'One video skill with all its parts and the rules learned from review comments.', obj({ skillId: SKILL_ID }, ['skillId']), READ),
  tool(
    'studio_import_skill',
    'products.write',
    'Read a skill file: a Claude-skill zip (SKILL.md with name/description frontmatter, .md/.txt/.json files, assets/ images) or a single SKILL.md / text file, given as base64 (fileData) or plain text (text). Returns the parsed parts and notes for review; nothing is saved. Show the person the parts, then save with studio_save_skill (confirm=true). Zips are checked safely on the server (size and file limits, no unsafe paths, only text and images).',
    obj({
      fileData: S('The zip or text file as base64'),
      text: S('A SKILL.md / text skill as plain text (instead of fileData)'),
      fileName: S('File name, e.g. SKILL.md or my-skill.zip'),
    }),
    WRITE,
  ),
  tool(
    'studio_draft_skill_ai',
    'products.write',
    'Draft a video skill with AI from a plain description of the kind of video (uses a little AI budget). Nothing is saved: show the draft, then save with studio_save_skill.',
    obj({ description: S('What kind of video the skill is for (10-3000 characters)') }, ['description']),
    OUTSIDE,
  ),
  tool(
    'studio_save_skill',
    'products.write',
    'Save a video skill: without skillId it is created, with skillId it is updated (only the creator, an owner or an admin). Show the person every part first and get a yes; needs confirm=true.',
    obj({ skillId: S('Existing skill id to update (omit to create)'), skill: DRAFT, confirm: B('Must be true') }, ['skill', 'confirm']),
    WRITE,
  ),
  tool(
    'studio_copy_starter_skill',
    'products.write',
    'Copy a built-in starter skill (starter:<slug>) to the organization\'s own skills so it can be edited.',
    obj({ skillId: SKILL_ID }, ['skillId']),
    WRITE,
  ),
  tool(
    'studio_add_skill_rule',
    'products.write',
    'Turn a review comment into a rule of a skill ("never put text over the face"), so the next videos follow it. Not for starter skills (copy them first). Show the rule and get a yes; needs confirm=true.',
    obj({ skillId: SKILL_ID, text: S('The rule in one sentence'), commentId: S('The review comment it came from (optional)'), confirm: B('Must be true') }, ['skillId', 'text', 'confirm']),
    WRITE,
  ),
  tool(
    'studio_delete_skill',
    'products.write',
    'Delete a video skill (only the creator, an owner or an admin). Videos made with it keep their edits. Show which skill and get a yes; needs confirm=true.',
    obj({ skillId: SKILL_ID, confirm: B('Must be true') }, ['skillId', 'confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'studio_list_references',
    'products.read',
    'Reference videos and photos ("make it like this") with their status (uploaded, queued, analyzing, ready, failed) and style profile (pacing, structure, captions, look, sound, CTA). The planner copies pacing, structure and look only, never people, logos or words. Free to call.',
    obj({}),
    READ,
  ),
  tool('studio_get_reference', 'products.read', 'One reference video or photo with its link, measured numbers and style profile.', obj({ referenceId: REFERENCE_ID }, ['referenceId']), READ),
  tool(
    'studio_upload_reference',
    'products.write',
    'Add a reference: a video (MP4 / MOV / WebM, within the plan limit, up to 3 minutes) or a photo (PNG / JPG / WebP). Give fileUrl (a direct public https link to the file; YouTube / Instagram pages are refused) or fileData (base64). Then run studio_analyze_reference.',
    obj({ fileUrl: S('Direct https link to the video or photo file'), fileData: S('The file as base64 (instead of fileUrl)'), title: S('A name for it') }),
    WRITE,
  ),
  tool(
    'studio_analyze_reference',
    'products.write',
    'Analyse a reference: ffmpeg measures cuts, shot lengths, silence, loudness and beats; Gemini watches the video with sound; Claude writes the style profile from the notes, numbers and key frames (a photo: Claude reads its look). Runs on the studio queue and uses AI credits (the answer shows how many). Tell the person and get a yes; needs confirm=true. Poll studio_get_reference for the result.',
    obj({ referenceId: REFERENCE_ID, confirm: B('Must be true') }, ['referenceId', 'confirm']),
    OUTSIDE,
  ),
  tool(
    'studio_delete_reference',
    'products.write',
    'Delete a reference video or photo (only who added it, an owner or an admin). Show which one and get a yes; needs confirm=true.',
    obj({ referenceId: REFERENCE_ID, confirm: B('Must be true') }, ['referenceId', 'confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'studio_make_voiceover',
    'products.write',
    'Turn text into a voice-over MP3 (tutorials, ads, a line for a video). Default: the Gemini voice (the cheaper one, good Hindi and English; voices like Kore, Puck, Charon, Aoede, Achird) from the Studio settings, or ElevenLabs. Uses AI credits (Gemini is the cheaper voice; ElevenLabs costs more). Returns the stored key, a link, the length, the cost and, for small files, the MP3 as base64. Tell the person the cost and get a yes; needs confirm=true.',
    obj(
      {
        text: S('What to say (up to 5000 characters; Hindi, English or another language)'),
        provider: S('gemini (default) | elevenlabs'),
        voiceId: S('Voice (Gemini: Kore, Puck, Charon, Zephyr, Aoede, Achird, Sulafat ...; ElevenLabs: an id from studio_list_tts_voices)'),
        model: S('gemini-2.5-flash-preview-tts (default, cheapest) | gemini-2.5-pro-preview-tts | an ElevenLabs model'),
        language: S('Language code, e.g. hi or en'),
        speed: { type: 'number', description: 'Speaking speed 0.7 to 1.2' },
        confirm: B('Must be true'),
      },
      ['text', 'confirm'],
    ),
    OUTSIDE,
  ),
  tool(
    'studio_set_project_brief',
    'products.write',
    'Set a Studio video\'s brief: the skills it follows (skillIds, up to 3), reference videos / photos to copy the style of (referenceIds, up to 3), the person\'s own script (userScript: then no AI script is written), instructions, and extra assets (this organization\'s storage keys). Products can be named in the text as @[Product name](product:<product id>). Only sent keys change; null clears one. These feed every AI step (ideas, script, scene prompts, captions, music, QA).',
    obj({
      projectId: S('Studio project id (from studio_list_projects)'),
      skillIds: A('Skill ids (uuid or starter:<slug>)'),
      referenceIds: A('Reference ids (ready ones are used)'),
      userScript: S('The person\'s own script (one line per sentence)'),
      instructions: S('Free-text instructions'),
      extraAssetKeys: A('Storage keys of extra pictures / clips (from studio_list_project_assets; leaving one out removes it from the brief)'),
    }, ['projectId']),
    WRITE,
  ),
  tool(
    'studio_list_project_assets',
    'products.read',
    "A Studio video's own pictures and clips (added with studio_add_project_asset): storage key, photo or video, note, size, a short-lived link, and the scenes each one is on with the part shown (focus box) and the click point.",
    obj({ projectId: S('Studio project id (from studio_list_projects)') }, ['projectId']),
    READ,
  ),
  tool(
    'studio_add_project_asset',
    'products.write',
    "Add one of the person's own pictures (PNG / JPG / WebP, 15 MB) or clips (MP4 / MOV / WebM, 140 MB) to a Studio video, e.g. app screens, product shots, a phone clip. Give fileUrl (a direct public https link to the file; YouTube / Instagram pages are refused) or materialIds / productMediaIds (the workspace's marketing library items and product photos, several at once), or fileData (base64; only for small files, a few KB: for a file on your machine use studio_create_asset_upload_link and curl instead), and a note saying what it shows (the AI reads it). At most 10 per video. When the script is written (studio_write_script) Claude sees the files and puts each on the line it explains, zoomed into the part that matters, with a cursor click for app screens; run studio_place_project_assets to do that again on the current script.",
    obj({
      projectId: S('Studio project id (from studio_list_projects)'),
      fileUrl: S('Direct https link to the picture or video file'),
      fileData: S('The file as base64 (instead of fileUrl)'),
      fileName: S('File name (optional)'),
      note: S('What it shows, e.g. "Brief card: pick skills and references"'),
      materialIds: A('Marketing library item ids (list_marketing_materials) to add, several at once (instead of fileUrl / fileData)'),
      productMediaIds: A('Product photo / video ids (get_product media ids) to add, several at once'),
      productIds: A('Product ids (search_products): adds the main photo of each product'),
    }, ['projectId']),
    WRITE,
  ),
  tool(
    'studio_create_asset_upload_link',
    'products.write',
    "A 30-minute link to upload one of the person's own pictures / clips (PNG / JPG / WebP, MP4 / MOV / WebM) to a Studio video straight from a shell, without base64 in the tool call: PUT the raw file to uploadUrl (the result has the exact curl command: curl -fS -X PUT -H 'Content-Type: application/octet-stream' --data-binary @file '<uploadUrl>'). The file is then added like studio_add_project_asset, with this note. Use it for any file on your machine bigger than a few KB.",
    obj({
      projectId: S('Studio project id (from studio_list_projects)'),
      fileName: S('File name, e.g. home-screen.png'),
      note: S('What it shows, e.g. "Brief card: pick skills and references"'),
    }, ['projectId']),
    WRITE,
  ),
  tool(
    'studio_update_project_asset',
    'products.write',
    "Change the note of one of a Studio video's own pictures / clips (what it shows; the AI reads it when placing files).",
    obj({ projectId: S('Studio project id'), key: S('Storage key from studio_list_project_assets'), note: S('New note (empty clears it)') }, ['projectId', 'key']),
    WRITE,
  ),
  tool(
    'studio_remove_project_asset',
    'products.write',
    'Remove one of a Studio video\'s own pictures / clips: it leaves the brief, its scenes and the edit (timeline), and the stored copy is deleted. Show which one and get a yes; needs confirm=true.',
    obj({ projectId: S('Studio project id'), key: S('Storage key from studio_list_project_assets'), confirm: B('Must be true') }, ['projectId', 'key', 'confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'studio_place_project_assets',
    'products.write',
    "Put a Studio video's own pictures / clips on its current script again without rewriting the script: Claude sees each file and picks the line, the part to show large and where a cursor clicks. Small AI cost (a few cents); tell the person and get a yes; needs confirm=true. Then run the B-roll plan / AI edit again so the scenes use them.",
    obj({ projectId: S('Studio project id'), confirm: B('Must be true') }, ['projectId', 'confirm']),
    OUTSIDE,
  ),
];
