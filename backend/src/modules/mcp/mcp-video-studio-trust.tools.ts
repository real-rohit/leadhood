/**
 * Video Studio trust tools (PRD v2.1) over MCP, same permission as the app (manage_marketing):
 * consent records (FR-29), moving an avatar to another name (FR-23), brand / pronunciation words
 * and the caption word fix (FR-32), and the WhatsApp-ready copy of a video (FR-33). Dispatched
 * by McpVideoStudioExecutor; hidden while the org's Video Studio is off.
 */
import { BadRequestException } from '@nestjs/common';
import type { McpToolDef } from './mcp-tools.catalog.js';
import type { StudioActor } from '../video-studio/video-studio.service.js';
import type { StudioAvatarsService } from '../video-studio/studio-avatars.service.js';
import type { StudioConsentsService } from '../video-studio/studio-consents.service.js';
import type { StudioDictionaryService } from '../video-studio/studio-dictionary.service.js';
import type { StudioWhatsappService } from '../video-studio/studio-whatsapp.service.js';

const S = (description: string) => ({ type: 'string', description });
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
const OUTSIDE = {
  openWorldHint: true,
  readOnlyHint: false,
  destructiveHint: false,
};

const ENTRY = {
  type: 'object',
  properties: {
    word: S('How the word is written in captions, e.g. "Leadhood"'),
    say: S('How the AI voice should say it, e.g. "Venta I Q" (optional)'),
    heard: {
      type: 'array',
      items: { type: 'string' },
      description: 'Wrong spellings to correct in captions, e.g. ["venta iq"]',
    },
  },
  required: ['word'],
};

export const MCP_STUDIO_TRUST_TOOLS: McpToolDef[] = [
  {
    name: 'studio_record_consent',
    scope: 'products.write',
    description:
      'Record the consent of a real person before an avatar or digital twin of them is made (needed for a photo or 3D avatar and for create_heygen_digital_twin): personName, purpose (what the avatar will be used for) and fileUrl, a public https link to a photo of the signed consent, a PDF, or a short video / voice note of the person saying they agree (at most 25 MB). Returns the consent id to pass as consentId. Show the person the name and purpose and get a yes first.',
    inputSchema: obj(
      {
        personName: S('Name of the person who agreed'),
        purpose: S('What the avatar / twin will be used for'),
        subjectKind: { type: 'string', enum: ['avatar', 'twin', 'voice'] },
        fileUrl: S(
          'Public https link to the consent photo, PDF, video or voice note',
        ),
      },
      ['personName', 'purpose', 'fileUrl'],
    ),
    annotations: OUTSIDE,
  },
  {
    name: 'studio_list_consents',
    scope: 'products.read',
    description:
      'Consent records of the org (owner / admin all; a member their own): person name, purpose, when, who recorded it and whether the consent file is there. Use the id as consentId.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'studio_transfer_avatar',
    scope: 'products.write',
    description:
      'Move a member\'s saved avatar into another name in the same org ("take it in my name"): owner or admin only; toUserId = the new member (default: the caller). The consent record goes with the avatar and the move is written on it. Name the avatar and both members to the person and get a yes first.',
    inputSchema: obj(
      {
        avatarId: S('A saved avatar id (id in studio_list_avatars)'),
        toUserId: S('Member user id to move it to (default: the caller)'),
      },
      ['avatarId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'studio_get_dictionary',
    scope: 'products.read',
    description:
      "The org's brand / pronunciation words for Video Studio (entries: word = how captions write it, say = how the AI voice says it, heard = wrong spellings corrected in captions) and the Leadhood-wide list (platformEntries) every org gets.",
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'studio_update_dictionary',
    scope: 'products.write',
    description:
      "Replace the org's brand / pronunciation words (owner / admin): entries [{ word, say?, heard? }], at most 300. The AI voice reads `say`, captions write `word` and fix the `heard` spellings, from the next AI edit on. Show the whole new list and get a yes first.",
    inputSchema: obj({ entries: { type: 'array', items: ENTRY } }, ['entries']),
    annotations: WRITE,
  },
  {
    name: 'studio_fix_caption_word',
    scope: 'products.write',
    description:
      'Fix a caption word in one video: every caption word that reads `from` (a word or a phrase of up to 4 words) becomes `to`; the next render shows it. For an owner / admin the fix is also remembered in the brand words (remember=false to skip). Show the change and get a yes first.',
    inputSchema: obj(
      {
        projectId: S('Studio project id (from studio_list_projects)'),
        from: S('The word as the captions show it now'),
        to: S('How it should be written'),
        remember: B('false = only this video, not the brand words'),
      },
      ['projectId', 'from', 'to'],
    ),
    annotations: WRITE,
  },
  {
    name: 'studio_whatsapp_file',
    scope: 'products.write',
    description:
      'The finished video ready for WhatsApp or a Status: a 9:16 MP4 of at most 16 MB (made once from the final render when it is bigger or not vertical; nothing is charged). Returns url, sizeBytes and waLink (a wa.me link with the video link). Nothing is sent: the person sends it from their phone.',
    inputSchema: obj(
      { projectId: S('Studio project id (from studio_list_projects)') },
      ['projectId'],
    ),
    annotations: WRITE,
  },
];

export const STUDIO_TRUST_TOOL_NAMES = new Set(
  MCP_STUDIO_TRUST_TOOLS.map((t) => t.name),
);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (v: unknown, field: string): string => {
  if (typeof v !== 'string' || !UUID.test(v))
    throw new BadRequestException(`${field} must be an id`);
  return v;
};
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export interface StudioTrustServices {
  avatars?: StudioAvatarsService;
  consents?: StudioConsentsService;
  dictionary?: StudioDictionaryService;
  whatsapp?: StudioWhatsappService;
}

export async function dispatchStudioTrustTool(
  s: StudioTrustServices,
  org: string,
  who: StudioActor,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const need = <T>(svc: T | undefined): T => {
    if (!svc)
      throw new BadRequestException(
        'This Video Studio tool is not available on this server.',
      );
    return svc;
  };
  switch (name) {
    case 'studio_record_consent':
      return need(s.consents).createFromUrl(org, who, {
        personName: args.personName,
        purpose: args.purpose,
        subjectKind: args.subjectKind,
        fileUrl: args.fileUrl,
      });
    case 'studio_list_consents':
      return need(s.consents).list(org, who);
    case 'studio_transfer_avatar':
      return need(s.avatars).transfer(org, who, id(args.avatarId, 'avatarId'), {
        toUserId:
          args.toUserId === undefined || args.toUserId === null
            ? undefined
            : id(args.toUserId, 'toUserId'),
      });
    case 'studio_get_dictionary':
      return need(s.dictionary).view(org, who);
    case 'studio_update_dictionary':
      if (!Array.isArray(args.entries))
        throw new BadRequestException('entries must be a list');
      return need(s.dictionary).saveOrg(org, who, args.entries);
    case 'studio_fix_caption_word': {
      const from = str(args.from);
      const to = str(args.to);
      if (!from || !to)
        throw new BadRequestException('from and to are required');
      const out = await need(s.dictionary).fixCaptionWord(
        org,
        who,
        id(args.projectId, 'projectId'),
        {
          from,
          to,
          remember: args.remember,
        },
      );
      return { changed: out.changed, remembered: out.remembered };
    }
    case 'studio_whatsapp_file':
      return need(s.whatsapp).exportFile(org, id(args.projectId, 'projectId'));
  }
  throw new BadRequestException(`Unknown tool ${name}`);
}
