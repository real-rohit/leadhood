/**
 * Social media posts — Facebook / Instagram / LinkedIn / YouTube publishing (Social Media → Posts).
 * Dispatched by McpSocialPostsExecutor (mcp-social-posts.executor.ts); same service and the
 * manage_marketing permission as the web page. Owner/admin approve and change settings.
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
const DESTRUCTIVE = { openWorldHint: true, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const POST_ID = S('Post id (uuid) from social_list_posts');

const POST_FIELDS = {
  caption: S('Post text (up to 63206 characters)'),
  marketingMaterialIds: {
    type: 'array',
    items: { type: 'string' },
    description:
      'Photos/videos from the marketing library (ids from list_marketing_materials), in display order, at most 10. Replaces the post media.',
  },
  targets: {
    type: 'array',
    description:
      'Accounts to post to (from social_list_channels), at most 20. Replaces the post targets.',
    items: {
      type: 'object',
      properties: {
        channel: { type: 'string', enum: ['facebook', 'instagram', 'linkedin', 'youtube'] },
        instanceId: S('Account id (instanceId) from social_list_channels'),
        captionOverride: S('Different text for this account only (optional; null = use the main caption)'),
      },
      required: ['channel', 'instanceId'],
    },
  },
  scheduledAt: S('When to publish (ISO date-time). Null or a past time = as soon as it is scheduled/approved.'),
  trackedLink: B('False = publish without the tracked "chat on WhatsApp" line (default true)'),
  placement: {
    type: 'string',
    enum: ['feed', 'story', 'reel'],
    description: 'Where it is posted on Facebook / Instagram: feed (default; several photos = carousel), story or reel. A story or reel takes exactly one photo or video; a reel needs a video.',
  },
  firstComment: S('Posted as the first comment right after the post goes live on Facebook / Instagram (good for hashtags or a link; not for stories). Empty string or null = none.'),
  productTags: {
    type: 'array',
    description:
      'Instagram shop products to tag on the post, at most 5. Only works when the Instagram account has an approved shop: check get_instagram_shopping_status first and take productId from search_instagram_shop_products. Empty list = no tags.',
    items: {
      type: 'object',
      properties: {
        productId: S('Meta catalog product id from search_instagram_shop_products'),
        name: S('Product name (shown in Leadhood only)'),
        x: { type: 'number', description: 'Tag position on a photo, 0–1 from the left (optional)' },
        y: { type: 'number', description: 'Tag position on a photo, 0–1 from the top (optional)' },
      },
      required: ['productId'],
    },
  },
};

export const MCP_SOCIAL_POST_TOOLS: McpToolDef[] = [
  tool(
    'social_list_channels',
    'products.read',
    'Facebook Pages, Instagram accounts, LinkedIn profiles/pages and YouTube channels this workspace can post to: channel, instanceId (use it in post targets), name, handle, status and connected. Connecting a new account is done on the web page (Social Media → Accounts).',
    obj({}),
    READ,
  ),
  tool(
    'social_get_settings',
    'products.read',
    'Social posting settings: requireApproval (posts by members who are not owner/admin wait for approval), trackedLinks (add a tracked "chat on WhatsApp" link), whatsappNumber, opsDraftForms (operations forms that make draft posts) and reviewRequests (enabled, delayDays, message, templateId).',
    obj({}),
    READ,
  ),
  tool(
    'social_update_settings',
    'settings.write',
    'Change social posting settings (owner or admin only). Only fields given change. Switching requireApproval off lets every marketing member publish without review, so confirm with the owner first.',
    obj({
      requireApproval: B('Posts by non owner/admin members wait for an owner/admin to approve'),
      trackedLinks: B('Add a tracked "chat on WhatsApp" link to every published post'),
      weeklyReport: B('Send owners/admins a Monday-morning WhatsApp + bell report: posts, Status, comments and the enquiries they brought'),
      whatsappNumber: S('WhatsApp number with country code for the tracked link, e.g. 91 98765 43210 (null or empty = clear)'),
      opsDraftForms: {
        type: 'array',
        items: { type: 'string' },
        description: 'Operations form ids (uuid) whose submissions make draft posts, at most 20. Replaces the list.',
      },
      reviewRequests: {
        type: 'object',
        description: 'Review request messages after a sale; only fields given change.',
        properties: {
          enabled: B('Send review requests'),
          delayDays: N('Days after the sale, 1-30'),
          message: S('Message text, up to 1000 characters'),
          templateId: S('Approved WhatsApp template id (uuid) for closed chat windows; null = none'),
        },
      },
    }),
    WRITE,
  ),
  tool(
    'social_list_posts',
    'products.read',
    'Social posts, newest first, with their targets (per account status, permalink, error). Filter by status (comma list of draft, pending_approval, scheduled, publishing, published, partially_published, failed, cancelled) and/or a date range on the scheduled/published time.',
    obj({
      status: S('Comma-separated statuses, e.g. "pending_approval,scheduled"'),
      from: S('From date-time (ISO)'),
      to: S('To date-time (ISO)'),
      limit: N('Page size 1-500 (default 500)'),
    }),
    READ,
  ),
  tool(
    'social_get_post',
    'products.read',
    'One social post with its caption, media, schedule, status, approval and per account targets.',
    obj({ postId: POST_ID }, ['postId']),
    READ,
  ),
  tool(
    'social_create_post',
    'products.write',
    'Create a draft social post (nothing is published yet). Media comes from the marketing library; targets from social_list_channels. Send it on its way with social_submit_post.',
    obj(POST_FIELDS),
    WRITE,
  ),
  tool(
    'social_update_post',
    'products.write',
    'Edit a social post that is not published. Only fields given change; media and targets are replaced when given. A post waiting for approval or its time goes back to draft and must be submitted again.',
    obj({ postId: POST_ID, ...POST_FIELDS }, ['postId']),
    WRITE,
  ),
  tool(
    'social_delete_post',
    'products.write',
    'Delete a social post for good (not one that is publishing right now). Already published posts stay on the social accounts. Needs confirm=true; confirm with the owner first.',
    obj({ postId: POST_ID, confirm: B('Must be true') }, ['postId', 'confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'social_submit_post',
    'products.write',
    'Submit a draft/failed/cancelled post. For owner/admin (or when approval is off) it is scheduled and then published PUBLICLY at scheduledAt (or right away); for other members it goes to the approval queue. Confirm the text, accounts and time with the owner first.',
    obj({
      postId: POST_ID,
      scheduledAt: S('Publish time (ISO date-time); null = as soon as possible; omit = keep the saved time'),
    }, ['postId']),
    WRITE,
  ),
  tool(
    'social_approve_post',
    'products.write',
    'Approve a post waiting for approval (owner or admin only). It is scheduled and then published PUBLICLY at its time (or right away). Confirm with the owner first.',
    obj({ postId: POST_ID }, ['postId']),
    WRITE,
  ),
  tool(
    'social_reject_post',
    'products.write',
    'Send a post waiting for approval back to draft with a reason (owner or admin only); the author is notified.',
    obj({ postId: POST_ID, reason: S('What to change, up to 2000 characters (optional)') }, ['postId']),
    WRITE,
  ),
  tool(
    'social_unschedule_post',
    'products.write',
    'Take a scheduled post, or one waiting for approval, back to draft so it is not published.',
    obj({ postId: POST_ID }, ['postId']),
    WRITE,
  ),
  tool(
    'social_retry_post',
    'products.write',
    'Retry a failed or partly published post: only the accounts that failed are published again, PUBLICLY and right away. Confirm with the owner first.',
    obj({ postId: POST_ID }, ['postId']),
    WRITE,
  ),
];
