/**
 * Social comments → DM → WhatsApp pipeline tools. Dispatched by McpSocialCommentsExecutor; same
 * service and permission (manage_marketing) as Social Media → Comments.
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
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_SOCIAL_COMMENTS_TOOLS: McpToolDef[] = [
  tool(
    'get_comment_pipeline_settings',
    'products.read',
    'Instagram / Facebook comment pipeline settings: createLeads + mode (intent | all), autoReply (enabled, mode ai | template, fixed texts), whatsappHandoff (enabled, instanceId = WhatsApp number that sends the first message once a customer shares a phone in an Instagram/Facebook chat), the WhatsApp Web / DoubleTick numbers that can be picked, the DoubleTick first-message template status (handoffTemplate), and the last backfill result.',
    obj({}),
    READ,
  ),
  tool(
    'update_comment_pipeline_settings',
    'products.write',
    'Change the comment pipeline. Only fields given change. autoReply.mode "ai" = the AI decides per comment if it is a possible buyer, replies publicly ("sent you a DM") and sends a private message asking for their WhatsApp number; "template" = fixed publicText/privateText ({name} = first name). whatsappHandoff: enabled + instanceId (a number from get_comment_pipeline_settings; keep AI on for it). A WhatsApp Web number sends an AI-written first message; a DoubleTick number sends the "social_chat_handoff" template, which is made and sent to Meta once when the number is saved — hand-offs wait until Meta approves it. Applies to every Instagram/Facebook chat. Confirm with the owner before switching auto replies or the hand-off on.',
    obj({
      createLeads: B('Turn enquiry comments into leads'),
      mode: { type: 'string', enum: ['intent', 'all'], description: 'intent = only enquiries; all = every real comment' },
      autoReply: obj({
        enabled: B('Reply automatically'),
        mode: { type: 'string', enum: ['ai', 'template'] },
        publicText: S('Fixed public reply (template mode)'),
        privateText: S('Fixed private message (template mode)'),
      }),
      whatsappHandoff: obj({
        enabled: B('Move Instagram/Facebook chats to WhatsApp when the customer shares a number'),
        instanceId: S('WhatsApp number id (whatsapp_instances.id) that sends the first message'),
      }),
    }),
    WRITE,
  ),
  tool(
    'list_social_comments',
    'products.read',
    'Comments inbox: comments on connected Instagram / Facebook posts, plus Instagram mentions (kind "mention" = someone @mentioned the business in a caption or comment, "tag" = a photo the business is tagged in; refresh those with sync_social_mentions). Each row has intent (lead / question / other), found size/budget/phone, status (new / handled / ignored), hidden flag, linked lead, public and private replies sent, and errors.',
    obj({
      status: { type: 'string', enum: ['new', 'handled', 'ignored', 'all'] },
      intent: { type: 'string', enum: ['lead', 'question', 'other'] },
      channel: { type: 'string', enum: ['facebook', 'instagram'] },
      kind: { type: 'string', enum: ['comment', 'mention'], description: 'comment = on our own posts; mention = @mentions and tagged photos' },
      limit: N('1–100, default 50'),
      offset: N('Skip this many'),
    }),
    READ,
  ),
  tool(
    'reply_social_comment',
    'products.write',
    'Answer one comment: publicText goes under the comment, privateText as a private message (one per comment, within 7 days; it opens the DM chat on the comment\'s lead). Confirm the text with the owner first.',
    obj(
      {
        commentId: S('Comment id from list_social_comments'),
        publicText: S('Public reply'),
        privateText: S('Private message'),
      },
      ['commentId'],
    ),
    WRITE,
  ),
  tool(
    'backfill_social_comments',
    'products.write',
    'Fetch unanswered comments from the last N days (1–30, default 7) on connected Instagram/Facebook posts and handle them with the current pipeline settings (lead, AI replies; private messages only under 7 days). Runs in the background; read the result with get_comment_pipeline_settings after a minute.',
    obj({ days: N('1–30, default 7') }),
    WRITE,
  ),
];
