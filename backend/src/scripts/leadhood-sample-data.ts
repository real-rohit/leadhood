/**
 * Leadhood: a sample workspace full of made-up data, for demos and for clicking around locally.
 * Creates an owner and two sales agents who can log in, then fills the workspace with services,
 * three finished hunts (companies, buying signals, agent steps), a pipeline of leads with notes,
 * WhatsApp chats and tasks. Nothing calls Scrapingdog, Claude or WhatsApp.
 *
 * Usage (from backend/, after `npm run db:migrate`):
 *   npm run seed:leadhood-sample
 * Options:
 *   --email <address>      the owner's login, default sample@leadhood.local
 *   --password <password>  for all three logins, default: a random one, printed once
 *
 * Everything is fictional: .example websites, example.com emails, +91 555… phone numbers
 * (not a mobile range in India). Refuses to run against anything but a local database, and
 * refuses an owner email that already has an account. One transaction: all or nothing.
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray } from 'drizzle-orm';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomUUID } from 'node:crypto';
import * as schema from '../core/database/schema/index.js';
import { organizations } from '../core/database/schema/organizations.js';
import { users } from '../core/database/schema/users.js';
import { organizationMemberships } from '../core/database/schema/organization_memberships.js';
import { leadNotes, leadStages, leads } from '../core/database/schema/leads.js';
import { productCategories, products } from '../core/database/schema/products.js';
import { conversations, messages } from '../core/database/schema/conversations.js';
import { tasks } from '../core/database/schema/tasks.js';
import { prospectCompanies, prospectLists } from '../core/database/schema/prospecting.js';
import { huntEvents, prospectSignals, type SignalType } from '../core/database/schema/leadhood.js';
import { seedNewOrganization } from '../shared/utils/organization-provisioning.util.js';
import { buildTrialSettings } from '../modules/onboarding/subscription.util.js';
import { buildOrganizationSlug } from '../shared/utils/organization-slug.util.js';
import { intentScore, nameKey } from '../modules/prospecting/hunt/intent.util.js';

dotenv.config({ quiet: true });

const ORG_NAME = 'Leadhood Sample Agency';
const DAY = 24 * 60 * 60 * 1000;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Same data on every run (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)],
    chance: (p: number) => next() < p,
  };
}

const slugify = (s: string) =>
  s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ── What the sample agency sells ─────────────────────────────────────────────
const CATALOG: Array<{ category: string; items: Array<[string, number, 'fixed' | 'recurring' | 'unit', string, string]> }> = [
  {
    category: 'Websites',
    items: [
      ['Website rebuild (up to 10 pages)', 85000, 'fixed', 'project', 'Fast, mobile-first rebuild with booking or enquiry forms.'],
      ['Landing page', 18000, 'fixed', 'page', 'One page built for a single campaign or offer.'],
      ['Website care plan', 6000, 'recurring', 'month', 'Updates, backups, uptime checks and small changes.'],
      ['Speed and Core Web Vitals fix', 22000, 'fixed', 'project', 'Get the site loading in under 2 seconds on mobile.'],
    ],
  },
  {
    category: 'Search (SEO)',
    items: [
      ['Local SEO and Google Business Profile', 15000, 'recurring', 'month', 'Rank in the map pack for "near me" searches.'],
      ['SEO audit', 12000, 'fixed', 'report', 'What stops the site ranking, in priority order.'],
      ['Content writing (4 articles)', 16000, 'recurring', 'month', 'Articles written for the searches buyers make.'],
      ['AI answer visibility check', 9000, 'fixed', 'report', 'Does ChatGPT, Gemini or Google AI Overview name you?'],
    ],
  },
  {
    category: 'Ads',
    items: [
      ['Google Ads management', 20000, 'recurring', 'month', 'Search and Performance Max, managed weekly.'],
      ['Meta Ads management', 18000, 'recurring', 'month', 'Instagram and Facebook campaigns with creative testing.'],
      ['Ad creative pack (12 creatives)', 14000, 'fixed', 'pack', 'Static and short video ads in every placement size.'],
    ],
  },
  {
    category: 'Social media',
    items: [
      ['Instagram management', 25000, 'recurring', 'month', '16 posts and 12 reels a month, with captions.'],
      ['Reels production day', 30000, 'fixed', 'day', 'One shoot day, 10 edited reels.'],
      ['Influencer campaign', 60000, 'fixed', 'campaign', '10–15 micro-influencers, briefed and tracked.'],
    ],
  },
  {
    category: 'Reputation',
    items: [
      ['Review growth programme', 8000, 'recurring', 'month', 'WhatsApp review requests after every visit or order.'],
      ['Review reply service', 5000, 'recurring', 'month', 'Every Google review answered within a day.'],
    ],
  },
  {
    category: 'Hiring help',
    items: [
      ['Marketing hire: freelance cover', 45000, 'recurring', 'month', 'A senior marketer while you hire full time.'],
      ['Marketing team setup', 35000, 'fixed', 'project', 'Roles, tools and a 90-day plan for a new team.'],
    ],
  },
];

// ── Hunts: the three Leadhood demo queries, with made-up companies ───────────
type SignalSeed = [SignalType, string, number];
const HUNTS: Array<{
  query: string;
  city: string;
  industry: string;
  maxCompanies: number;
  creditBudget: number;
  summary: string;
  companies: Array<{ name: string; signals: SignalSeed[]; rating?: number; reviews?: number; size?: string }>;
}> = [
  {
    query: 'D2C skincare brands in Jaipur hiring marketers',
    city: 'Jaipur',
    industry: 'Skincare (D2C)',
    maxCompanies: 15,
    creditBudget: 400,
    summary:
      'Found {n} Jaipur skincare brands. {hot} are hot: they are hiring marketing roles now, and two of them also raised money this year.',
    companies: [
      { name: 'Glowleaf Botanicals', size: '11-50', signals: [['hiring', 'Hiring a Performance Marketing Manager (posted 6 days ago)', 20], ['hiring', 'Hiring a Social Media Executive', 10], ['funding', 'Raised a ₹4 Cr seed round', 25]] },
      { name: 'Rosewater Rituals', size: '11-50', signals: [['hiring', 'Hiring a D2C Growth Lead', 20], ['expansion', 'Launching on Nykaa and Amazon this quarter', 15], ['weak_website', 'Homepage takes 7.8 s to load on mobile', 10]] },
      { name: 'Saffron & Clay', size: '1-10', signals: [['hiring', 'Hiring a Content Creator (Reels)', 15], ['not_in_ai_answers', 'Not named when AI is asked for "best natural skincare brands in Jaipur"', 10], ['growing_reviews', '38 new reviews in 60 days', 5]] },
      { name: 'Pink City Naturals', size: '11-50', signals: [['hiring', 'Hiring a Marketing Manager', 20], ['news', 'Featured in a local news piece on Jaipur D2C brands', 5], ['weak_website', 'No product schema; checkout on a separate domain', 10], ['not_in_search', 'Not on page 1 for "organic face wash Jaipur"', 10]] },
      { name: 'Dew Drop Labs', size: '11-50', signals: [['funding', 'Raised a ₹12 Cr Series A', 25], ['hiring', 'Hiring a Brand Manager', 15], ['company_size', 'Team grew from 18 to 34 people this year', 5]] },
      { name: 'Haldi House Skincare', size: '1-10', signals: [['hiring', 'Hiring a part-time Instagram manager', 10], ['low_rating', 'Rated 3.6 on Google with complaints about delivery', 10]] },
      { name: 'Mitti Organics', size: '1-10', signals: [['weak_website', 'Site has no SSL certificate on checkout', 15], ['not_in_search', 'Not on page 1 for "handmade soap Jaipur"', 10]] },
      { name: 'Amber Fields Beauty', size: '11-50', signals: [['expansion', 'Opened a flagship store at a Jaipur mall', 15], ['growing_reviews', '52 new reviews in 60 days', 5]] },
      { name: 'Neem Tree Naturals', size: '1-10', signals: [['reviews_pain', 'Reviews mention slow replies on WhatsApp', 8], ['not_in_ai_answers', 'Not named in AI answers for herbal skincare', 10]] },
      { name: 'Blue Pottery Skin Co', size: '1-10', signals: [['news', 'Won a local start-up award', 5], ['weak_website', 'Mobile menu broken on product pages', 10]] },
      { name: 'Kesar Glow', size: '1-10', signals: [['no_website', 'Sells only through Instagram; no website', 15]] },
      { name: 'Lotus Leaf Apothecary', size: '1-10', signals: [['growing_reviews', '21 new reviews in 60 days', 5]] },
    ],
  },
  {
    query: 'Dental clinics in Pune with weak websites and low Google ratings',
    city: 'Pune',
    industry: 'Dental clinic',
    maxCompanies: 15,
    creditBudget: 350,
    summary:
      'Found {n} Pune dental clinics. {hot} are hot: slow or broken websites, ratings under 4.0 and missing from "dentist near me" results.',
    companies: [
      { name: 'Smile Studio Kothrud', rating: 3.4, reviews: 88, signals: [['low_rating', 'Rated 3.4 on Google (88 reviews)', 10], ['weak_website', 'Website takes 9.1 s to load on mobile', 15], ['not_in_search', 'Not in the map pack for "dentist Kothrud"', 10], ['reviews_pain', 'Reviews mention long waiting times', 8]] },
      { name: 'Baner Dental Care', rating: 3.7, reviews: 142, signals: [['low_rating', 'Rated 3.7 on Google', 10], ['weak_website', 'No online booking; phone number not clickable', 12], ['not_in_ai_answers', 'Not named when AI is asked for the best dentist in Baner', 10], ['expansion', 'Opening a second clinic in Wakad', 15]] },
      { name: 'Pearl Tooth Clinic', rating: 3.9, reviews: 64, signals: [['weak_website', 'Website built on an expired template; broken images', 15], ['not_in_search', 'Not on page 1 for "root canal Pune"', 10], ['low_rating', 'Rated 3.9 on Google', 6], ['reviews_pain', 'Reviews mention billing surprises', 8]] },
      { name: 'Aundh Family Dentistry', rating: 3.5, reviews: 51, signals: [['no_website', 'No website: Google profile links to Facebook', 15], ['low_rating', 'Rated 3.5 on Google', 10], ['not_in_ai_answers', 'Not named in AI answers for Aundh dentists', 10]] },
      { name: 'Hadapsar Smile Centre', rating: 4.0, reviews: 210, signals: [['weak_website', 'Website has no SSL certificate', 15], ['growing_reviews', '30 new reviews in 60 days', 5]] },
      { name: 'Viman Nagar Dental Lounge', rating: 4.2, reviews: 330, signals: [['not_in_ai_answers', 'Not named in AI answers for cosmetic dentistry in Pune', 10], ['hiring', 'Hiring a front-desk and marketing coordinator', 15]] },
      { name: 'Koregaon Park Orthodontics', rating: 4.4, reviews: 190, signals: [['weak_website', 'Before/after gallery loads 40 MB of images', 10], ['news', 'Doctor quoted in a city paper on clear aligners', 5]] },
      { name: 'Shivaji Nagar Dental Clinic', rating: 3.8, reviews: 40, signals: [['low_rating', 'Rated 3.8 on Google', 8], ['not_in_search', 'Not in the map pack for "dentist Shivaji Nagar"', 10]] },
      { name: 'Kharadi Kids Dental', rating: 4.6, reviews: 120, signals: [['weak_website', 'Contact form returns an error', 10]] },
      { name: 'Wakad Dental Hub', rating: 4.1, reviews: 75, signals: [['not_in_search', 'Not on page 1 for "dental implants Wakad"', 10], ['growing_reviews', '12 new reviews in 60 days', 3]] },
      { name: 'Camp Dental Associates', rating: 4.5, reviews: 400, signals: [['company_size', 'Three clinics and 9 dentists', 5]] },
      { name: 'Magarpatta Smile Care', rating: 3.9, reviews: 33, signals: [['reviews_pain', 'Reviews say calls go unanswered', 8]] },
      { name: 'Deccan Dental Point', rating: 4.3, reviews: 95, signals: [['news', 'Hosted a free dental camp', 3]] },
    ],
  },
  {
    query: 'Specialty coffee roasters in Bengaluru that recently raised funding or opened new cafes',
    city: 'Bengaluru',
    industry: 'Specialty coffee',
    maxCompanies: 15,
    creditBudget: 400,
    summary:
      'Found {n} Bengaluru coffee roasters. {hot} are hot: new money or new cafés this year, and websites that will not keep up.',
    companies: [
      { name: 'Ember Bean Roasters', size: '51-200', signals: [['funding', 'Raised a ₹18 Cr Series A', 25], ['expansion', 'Opening 6 cafés across Bengaluru', 20], ['hiring', 'Hiring a Head of Marketing', 20]] },
      { name: 'Hill Mist Coffee Co', size: '11-50', signals: [['expansion', 'Opened two cafés in Indiranagar and HSR', 20], ['weak_website', 'Online shop has no subscriptions', 10], ['hiring', 'Hiring a Community Manager', 15]] },
      { name: 'Chikmagalur Craft Roasters', size: '11-50', signals: [['funding', 'Raised a ₹3 Cr seed round', 25], ['not_in_ai_answers', 'Not named when AI is asked for the best coffee subscriptions in India', 10], ['growing_reviews', '64 new reviews in 60 days', 5]] },
      { name: 'Third Crack Coffee', size: '11-50', signals: [['expansion', 'New roastery and café in Whitefield', 20], ['weak_website', 'Shop pages load in 6.2 s on mobile', 10], ['news', 'Won a national latte art title', 5], ['hiring', 'Hiring a Digital Marketing Executive', 10]] },
      { name: 'Copper Kettle Roastery', size: '11-50', signals: [['hiring', 'Hiring a Performance Marketer', 20], ['company_size', 'Team doubled this year', 5]] },
      { name: 'Malnad Morning Coffee', size: '1-10', signals: [['weak_website', 'No product reviews on the shop', 10], ['not_in_search', 'Not on page 1 for "buy filter coffee online"', 10]] },
      { name: 'Koramangala Coffee Lab', size: '1-10', signals: [['expansion', 'Second café opening in Jayanagar', 15], ['reviews_pain', 'Reviews mention slow service at weekends', 6]] },
      { name: 'Bloom & Brew Roasters', size: '1-10', signals: [['news', 'Featured in a food magazine roundup', 5], ['growing_reviews', '18 new reviews in 60 days', 5]] },
      { name: 'Silver Oak Coffee Works', size: '11-50', signals: [['not_in_ai_answers', 'Not named in AI answers for Bengaluru roasters', 10]] },
      { name: 'Monsoon Malabar House', size: '1-10', signals: [['no_website', 'Sells through marketplaces only', 15]] },
      { name: 'Cubbon Cup Coffee', size: '1-10', signals: [['growing_reviews', '9 new reviews in 60 days', 3]] },
    ],
  },
];

const ENDPOINT: Record<SignalType, string> = {
  hiring: 'jobs',
  funding: 'news',
  expansion: 'news',
  news: 'news',
  weak_website: 'scrape',
  no_website: 'google_maps',
  not_in_search: 'google',
  not_in_ai_answers: 'google_ai_mode',
  reviews_pain: 'google_maps_reviews',
  low_rating: 'google_maps',
  growing_reviews: 'google_maps_reviews',
  company_size: 'linkedin_company',
  competitor_pain: 'google_maps_reviews',
};

// ── Leads, chats, tasks ──────────────────────────────────────────────────────
const FIRST = ['Aarav', 'Priya', 'Rohan', 'Ananya', 'Vikram', 'Sneha', 'Karan', 'Meera', 'Arjun', 'Isha', 'Neha', 'Rahul', 'Kavya', 'Siddharth', 'Pooja', 'Aditya', 'Divya', 'Nikhil', 'Tanvi', 'Manish'];
const LAST = ['Sharma', 'Mehta', 'Iyer', 'Kulkarni', 'Reddy', 'Joshi', 'Nair', 'Gupta', 'Desai', 'Rao', 'Patil', 'Kapoor', 'Menon', 'Bhat', 'Saxena'];
const EXTRA_COMPANIES = [
  ['Urban Tandoor', 'Restaurant', 'Mumbai'], ['FitForge Gyms', 'Fitness', 'Hyderabad'], ['Little Sprouts Preschool', 'Education', 'Chennai'],
  ['Northstar Realty', 'Real estate', 'Gurugram'], ['Petal & Thread Boutique', 'Fashion retail', 'Kolkata'], ['ClearSight Eye Clinic', 'Healthcare', 'Ahmedabad'],
  ['Summit Physio', 'Healthcare', 'Pune'], ['Brightpath Tutors', 'Education', 'Delhi'], ['Spice Route Caterers', 'Food service', 'Kochi'],
  ['Greenline Solar', 'Solar installers', 'Jaipur'], ['Paws & Claws Vet', 'Veterinary', 'Bengaluru'], ['Crafted Interiors', 'Interior design', 'Mumbai'],
  ['Velocity Motors', 'Car dealership', 'Lucknow'], ['Harbour Yoga Studio', 'Fitness', 'Goa'], ['Lumen Diagnostics', 'Diagnostics lab', 'Indore'],
] as const;
const TAGS = ['inbound', 'from-hunt', 'referral', 'website-form', 'instagram', 'priority-account', 'budget-confirmed', 'needs-proposal'];

const CHAT_SCRIPTS: Array<Array<['customer' | 'ai' | 'user', string]>> = [
  [
    ['customer', 'Hi, saw your post about website rebuilds. What would it cost for a 6 page site?'],
    ['ai', 'Hi! A rebuild of up to 10 pages starts at ₹85,000, including booking forms and mobile speed work. What does the business do?'],
    ['customer', 'We are a dental clinic, 2 doctors. Our current site is very slow.'],
    ['ai', 'Got it. A slow site loses bookings on phones. Can I share 3 clinic sites we built, and book a 15 minute call with our team?'],
    ['customer', 'Yes please, tomorrow after 4 works.'],
    ['user', 'Booked you for 4:30 pm tomorrow. Sending the examples now.'],
  ],
  [
    ['customer', 'Do you manage Instagram for skincare brands?'],
    ['ai', 'Yes: 16 posts and 12 reels a month from ₹25,000, plus influencer campaigns. Which brand is this for?'],
    ['customer', 'Rosewater Rituals. We are launching on Nykaa next month.'],
    ['ai', 'Congratulations on the launch! A launch month usually needs reels plus 10–15 micro-influencers. Want a plan with costs?'],
    ['customer', 'Yes, send it over'],
  ],
  [
    ['customer', 'What is the price of Google Ads management?'],
    ['ai', '₹20,000 a month, managed weekly. Ad spend is separate and goes straight to Google. What monthly ad budget are you thinking of?'],
    ['customer', 'Around 1 lakh a month'],
    ['ai', 'That is a good budget for search campaigns. Shall I ask a specialist to call you today?'],
    ['customer', 'Call after 6 pm'],
  ],
  [
    ['customer', 'We got some bad reviews on Google. Can you help?'],
    ['ai', 'Yes. Our review programme sends a WhatsApp review request after every visit, and we reply to each review within a day. It starts at ₹8,000 a month.'],
    ['customer', 'Can you remove the bad ones?'],
    ['ai', 'We cannot remove genuine reviews, but more happy customers reviewing quickly lifts the rating. Most clinics go up 0.3–0.5 stars in 3 months.'],
    ['customer', 'Ok, let me discuss with my partner'],
  ],
  [
    ['customer', 'Hello, need a landing page for our new café opening'],
    ['ai', 'Hi! A campaign landing page is ₹18,000 and takes about a week. When is the opening?'],
    ['customer', '20th of next month'],
    ['user', 'We can have it live by the 12th with a reservation form. Shall I send the quote?'],
    ['customer', 'Yes'],
  ],
  [
    ['customer', 'Is the SEO audit a one time thing?'],
    ['ai', 'Yes, ₹12,000 once: a report of what stops the site ranking, in priority order. Many clients then take monthly local SEO.'],
    ['customer', 'Ok book it'],
    ['ai', 'Done. Please share your website address and Google Business Profile link.'],
  ],
];

const TASKS: Array<[string, 'low' | 'medium' | 'high' | 'urgent', number]> = [
  ['Send website rebuild proposal', 'high', 1],
  ['Call back after 6 pm about Google Ads', 'urgent', 0],
  ['Share 3 clinic website examples', 'medium', 0],
  ['Prepare influencer plan for launch', 'high', 2],
  ['Follow up on review programme', 'medium', 3],
  ['Send SEO audit invoice', 'medium', 1],
  ['Check if they replied to the quote', 'low', 4],
  ['Book discovery call', 'high', 1],
  ['Draft a reel concepts deck', 'medium', 5],
  ['Confirm ad budget with the owner', 'high', 2],
];

export type SampleDb = ReturnType<typeof drizzle<typeof schema>>;

/**
 * Builds the sample workspace in `db` for `ownerEmail` (plus +riya / +dev agents), all with
 * `password`. Throws when one of the emails already has an account. Used by the CLI below
 * (local databases only) and, on a showcase host, once at API startup (SampleWorkspaceService).
 */
