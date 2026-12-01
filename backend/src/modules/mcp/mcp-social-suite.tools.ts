/**
 * Meta 360 social suite tools (Facebook + Instagram): insights, hashtag / public account
 * discovery, Instagram shop product tags, comment moderation, mentions and the DM reply window.
 * Dispatched by McpSocialSuiteExecutor; same services and permission (manage_marketing) as the
 * Social Media page.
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
const READ_META = { openWorldHint: true, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: true, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_SOCIAL_SUITE_TOOLS: McpToolDef[] = [
  tool(
    'get_social_insights',
    'products.read',
    'Social Insights for the connected Facebook Pages and Instagram accounts over the last N days (7–90, default 28): per account followers, new followers, reach, views, engagement, visits and a daily series; totals; the 10 best posts of both networks; the best weekday + hour to post in the business timezone (only once there are 6+ posts); and the enquiries, won deals and revenue that posts brought (tracked links). Each account has an "error" text when Meta shared no numbers (for example a missing read_insights permission). Cached 20 minutes; refresh=true reads Instagram from Meta again first.',
    obj({
      days: N('7–90, default 28'),
      refresh: B('True = read fresh numbers from Meta now (slower)'),
    }),
    READ_META,
  ),
  tool(
    'search_instagram_hashtag',
    'products.read',
    'Public Instagram posts for one hashtag (Instagram Public Content Access): kind "top" (default) or "recent", up to 30 posts with caption, likes, comments, link and time, plus average likes/comments and the other hashtags those posts use. Meta allows 30 different hashtags per week per account, so search with care; results are cached for an hour. Good posts can go to the comment queue with add_comment_post, or become a post idea with draft_post_from_public_post.',
    obj(
      {
        hashtag: S('One hashtag without spaces, with or without # (for example granite)'),
        kind: { type: 'string', enum: ['top', 'recent'] },
        refresh: B('True = skip the one-hour cache'),
      },
      ['hashtag'],
    ),
    READ_META,
  ),
  tool(
    'lookup_instagram_account',
    'products.read',
    'Look at any public Instagram business / creator account (Business Discovery): name, bio, website, followers, post count, the last 24 posts with likes and comments, average likes/comments, engagement rate, posts per week and the hashtags it uses most. Personal accounts cannot be read. To watch an account every week, add it with update_social_competitors instead.',
    obj(
      {
        username: S('Instagram username (with or without @) or the profile link'),
        refresh: B('True = skip the cache'),
      },
      ['username'],
    ),
    READ_META,
  ),
  tool(
    'draft_post_from_public_post',
    'products.write',
    'Write an AI post draft on the same subject as a public post found with search_instagram_hashtag or lookup_instagram_account, in the business\'s own voice with its own products (never a copy). Returns the draft text only; save it with social_create_post. Uses AI budget.',
    obj(
      {
        caption: S('Caption of the public post (the subject to write about)'),
        author: S('Username of the account that posted it (optional)'),
      },
      ['caption'],
    ),
    WRITE,
  ),
  tool(
    'get_instagram_shopping_status',
    'products.read',
    'Whether product tags can be added to Instagram posts: per connected Instagram account "eligible" (it has an approved Instagram shop), the shop catalogs, or the reason in plain words and what to do (no shop yet, connected with Instagram login only, missing permission). Check this before using productTags on a post.',
    obj({ instanceId: S('One Instagram account (instanceId from social_list_channels); omit for all') }),
    READ_META,
  ),
  tool(
    'search_instagram_shop_products',
    'products.read',
    'Search the Instagram shop catalog by product name to pick product tags for a post: productId (use it in social_create_post / social_update_post productTags), name, image, taggable (false = Meta has not approved the product yet) and crmProductId when the item was synced from a Leadhood product. Fails with the reason when the account has no approved shop.',
    obj({
      query: S('Product name or part of it; omit to list the first products'),
      instanceId: S('Instagram account (instanceId from social_list_channels); omit = the first account with a shop'),
      catalogId: S('Catalog id from get_instagram_shopping_status; omit = the first catalog'),
    }),
    READ_META,
  ),
  tool(
    'draft_social_comment_reply',
    'products.write',
    'Let the AI write a reply for one comment or mention from list_social_comments: publicText (goes under the comment) and privateText (private message asking for their WhatsApp number; empty when a private message is not possible). Nothing is sent: show the draft to the owner, then send it with reply_social_comment. draft is null with a reason when the comment needs no answer. Uses AI budget.',
    obj({ commentId: S('Comment id from list_social_comments') }, ['commentId']),
    WRITE,
  ),
  tool(
    'hide_social_comment',
    'products.write',
    'Hide a comment on one of the business\'s own Facebook / Instagram posts from the public (the author still sees it), or show it again with hidden=false. Use it for spam or abuse instead of deleting. Not possible for mentions. Confirm with the owner first.',
    obj(
      {
        commentId: S('Comment id from list_social_comments'),
        hidden: B('True = hide, false = show again (default true)'),
      },
      ['commentId'],
    ),
    WRITE,
  ),
  tool(
    'delete_social_comment',
    'products.write',
    'Delete a comment on one of the business\'s own Facebook / Instagram posts on Meta for good. This cannot be undone (hiding can). Needs confirm=true; show the comment to the owner and confirm first.',
    obj(
      {
        commentId: S('Comment id from list_social_comments'),
        confirm: B('Must be true'),
      },
      ['commentId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'sync_social_mentions',
    'products.write',
    'Read from Instagram the posts the business is tagged in and file new ones in the comments inbox (kind "tag"). @mentions in captions and comments arrive by themselves (kind "mention"). Read them with list_social_comments kind="mention" and answer with reply_social_comment (public reply only).',
    obj({}),
    WRITE,
  ),
  tool(
    'get_dm_reply_window',
    'inbox.read',
    'Where a Facebook Messenger / Instagram chat stands in Meta\'s reply window: state open (AI and team can reply, up to 24 hours after the customer\'s last message), team_only (24 hours to 7 days: only a team member can reply; Leadhood sends it with Meta\'s Human Agent tag automatically) or closed (over 7 days: nobody can reply until the customer writes again), with the two deadlines. A blocked send is marked failed on the message with this reason.',
    obj({ conversationId: S('Conversation id (uuid)') }, ['conversationId']),
    READ,
  ),
];
