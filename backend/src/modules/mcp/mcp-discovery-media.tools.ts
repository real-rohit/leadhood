/**
 * Discovery engine v2, photo / voice note / video (package D4) over MCP (dispatched by
 * McpDiscoveryMediaExecutor). Same services and owner / admin rules as AI Orchestration →
 * Product discovery → "Photo, voice note and video".
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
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
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};

export const MCP_DISCOVERY_MEDIA_TOOLS: McpToolDef[] = [
  {
    name: 'get_discovery_media_settings',
    scope: 'products.read',
    description:
      'Settings of how the new product search (engine v2) reads customer photos, voice notes and videos: on/off, photo-kind check (Gemini decision model or the photo model) and its words per kind, crop, attribute reading, how many lots and photos per lot are compared, who gives the verdict, voice-note name correction, audio embedding, customer video frames, product-video indexing. Also says whether engine v2 itself is on (the steps only reach customers when both are on).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_discovery_media_settings',
    scope: 'products.write',
    description:
      'Owner / admin only. Change the photo, voice note and video settings of the new product search. Fields: enabled, kindPreset (natural_stone | general), kindDescriptions {close_up, in_use, screenshot, not_product}, kindClassifier (decision | vision), notProductMinConfidence (0.3-0.95), cropToProduct, readAttributes, candidates (3-20), verdictCandidates (1-8), photosPerCandidate (1-6), verdictBy (decision | vision), visionModel (Gemini id or empty), voiceCorrection, voiceAudioEmbedding, customerVideo, customerVideoFrames (1-6), productVideoFrames (1-12), productVideoDirect, defaultBudgetUsd (0.5-15). Only the fields given change. Show the change and ask first; turning enabled on needs confirm: true.',
    inputSchema: obj({
      enabled: B('Steps run for customer media (engine v2 must also be on)'),
      kindPreset: S('natural_stone | general'),
      kindDescriptions: {
        type: 'object',
        description:
          'Own words per kind: close_up, in_use, screenshot, not_product (empty string = preset words)',
      },
      kindClassifier: S('decision | vision'),
      notProductMinConfidence: N(
        'A not-a-product answer stops the search only at this confidence or above',
      ),
      cropToProduct: B('Search the product crop too'),
      readAttributes: B('Read attributes from the photo'),
      candidates: N('Lots taken from the image search (3-20)'),
      verdictCandidates: N('Lots the verdict model compares (1-8)'),
      photosPerCandidate: N('Photos of each lot compared (1-6)'),
      verdictBy: S('decision | vision'),
      visionModel: S('Gemini model id, or empty for the photo-reading model'),
      voiceCorrection: B('Correct product names in voice-note transcripts'),
      voiceAudioEmbedding: B('Also search by the voice note audio'),
      customerVideo: B('Read customer videos'),
      customerVideoFrames: N(
        'Frames of a customer video put through the photo path (1-6)',
      ),
      productVideoFrames: N('Frames sampled from each product video (1-12)'),
      productVideoDirect: B('Also embed each product video directly'),
      defaultBudgetUsd: N('Default product-video run budget, USD'),
      confirm: B('Must be true to switch enabled on'),
    }),
    annotations: WRITE,
  },
  {
    name: 'test_media_product_search',
    scope: 'products.read',
    description:
      'Test a customer photo, voice note or video the way the new product search would read it. Nothing is sent to anyone and nothing is saved. Give one of: photo / audio / video (https link, storage key, or data URL), or a transcript. Optional stated: { values: [{ key, value, standing: said | inferred }], priceMax } = what the customer already said in words (a photo never overrides it). Returns the photo kind (a not-a-product photo is not searched), the attributes read, the lots compared with verdict same / very_similar / similar / different and their evidence and differences, the wording rule, the corrected voice text, video frames, time and cost. Costs a little AI spend.',
    inputSchema: obj({
      photo: S('Photo: https link, storage key or data URL'),
      audio: S('Voice note: https link, storage key or data URL'),
      transcript: S('Transcript of the voice note (skips speech-to-text)'),
      video: S('Video: https link, storage key or data URL'),
      text: S("The customer's words with the media"),
      stated: {
        type: 'object',
        description:
          'What the customer stated in words: { values: [{ key, value, standing }], priceMax, priceMin }',
      },
    }),
    annotations: READ,
  },
  {
    name: 'estimate_product_video_index',
    scope: 'products.read',
    description:
      'How many products have videos, how many frame vectors a product-video indexing run would make, and its estimated cost. Free.',
    inputSchema: obj({
      onlyMissing: B('Only products whose videos were never indexed'),
      limit: N('At most this many products'),
    }),
    annotations: READ,
  },
  {
    name: 'start_product_video_index',
    scope: 'products.write',
    description:
      'Owner / admin only. Sample frames from product videos into extra photo vectors so customer photos can match them (and optionally one vector per video). dryRun: true only plans it (free). A real run spends AI budget (budgetUsd, at most 15), needs the photo/voice/video steps switched on and confirm: true. Resumable. Show the estimate and ask first.',
    inputSchema: obj({
      dryRun: B('Plan only, no AI calls'),
      budgetUsd: N('Budget of this run, USD (at most 15)'),
      onlyMissing: B('Only products whose videos were never indexed'),
      limit: N('At most this many products'),
      productIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Only these products',
      },
      confirm: B('Must be true for a real run'),
    }),
    annotations: WRITE,
  },
  {
    name: 'get_product_video_index',
    scope: 'products.read',
    description:
      'One product-video indexing run (by id) with progress, spend and counts, or the last runs when no id is given.',
    inputSchema: obj({ id: S('Run id (optional)') }),
    annotations: READ,
  },
  {
    name: 'control_product_video_index',
    scope: 'products.write',
    description:
      'Owner / admin only: pause, resume or cancel a product-video indexing run. Resume continues where it stopped. Ask first.',
    inputSchema: obj(
      { id: S('Run id'), action: S('pause | resume | cancel') },
      ['id', 'action'],
    ),
    annotations: WRITE,
  },
];