export async function seedLeadhoodSample(db: SampleDb, ownerEmailIn: string, password: string) {
  const ownerEmail = ownerEmailIn.trim().toLowerCase();
  if (password.length < 8) throw new Error('The password needs at least 8 characters.');
  const [local, domain] = ownerEmail.split('@');
  if (!local || !domain) throw new Error(`Not an email address: ${ownerEmail}`);
  const accounts = [
    { name: 'Sample Owner', email: ownerEmail, role: 'owner' as const },
    { name: 'Riya (Sales)', email: `${local}+riya@${domain}`, role: 'agent' as const },
    { name: 'Dev (Sales)', email: `${local}+dev@${domain}`, role: 'agent' as const },
  ];

  const r = rng(20261130);
  const now = Date.now();
  const ago = (days: number, hours = 0) => new Date(now - days * DAY - hours * 3600_000);

  {
    const taken = await db
      .select({ email: users.email })
      .from(users)
      .where(inArray(users.email, accounts.map((a) => a.email)));
    if (taken.length) {
      throw new Error(
        `${taken.map((t) => t.email).join(', ')} already has an account. Pass --email <new address> for a fresh sample workspace.`,
      );
    }

    const counts = await db.transaction(async (tx) => {
      // Workspace and logins
      const [org] = await tx
        .insert(organizations)
        .values({
          slug: buildOrganizationSlug(ORG_NAME),
          settings: {
            ...buildTrialSettings({ plan: 'business', notes: 'Leadhood sample data' }),
            onboarding: { onboardedAt: new Date().toISOString(), source: 'super_admin' },
          },
        })
        .returning();
      const orgId = org.id;
      const passwordHash = await bcrypt.hash(password, 10);
      const userIds: string[] = [];
      for (const a of accounts) {
        const [u] = await tx
          .insert(users)
          .values({ email: a.email, name: a.name, passwordHash, status: 'active' })
          .returning({ id: users.id });
        await tx.insert(organizationMemberships).values({ userId: u.id, organizationId: orgId, role: a.role });
        userIds.push(u.id);
      }
      const [ownerId, ...agentIds] = userIds;
      await seedNewOrganization(tx, orgId, ORG_NAME);

      // Services
      let productCount = 0;
      const productNames: string[] = [];
      for (const c of CATALOG) {
        const [cat] = await tx
          .insert(productCategories)
          .values({ organizationId: orgId, name: c.category, slug: slugify(c.category) })
          .returning({ id: productCategories.id });
        await tx.insert(products).values(
          c.items.map(([name, price, pricingType, unit, description]) => ({
            organizationId: orgId,
            type: 'service',
            name,
            slug: slugify(name),
            description,
            categoryId: cat.id,
            basePrice: price.toFixed(2),
            pricingType,
            unit,
            currency: 'INR',
            isActive: true,
          })),
        );
        productCount += c.items.length;
        productNames.push(...c.items.map((i) => i[0]));
      }

      // Hunts (companies first: leads below link some of them in)
      const huntCompanies: Array<{ name: string; city: string; industry: string; score: number; domain: string }> = [];
      let signalCount = 0;
      for (const [h, hunt] of HUNTS.entries()) {
        const runId = randomUUID();
        const hotCount = hunt.companies.filter((c) => intentScore(c.signals.map(([type, , points]) => ({ type, points }))) >= 40).length;
        const summary = hunt.summary.replace('{n}', String(hunt.companies.length)).replace('{hot}', String(hotCount));
        const startedAt = ago(6 - h * 2, 3);
        const finishedAt = new Date(startedAt.getTime() + r.int(4, 9) * 60_000);
        const [list] = await tx
          .insert(prospectLists)
          .values({
            organizationId: orgId,
            name: `Sample: ${hunt.query}`,
            source: 'hunt',
            hunt: {
              query: hunt.query,
              country: 'in',
              maxCompanies: hunt.maxCompanies,
              creditBudget: hunt.creditBudget,
              summary,
              lastCredits: r.int(180, hunt.creditBudget - 20),
              lastCalls: r.int(30, 60),
            },
            maxPeople: hunt.maxCompanies * 3,
            status: 'ready',
            runId,
            createdBy: ownerId,
            startedAt,
            finishedAt,
            createdAt: startedAt,
          })
          .returning({ id: prospectLists.id });

        const events: Array<{ kind: 'plan' | 'thought' | 'tool' | 'tool_result' | 'company' | 'signal' | 'done'; tool?: string; text: string }> = [
          { kind: 'plan', text: `Plan: find ${hunt.industry.toLowerCase()} businesses in ${hunt.city}, then check hiring, news, Google Maps, their website and AI answers for buying signals.` },
          { kind: 'tool', tool: 'google_maps', text: `Searching Google Maps for ${hunt.industry.toLowerCase()} in ${hunt.city}` },
          { kind: 'tool_result', tool: 'google_maps', text: `${hunt.companies.length + r.int(4, 10)} places found; keeping ${hunt.companies.length} that match` },
        ];

        for (const c of hunt.companies) {
          const domain = `${nameKey(c.name).replace(/ /g, '')}.example`;
          const website = c.signals.some(([t]) => t === 'no_website') ? null : `https://${domain}`;
          const score = intentScore(c.signals.map(([type, , points]) => ({ type, points })));
          const [company] = await tx
            .insert(prospectCompanies)
            .values({
              organizationId: orgId,
              listId: list.id,
              name: c.name,
              nameKey: nameKey(c.name),
              domain: website ? domain : null,
              website,
              city: hunt.city,
              country: 'India',
              industry: hunt.industry,
              fitScore: r.int(55, 95),
              fitReason: `${hunt.industry} in ${hunt.city}, matches "${hunt.query}".`,
              evidence: website ? [{ title: `${c.name} – official site`, url: website }] : [],
              status: score >= 40 ? 'approved' : 'found',
              intentScore: score,
              generalEmail: website ? `hello@${domain}` : null,
              phone: `+91 555 ${r.int(100, 999)} ${r.int(1000, 9999)}`,
              rating: c.rating ?? Math.round((3.8 + r.next() * 1.1) * 10) / 10,
              reviewCount: c.reviews ?? r.int(12, 260),
              address: `${r.int(1, 220)}, ${r.pick(['Main Road', 'MG Road', 'Station Road', 'Ring Road', 'High Street'])}, ${hunt.city}`,
              companySize: c.size ?? null,
              firstRunId: runId,
              createdAt: finishedAt,
            })
            .returning({ id: prospectCompanies.id });
          await tx.insert(prospectSignals).values(
            c.signals.map(([type, text, points], i) => ({
              organizationId: orgId,
              listId: list.id,
              companyId: company.id,
              type,
              text,
              sourceUrl: website ? `${website}/${type === 'hiring' ? 'careers' : type === 'weak_website' ? '' : 'news'}` : null,
              endpoint: ENDPOINT[type],
              points,
              dedupeKey: `${nameKey(c.name)}:${type}:${i}`,
              createdAt: finishedAt,
            })),
          );
          signalCount += c.signals.length;
          events.push({ kind: 'company', text: `${c.name}: intent ${score}` });
          for (const [type, text] of c.signals) events.push({ kind: 'signal', tool: ENDPOINT[type], text: `${c.name}: ${text}` });
          huntCompanies.push({ name: c.name, city: hunt.city, industry: hunt.industry, score, domain });
        }
        events.push({ kind: 'done', text: summary });
        await tx.insert(huntEvents).values(
          events.map((e, i) => ({
            listId: list.id,
            runId,
            kind: e.kind,
            tool: e.tool ?? null,
            text: e.text,
            createdAt: new Date(startedAt.getTime() + i * 4000),
          })),
        );
      }

      // Pipeline: hot hunt companies plus inbound businesses
      const stages = await tx
        .select({ id: leadStages.id, slug: leadStages.slug })
        .from(leadStages)
        .where(eq(leadStages.organizationId, orgId));
      const stageId = (slug: string) => stages.find((s) => s.slug === slug)?.id ?? null;
      const stageMix = ['new', 'new', 'new', 'contacted', 'contacted', 'qualified', 'qualified', 'proposal', 'negotiation', 'won', 'lost', 'future'];
      const leadSources = [
        ...huntCompanies.filter((c) => c.score >= 25).map((c) => ({ company: c.name, industry: c.industry, city: c.city, domain: c.domain, fromHunt: true })),
        ...EXTRA_COMPANIES.map(([company, industry, city]) => ({ company, industry, city, domain: `${nameKey(company).replace(/ /g, '')}.example`, fromHunt: false })),
      ];
      // Two contacts at some companies: about 45 leads in all.
      const leadRows = [...leadSources, ...leadSources.filter((_, i) => i % 2 === 0)].map((s, i) => {
        const first = FIRST[i % FIRST.length];
        const last = LAST[(i * 7) % LAST.length];
        const slug = stageMix[i % stageMix.length];
        const created = ago(r.int(1, 45), r.int(0, 23));
        return {
          organizationId: orgId,
          name: `${first} ${last}`,
          email: `${first.toLowerCase()}.${last.toLowerCase()}${i}@example.com`,
          phone: `+91555${String(1000000 + i).slice(-7)}`,
          company: s.company,
          value: (r.pick([18000, 25000, 45000, 60000, 85000, 120000, 180000, 240000]) as number).toFixed(2),
          tags: [s.fromHunt ? 'from-hunt' : r.pick(TAGS.filter((t) => t !== 'from-hunt')), ...(r.chance(0.3) ? [r.pick(TAGS)] : [])],
          stageId: stageId(slug),
          isOpen: slug !== 'won' && slug !== 'lost',
          priority: r.pick(['low', 'medium', 'medium', 'high', 'urgent'] as const),
          assignedUserId: i % 3 === 0 ? ownerId : agentIds[i % agentIds.length],
          source: s.fromHunt ? 'leadhood_hunt' : r.pick(['whatsapp', 'website', 'instagram', 'referral']),
          customerData: { city: s.city, industry: s.industry, website: `https://${s.domain}` },
          createdAt: created,
          updatedAt: new Date(created.getTime() + r.int(1, 72) * 3600_000),
        };
      });
      const insertedLeads = await tx.insert(leads).values(leadRows).returning({ id: leads.id, name: leads.name, phone: leads.phone, company: leads.company, assignedUserId: leads.assignedUserId });

      await tx.insert(leadNotes).values(
        insertedLeads.flatMap((l, i) =>
          i % 2 === 0
            ? [
                {
                  organizationId: orgId,
                  leadId: l.id,
                  createdById: l.assignedUserId ?? ownerId,
                  content: r.pick([
                    `Spoke to ${l.name.split(' ')[0]}: wants to start next month, budget agreed in principle.`,
                    `Interested in ${r.pick(productNames)}. Asked for case studies.`,
                    'Decision maker is the founder; call before 11 am.',
                    'Comparing us with one other agency. Price is the main question.',
                    'Asked for a quote with GST. Sent on WhatsApp.',
                  ]),
                },
              ]
            : [],
        ),
      );

      // WhatsApp chats for the first leads
      let messageCount = 0;
      const chatLeads = insertedLeads.slice(0, 24);
      for (const [i, l] of chatLeads.entries()) {
        const script = CHAT_SCRIPTS[i % CHAT_SCRIPTS.length];
        const start = ago(r.int(0, 12), r.int(1, 20));
        const last = new Date(start.getTime() + (script.length - 1) * 7 * 60_000);
        const [conv] = await tx
          .insert(conversations)
          .values({
            organizationId: orgId,
            customerPhone: (l.phone ?? '').replace(/\D/g, ''),
            activeLeadId: l.id,
            assignedUserId: l.assignedUserId,
            status: i % 7 === 6 ? 'closed' : 'open',
            unreadCount: script[script.length - 1][0] === 'customer' ? r.int(1, 2) : 0,
            labels: i % 4 === 0 ? ['hot'] : [],
            lastMessageAt: last,
            createdAt: start,
            updatedAt: last,
          })
          .returning({ id: conversations.id });
        await tx.update(leads).set({ conversationId: conv.id }).where(and(eq(leads.id, l.id), eq(leads.organizationId, orgId)));
        await tx.insert(messages).values(
          script.map(([senderType, content], k) => ({
            organizationId: orgId,
            conversationId: conv.id,
            senderType,
            content: k === 0 && senderType === 'customer' && l.company ? content.replace('Hi,', `Hi, this is ${l.name.split(' ')[0]} from ${l.company}.`) : content,
            createdAt: new Date(start.getTime() + k * 7 * 60_000),
          })),
        );
        messageCount += script.length;
      }

      // Tasks
      const taskRows = insertedLeads.slice(0, 30).map((l, i) => {
        const [title, priority, dueInDays] = TASKS[i % TASKS.length];
        const status = i % 5 === 4 ? ('done' as const) : i % 9 === 8 ? ('in_progress' as const) : ('todo' as const);
        const dueAt = new Date(now + (i % 6 === 5 ? -1 : dueInDays) * DAY + 3 * 3600_000);
        return {
          organizationId: orgId,
          title: `${title} – ${l.company ?? l.name}`,
          priority,
          status,
          leadId: l.id,
          assignedToId: l.assignedUserId,
          dueAt,
          completedAt: status === 'done' ? ago(0, r.int(1, 30)) : null,
          source: 'manual',
        };
      });
      await tx.insert(tasks).values(taskRows);

      return {
        orgId,
        products: productCount,
        hunts: HUNTS.length,
        companies: huntCompanies.length,
        hot: huntCompanies.filter((c) => c.score >= 40).length,
        signals: signalCount,
        leads: insertedLeads.length,
        chats: chatLeads.length,
        messages: messageCount,
        tasks: taskRows.length,
      };
    });

    return { counts, accounts };
  }
}

