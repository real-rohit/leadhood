/**
 * Blog tools (G11.4): the business's blog on its Leadhood site — write, edit, check, publish
 * everywhere (Leadhood site, its own own website (WordPress, Shopify, Ghost, Webflow, Blogger), a social draft) and measure.
 * G11.6 adds the website's own domain. Dispatched by McpBlogExecutor (mcp-blog.executor.ts). Same MANAGE_MARKETING permission as the app.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const A = (items: Record<string, unknown>, description: string) => ({
  type: 'array',
  items,
  description,
});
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
const OUTWARD = {
  openWorldHint: true,
  readOnlyHint: false,
  destructiveHint: false,
};
const DESTRUCTIVE = {
  openWorldHint: true,
  readOnlyHint: false,
  destructiveHint: true,
};

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const POST_FIELDS = {
  title: S('Post title (the H1)'),
  bodyHtml: S(
    'The post text as simple HTML: <h2>/<h3>, <p>, <ul>/<ol>, <strong>, <a href>, <blockquote>, <table>. It is cleaned before saving (no scripts or styles).',
  ),
  excerpt: S('Short summary (1–2 lines; shows on Google and on the blog list)'),
  slug: S('Address after /blog/ (letters, numbers and dashes)'),
  tags: A({ type: 'string' }, 'Up to 8 tags'),
  category: S('Primary category, e.g. "Kitchen guides"'),
  focusKeyphrase: S(
    'The search the post should come up for, e.g. "granite kitchen top"',
  ),
  seoTitle: S('Google title; may use %title% %sep% %site%'),
  seoDescription: S('Google description (120–155 characters)'),
};

export const MCP_BLOG_TOOLS: McpToolDef[] = [
  tool(
    'list_blog_posts',
    'blog.read',
    'The posts of the business blog (Leadhood site /blog): title, state (draft / scheduled / published), address, words, views, WhatsApp clicks, enquiries and sales, and its copy on the business website (WordPress/Shopify) if sent. Newest change first.',
    obj({ search: S('Part of the title (optional)') }),
    READ,
  ),
  tool(
    'get_blog_post',
    'blog.read',
    'One post with its text (HTML), SEO settings, category, author, "Fill in" lines left and where it was shared (website copy: draft / published there, with links).',
    obj({ postId: S('Id from list_blog_posts') }, ['postId']),
    READ,
  ),
  tool(
    'create_blog_post',
    'blog.write',
    'Write a new post as a DRAFT (nothing goes live). Use real facts of the business only; mark what the owner must add as "[Fill in: …]" (a post with Fill in lines cannot be published). Show the owner the title and outline first.',
    obj(POST_FIELDS, ['title']),
    WRITE,
  ),
  tool(
    'update_blog_post',
    'blog.write',
    'Change a post (only the fields you send). On a live post the change shows on the site at once, and the website copy is updated only by update_blog_post_everywhere. Show the owner the change first.',
    obj({ postId: S('Id from list_blog_posts'), ...POST_FIELDS }, ['postId']),
    WRITE,
  ),
  tool(
    'publish_blog_post',
    'blog.write',
    'Publish a post everywhere in one go: the Leadhood site (now, or at `at`), optionally the business website (WordPress, Shopify, Ghost, Webflow or Blogger: a draft there, or published with websiteMode "publish") and a social post draft. Refused while "Fill in" lines are left. ALWAYS show the owner what will go where and get a yes first.',
    obj(
      {
        postId: S('Id from list_blog_posts'),
        at: S('ISO date-time to schedule it; empty = now'),
        website: B(
          'Also send it to the connected own website (WordPress, Shopify, Ghost, Webflow, Blogger)',
        ),
        websiteMode: {
          type: 'string',
          enum: ['draft', 'publish'],
          description:
            'On the website: leave a draft (default: the business setting) or publish it there too',
        },
        social: B('Also make a social post draft (only when it goes live now)'),
      },
      ['postId'],
    ),
    OUTWARD,
  ),
  tool(
    'update_blog_post_everywhere',
    'blog.write',
    'After editing a live post: send the same text to its copy on the business website (it keeps its status there) and tell search engines. Ask the owner first when the website copy is live.',
    obj({ postId: S('Id from list_blog_posts') }, ['postId']),
    OUTWARD,
  ),
  tool(
    'unpublish_blog_post',
    'blog.write',
    'Take a post off the Leadhood site (back to a draft) and, with website: true, off the business website too (a draft there). Needs confirm: true after the owner said yes.',
    obj(
      {
        postId: S('Id from list_blog_posts'),
        website: B('Also unpublish the copy on the business website'),
        confirm: B('Must be true (the owner agreed)'),
      },
      ['postId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'get_blog_health',
    'blog.read',
    'Older posts that need work: losing Google clicks, set to the same keyphrase as another post, not linked from any other post, and broken outside links (checked weekly); plus links in/out per post.',
    obj({}),
    READ,
  ),
  tool(
    'get_blog_post_performance',
    'blog.read',
    'One live post measured: Google clicks by week and its place for the focus keyphrase (12 weeks), clicks in the last 4 weeks vs the 4 before, views, enquiries, sales, links in and out, and posts with the same keyphrase.',
    obj({ postId: S('Id from list_blog_posts') }, ['postId']),
    READ,
  ),
  tool(
    'get_blog_publishing_settings',
    'blog.read',
    'How the blog publishes: main address (articles live on the business website or the Leadhood site — the other copy points Google there), whether the Leadhood page of a post live on the website redirects there, website mode (draft or publish), the connected website, the RSS feed address, and the developer webhook address.',
    obj({}),
    READ,
  ),
  tool(
    'update_blog_publishing_settings',
    'blog.write',
    'Change how the blog publishes. Show the owner the change first.',
    obj({
      mainAddress: {
        type: 'string',
        enum: ['website', 'ventaiq'],
        description: 'Where articles live for Google',
      },
      websiteMode: {
        type: 'string',
        enum: ['draft', 'publish'],
        description:
          'On Publish: a draft on the website, or published there too',
      },
      redirectToWebsite: B(
        'When articles live on the website: the Leadhood page of a post that is live there sends readers on to it (permanent redirect)',
      ),
      webhookUrl: S(
        'https:// address told about published, updated and unpublished posts (empty to remove)',
      ),
      newSecret: B('Make a new signing secret (the old one stops working)'),
    }),
    WRITE,
  ),
  tool(
    'get_ai_search_status',
    'blog.read',
    "How the business shows up in AI answers (ChatGPT, Gemini, Perplexity, Claude, Copilot) — G12: whether AI companies may train on the site (AI answer engines are always let in), the site's robots.txt and llms.txt addresses with the llms.txt text, and the last 30 days of visits AI answers sent, per engine, with the WhatsApp / call / form contacts on those visits and the pages they landed on.",
    obj({}),
    READ,
  ),
  tool(
    'get_ai_answers',
    'blog.read',
    'How often AI answers name the business (G12.4): the questions it tracks (up to 20, asked every week to Gemini with Google Search, as a customer would ask), and for each the latest answer — named or not, in which place among the businesses named, whether its website was cited, the other businesses named and the sites cited. Also the share of questions where it is named and cited, week by week, the businesses AI names most instead, and the sites AI cites for these questions (places worth being listed on).',
    obj({}),
    READ,
  ),
  tool(
    'suggest_ai_questions',
    'blog.read',
    'Questions worth tracking in AI answers, from the Google searches the site shows up for, what customers ask in the inbox, and "best … in <city>" questions for the trade. Nothing is added.',
    obj({}),
    READ,
  ),
  tool(
    'add_ai_questions',
    'blog.write',
    'Track questions in AI answers (up to 20 in all). Write them as a customer would ask an AI assistant, without the business name. Each is asked every week, and each asking costs from the marketing AI budget. Show the owner the list and get a yes first.',
    obj(
      {
        questions: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 20,
          description: 'Questions, e.g. "Best granite supplier in Jaipur"',
        },
        confirm: B('true once the owner has said yes'),
      },
      ['questions'],
    ),
    WRITE,
  ),
  tool(
    'remove_ai_question',
    'blog.write',
    'Stop tracking one question in AI answers (its past answers go too). Ask the owner first.',
    obj(
      {
        questionId: S('The question id from get_ai_answers'),
        confirm: B('true once the owner has said yes'),
      },
      ['questionId'],
    ),
    WRITE,
  ),
  tool(
    'check_ai_answers_now',
    'blog.write',
    'Ask all tracked questions now instead of waiting for the weekly check (once a day; costs from the marketing AI budget; answers arrive in a few minutes — read them with get_ai_answers). Ask the owner first.',
    obj({ confirm: B('true once the owner has said yes') }),
    WRITE,
  ),
  tool(
    'get_website_ai_readiness',
    'blog.read',
    "Whether the business's own website (WordPress, Shopify or any site) is ready for AI answers (G12.5), from the latest website check: which AI crawlers its robots.txt lets in (Googlebot for AI Overviews, Bingbot for Copilot, OAI-SearchBot for ChatGPT, Claude-SearchBot, PerplexityBot, Applebot) and which training crawlers it blocks, whether a firewall turns AI crawlers away, whether it has llms.txt, business / FAQ / article structured data, the fixes in order, a 0–100 score, and a ready llms.txt to upload when it has none.",
    obj({}),
    READ,
  ),
  tool(
    'check_website_for_ai',
    'blog.write',
    "Run the website check on the business's own website now (about a minute, a few times a day, free); its AI section is read with get_website_ai_readiness. Ask the owner first.",
    obj(
      {
        url: S(
          'The website address; empty = the connected website or the last one checked',
        ),
        confirm: B('true once the owner has said yes'),
      },
      [],
    ),
    WRITE,
  ),
  tool(
    'get_ai_listings',
    'blog.read',
    'The business on the sites AI answers read (G12.6): Google Business Profile, Bing Places, Apple Business Connect, JustDial, IndiaMART, TradeIndia, Sulekha, Facebook, Instagram, YouTube, LinkedIn, and the sites AI cited for its tracked questions. For each: listed / to do / not needed, the profile link, how often AI cited it, and whether the page shows the same name, phone and city. Also the name, phones and city listings should show.',
    obj({}),
    READ,
  ),
  tool(
    'set_ai_listing',
    'blog.write',
    'Save a listing: the profile link on a site (it is checked for the name, phone and city), or mark the site to do / not needed. Show the owner the change and get a yes first.',
    obj(
      {
        site: S(
          'The site key from get_ai_listings (e.g. google, justdial) or a cited domain',
        ),
        url: S('The profile page address on that site (empty to remove)'),
        status: {
          type: 'string',
          enum: ['todo', 'listed', 'skip'],
          description: 'listed, to do, or not needed',
        },
        confirm: B('true once the owner has said yes'),
      },
      ['site'],
    ),
    WRITE,
  ),
  tool(
    'check_ai_listings',
    'blog.write',
    'Open every saved listing again and check it shows the same name, phone and city (once an hour).',
    obj({}),
    WRITE,
  ),
  tool(
    'set_ai_training',
    'blog.write',
    'Let AI companies train their models on the website, or ask them not to (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, Meta, Common Crawl…). AI answer engines (ChatGPT search, Claude, Perplexity) and Google stay allowed either way. Show the owner the change and get a yes first.',
    obj(
      {
        aiTraining: {
          type: 'string',
          enum: ['allow', 'block'],
          description: 'allow, or block AI model training',
        },
        confirm: B('true once the owner has said yes'),
      },
      ['aiTraining'],
    ),
    WRITE,
  ),
  tool(
    'get_site_domain',
    'blog.read',
    "The website's own domain (G11.6): the domain, where its setup stands (waiting_dns, certificate, live), the problem in plain words, and the DNS records the owner adds (a CNAME to the Leadhood address, or for company.com an A record plus a TXT record).",
    obj({}),
    READ,
  ),
  tool(
    'set_site_domain',
    'blog.write',
    "Put the website on the business's own domain, then check it. Owner/admin only. mode host: the whole site at blog.company.com or www.company.com (returns the DNS records; once live the Leadhood address redirects there). mode path: only the blog at company.com/blog, through the company's own server or a Cloudflare Worker (returns where to forward /blog and /_next/; once live, canonicals, sitemap and post links use company.com/blog). Needs confirm: true after the owner said yes.",
    obj(
      {
        domain: S(
          'The domain, like blog.company.com, or company.com for mode path',
        ),
        mode: {
          type: 'string',
          enum: ['host', 'path'],
          description:
            'host (default): the whole site on the domain via one DNS record. path: only the blog, at company.com/blog, forwarded by the company server or a Cloudflare Worker (returns the setup steps).',
        },
        confirm: B('Must be true (the owner agreed)'),
      },
      ['domain', 'confirm'],
    ),
    OUTWARD,
  ),
  tool(
    'check_site_domain',
    'blog.write',
    'Check the own domain now (DNS, certificate, does it open this site) and save where it stands. Leadhood also checks every 10 minutes.',
    obj({}),
    WRITE,
  ),
  tool(
    'remove_site_domain',
    'blog.write',
    'Stop using the own domain: the website goes back to its Leadhood address. Owner/admin only. Needs confirm: true after the owner said yes.',
    obj({ confirm: B('Must be true (the owner agreed)') }, ['confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'get_blog_website',
    'blog.read',
    "The business's own website or blog that posts publish to (G11.5: WordPress, Shopify, Ghost, Webflow or Blogger): platform, address, whether the login still works (and the problem in plain words), the SEO plugin, and how the last import of its existing posts went. The login itself is connected in the app (Blog → Publishing settings), never over MCP.",
    obj({}),
    READ,
  ),
  tool(
    'check_blog_website_connection',
    'blog.write',
    'Log in to the connected website again and say whether publishing there works now (saves the result).',
    obj({}),
    WRITE,
  ),
  tool(
    'import_blog_posts_from_website',
    'blog.write',
    'Bring the posts already live on the connected website (WordPress, Shopify, Ghost, Webflow, Blogger) into Leadhood (up to 300, newest first; ones already here are skipped). Each becomes a live Leadhood post linked to the original (its canonical points there), so link suggestions, the blog check and "update everywhere" cover them. Runs in the background: check progress with get_blog_website. Needs confirm: true after the owner said yes.',
    obj({ confirm: B('Must be true (the owner agreed)') }, ['confirm']),
    WRITE,
  ),
];