async function main() {
  const url = process.env.DATABASE_URL || '';
  if (!/@(localhost|127\.0\.0\.1|postgres|db)(:\d+)?\//.test(url)) {
    throw new Error('Refusing to seed: DATABASE_URL is not a local database.');
  }
  const password = arg('--password') || `Lh-${randomBytes(6).toString('hex')}`;
  const client = postgres(url, { max: 1 });
  const db = drizzle(client, { schema });
  try {
    const { counts, accounts } = await seedLeadhoodSample(db, arg('--email') || 'sample@leadhood.local', password);
    const appUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
    console.log(`\nSample workspace "${ORG_NAME}" created (local database only, org ${counts.orgId}):`);
    console.log(`  ${counts.products} services, ${counts.hunts} hunts with ${counts.companies} companies (${counts.hot} hot) and ${counts.signals} signals,`);
    console.log(`  ${counts.leads} leads, ${counts.chats} WhatsApp chats (${counts.messages} messages), ${counts.tasks} tasks.\n`);
    console.log(`Log in at ${appUrl}/login (same password for all three):`);
    for (const a of accounts) console.log(`  ${a.role.padEnd(5)}  ${a.email}`);
    console.log(`  Password: ${password}\n`);
  } finally {
    await client.end();
  }
}

// Only when run as a script (npm run seed:leadhood-sample), never when imported by the API.
if (/leadhood-sample-data\.(ts|js)$/.test(process.argv[1] || '')) {
  main().catch((err) => {
    console.error(err?.message || err);
    process.exit(1);
  });
}
