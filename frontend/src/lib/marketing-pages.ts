/**
 * G9.A2: Leadhood's feature and industry pages — pages people search for ("WhatsApp CRM",
 * "CRM for marble traders"). Every line describes something Leadhood does today; no numbers
 * we can't stand behind. Comparison pages wait for checked facts about other products.
 */

export type PageSection = { heading: string; paragraphs: string[]; bullets?: string[] };
export type PageFaq = { q: string; a: string };

export type MarketingTopic = {
  slug: string;
  /** Short name for links and breadcrumbs. */
  name: string;
  /** Google title (under ~60 characters with " | Leadhood"). */
  title: string;
  description: string;
  kicker: string;
  heading: string;
  lead: string;
  sections: PageSection[];
  faqs: PageFaq[];
  /** The WhatsApp demo message, so the team knows which page the lead came from. */
  demoMessage: string;
  /** Guide-video feature keys shown as "Watch how it works" (hidden until videos exist). */
  guideVideoKeys?: string[];
};

export const FEATURE_PAGES: MarketingTopic[] = [
  {
    slug: 'whatsapp-crm',
    name: 'WhatsApp CRM',
    title: 'WhatsApp CRM for small businesses in India',
    description:
      'One inbox for every WhatsApp number and salesperson, with chats that turn into leads, follow-ups and a pipeline you can see. Built for Indian MSMEs.',
    kicker: 'Feature · WhatsApp CRM',
    heading: 'A WhatsApp CRM your sales team will actually use',
    lead: 'Your customers already message you on WhatsApp. Leadhood puts those chats in one shared inbox, makes a lead from each new enquiry, and shows who has to follow up with whom, today.',
    sections: [
      {
        heading: 'One inbox for every number and every salesperson',
        paragraphs: [
          'Connect your business WhatsApp numbers and see every conversation in one place, on the web and on the mobile app. Assign a chat to a salesperson, tag it, snooze it, or close it when the deal is done.',
          'Internal notes stay inside your team. Customers only see your replies.',
        ],
        bullets: [
          'Several numbers and several agents in one inbox',
          'Assign, tag, snooze and close chats',
          'Private notes for your team on every chat',
          'Ready for Instagram and Messenger messages too',
        ],
      },
      {
        heading: 'Every enquiry becomes a lead',
        paragraphs: [
          'A new customer message creates a lead automatically, with the chat attached. Move it through your own stages, from new to won or lost, and filter the pipeline in plain words, such as "hot leads in Jaipur this week".',
        ],
      },
      {
        heading: 'Follow-ups that do not slip',
        paragraphs: [
          'Set a follow-up on any chat and it shows up in the salesperson\'s day. Managers see who owes a reply, and the AI flags chats that need a human.',
        ],
      },
      {
        heading: 'Know which marketing brings enquiries',
        paragraphs: [
          'Every post, ad, QR code and website button can carry its own tracked WhatsApp link. When a customer messages through it, Leadhood records where the lead came from, so you can see what is worth paying for.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Do we have to stop using WhatsApp?',
        a: 'No. Your team keeps chatting on WhatsApp. Leadhood connects to your numbers and organises the conversations.',
      },
      {
        q: 'Can several salespeople share one number?',
        a: 'Yes. Chats are assigned to people, so everyone knows whose customer it is, and the owner can see all of them.',
      },
      {
        q: 'Is there a mobile app?',
        a: 'Yes. Salespeople can reply, add notes and see their follow-ups from their phone.',
      },
    ],
    demoMessage: 'Hi Leadhood, I want a demo of Leadhood on WhatsApp',
  },
  {
    slug: 'ai-sales-agent',
    name: 'AI sales agent and follow-ups',
    title: 'AI sales agent and follow-ups on WhatsApp',
    description:
      'AI that replies to WhatsApp enquiries from your own product details, summarises every chat and reminds your team to follow up, with a human always able to take over.',
    kicker: 'Feature · AI follow-ups',
    heading: 'AI that answers enquiries and keeps follow-ups moving',
    lead: 'Most enquiries are lost because nobody replied in time or followed up twice. Leadhood\'s AI answers from your own product details, keeps the lead warm, and hands the chat to a person when it matters.',
    sections: [
      {
        heading: 'Replies from your own details',
        paragraphs: [
          'The AI answers common questions about your products, prices and process using what you have put in Leadhood. It does not make up prices or promises.',
          'You can pause the AI on any chat, or for the whole business, and a salesperson takes over.',
        ],
      },
      {
        heading: 'A summary of every conversation',
        paragraphs: [
          'Open a chat and read what the customer wants, what was offered and what is pending, without scrolling through days of messages.',
        ],
        bullets: [
          'Buying signals and the next step for each lead',
          'Escalation to a person when the AI is unsure',
          'Nurture status you can read at a glance',
        ],
      },
      {
        heading: 'Follow-ups on time',
        paragraphs: [
          'The AI notices when a customer went quiet and reminds the right salesperson, or sends a gentle follow-up when you allow it.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Will the AI talk to customers without our control?',
        a: 'Only if you switch it on, and you can pause it for one chat or for everyone at any time.',
      },
      {
        q: 'Does it work in Hindi?',
        a: 'Yes. It replies in the language the customer writes in, including Hindi and Hinglish.',
      },
      {
        q: 'Where does it get prices from?',
        a: 'From the products and details you add in Leadhood. If something is not there, it asks a person instead of guessing.',
      },
    ],
    demoMessage: 'Hi Leadhood, I want a demo of the AI sales agent',
  },
  {
    slug: 'website-builder',
    name: 'Website builder with blog',
    title: 'Website builder for small businesses, with WhatsApp',
    description:
      'A fast business website made from your Leadhood details, with products, photos, a blog and a WhatsApp button that counts every enquiry. Google-ready from day one.',
    kicker: 'Feature · Website',
    heading: 'A website that sends enquiries to your WhatsApp',
    lead: 'Leadhood builds your business website from what is already in Leadhood: your products, your photos and your details. Every button opens WhatsApp, and every enquiry is counted.',
    sections: [
      {
        heading: 'Made from your own details',
        paragraphs: [
          'Pick a style and Leadhood fills the pages with your products, photos and contact details, with ready sections for your kind of business. Change any text in the editor and publish when you are happy.',
        ],
      },
      {
        heading: 'A blog that answers what customers ask',
        paragraphs: [
          'Write short articles that answer the questions customers send you every day. Leadhood suggests topics from your WhatsApp questions and from Google searches, and each article has its own WhatsApp button, so you can see which ones bring enquiries.',
        ],
      },
      {
        heading: 'Forms and landing pages that bring leads',
        paragraphs: [
          'Add forms that send each enquiry to the right agent, call and WhatsApp buttons on any page, and AI-drafted landing pages for your campaigns, each with its own domain if you want one.',
        ],
      },
      {
        heading: 'Ready for Google',
        paragraphs: [
          'Each page gets its own title, description, sitemap entry and business details in the form Google reads. Connect Google Search Console and Leadhood shows which searches find you and which pages need work.',
        ],
        bullets: [
          'Your own subdomain or your own domain, plus up to 10 extra domains for landing pages',
          'Sitemap, structured data and share images done for you',
          'A website check that lists what to fix on any existing site',
        ],
      },
    ],
    faqs: [
      {
        q: 'Do I need a web designer?',
        a: 'No. The site is made from your Leadhood details, and you can edit the text and photos yourself.',
      },
      {
        q: 'I already have a WordPress or Shopify site. Can Leadhood help?',
        a: 'Yes. The website check lists what to fix, writes the titles and descriptions, and can apply them to WordPress or Shopify for you.',
      },
    ],
    demoMessage: 'Hi Leadhood, I want to see the website builder',
  },
  {
    slug: 'offline-qr-tracking',
    name: 'QR codes for offline ads',
    title: 'Track newspaper, hoarding and van ads with QR codes',
    description:
      'Give every offline ad its own WhatsApp QR code and see how many enquiries and sales each newspaper ad, hoarding or brochure brought, and what each enquiry cost.',
    kicker: 'Feature · Offline campaigns',
    heading: 'Know which offline ad actually brought customers',
    lead: 'Newspaper ads, hoardings, pamphlets, van branding and trade-fair stalls cost real money, and most businesses never know which one worked. Leadhood gives each one its own QR code that opens a WhatsApp chat with you.',
    sections: [
      {
        heading: 'One QR code per ad',
        paragraphs: [
          'Create a campaign, enter what it cost, and print the QR code poster or stickers Leadhood makes for it. When someone scans it, WhatsApp opens with a message that tells you which ad they saw.',
        ],
      },
      {
        heading: 'Enquiries, sales and cost per enquiry',
        paragraphs: [
          'Every chat that starts from the code is counted against the campaign. You see scans, enquiries, won deals and the cost per enquiry, side by side with your other campaigns.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Does the customer need an app to scan?',
        a: 'No. Any phone camera opens the code, and it goes straight to a WhatsApp chat with you.',
      },
      {
        q: 'Can I compare a newspaper ad with a hoarding?',
        a: 'Yes. Each campaign shows its cost, enquiries and sales, so you can compare them directly.',
      },
    ],
    demoMessage: 'Hi Leadhood, I want to track my offline ads',
  },
  {
    slug: 'ai-video-studio',
    name: 'AI Video Studio',
    title: 'AI video maker for business reels and explainers',
    description:
      'Make business videos in Leadhood: say what you want or pick a product, get a scene-by-scene plan, record on a teleprompter or use an AI voice or avatar, add your own photos and clips, and edit by commenting.',
    kicker: 'Feature · AI Video Studio',
    heading: 'Business videos from one line, edited with a comment',
    lead: 'Tell the Video Studio what video you need. The AI plans every scene, you choose how it is made, and when something is not right you comment on that moment and the AI changes it. Anything that costs credits shows its cost before it is made.',
    sections: [
      {
        heading: 'Start with one box',
        paragraphs: [
          'Write what the video is for, such as "a 30-second reel on our new kitchen granite for builders". Type @ to pick a product from your catalogue. Claude writes a scene-by-scene plan: the words for each line and what each scene shows. Already have a script? Paste it and the Studio splits it into lines and scenes as it is.',
        ],
        bullets: [
          'Type @ to pick a product from your catalogue',
          'A scene-by-scene plan: the script and what each scene shows',
          'Or paste your own script',
        ],
      },
      {
        heading: 'Your style, every time',
        paragraphs: [
          'Save how your videos are made as a video skill: the steps, your brand rules and a checklist. Every new video of that kind follows it. Give a reference video or photo you like: Gemini watches it and Claude writes a style profile of its pace, cuts, captions and music. Your video follows that style and never copies the reference\'s content, logos or people.',
        ],
        bullets: [
          '5 ready starter skills: talking-head reel, product showcase, app explainer, customer testimonial and founder story',
          'Write your own skill or import a Claude skill zip',
          'Reference videos and photos turned into a style profile',
        ],
      },
      {
        heading: 'Choose how it is made',
        paragraphs: [
          'Be on camera, stay off camera, or let a presenter speak for you. Every way uses the same plan.',
        ],
        bullets: [
          'You on camera: read from the teleprompter on the web or your phone; the AI picks the best take and cuts the fillers',
          'Faceless with an AI voice: Gemini voice is the low-cost choice, and ElevenLabs adds more voices, including your own cloned voice',
          'An avatar presenter that speaks your script',
        ],
      },
      {
        heading: 'Scenes from your own pictures, or made by AI',
        paragraphs: [
          'Each scene can show your product photos, your own pictures and clips, an AI picture or an AI clip. The AI puts each of your files on the right line and zooms to the part that matters; on an app screen, a cursor clicks where the viewer should look.',
          'AI clips from Google Flow are made in your own Chrome with your own Google account, at 0 Leadhood credits (Google may limit how many). Veo and other AI clip makers use credits, and the cost is shown before anything is made. Captions, music, a colour look and an end card are added for you; with no music of your own, the Studio adds free CC0 tracks. Make it 9:16 for reels and Status, 1:1 for the feed or 16:9 for YouTube and your website.',
        ],
      },
      {
        heading: 'Edit by commenting',
        paragraphs: [
          'Comment on any moment of the video, such as "shorter here" or "warmer colours". The AI turns your comments into edits, shows the cost first and re-makes only what changed. Every round is saved as a version you can compare, restore or approve, and a QA checklist runs before you publish.',
        ],
        bullets: [
          'Comments pinned to a moment of the video',
          'The cost shown before any paid change',
          'Versions to compare, restore and approve',
          'A QA checklist before publishing',
        ],
      },
      {
        heading: 'Your old videos, and other languages',
        paragraphs: [
          'Bring in a video you already made and edit it like a new one. A finished video can also be translated into another language with lip sync, when HeyGen is linked in Connected Apps or ElevenLabs is set up. Everything in the Studio also works from your own AI, such as ChatGPT or Claude, over MCP.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Do I have to be on camera?',
        a: 'No. Make the video faceless with an AI voice, or use an avatar presenter. If you want to be in it, read from the teleprompter on the web or your phone.',
      },
      {
        q: 'What does a video cost?',
        a: 'Writing, voice and editing use AI credits from your plan. AI clips from Google Flow in your own Chrome cost 0 Leadhood credits; Veo and other AI clip makers use credits. The Studio shows the cost before it makes anything paid.',
      },
      {
        q: 'Will it copy the reference video?',
        a: 'No. A reference only gives the style: pace, cuts, captions and music. Its content, logos, people and on-screen text are never copied.',
      },
      {
        q: 'Can it translate a video I already have?',
        a: 'Yes, with a connection: translation with lip sync needs HeyGen linked in Connected Apps, or ElevenLabs.',
      },
      {
        q: 'Can I make videos from ChatGPT or Claude?',
        a: 'Yes. The Video Studio works from your own AI over MCP, with the same permissions as the app, and it asks before it spends credits.',
      },
    ],
    demoMessage: 'Hi Leadhood, I want a demo of the AI Video Studio',
  },
  {
    slug: 'trading-desk',
    guideVideoKeys: ['trading-today', 'trading-deal', 'trading-negotiation', 'trading-relay', 'trading-close', 'trading-qc', 'trading-settings'],
    name: 'AI Trading desk',
    title: 'AI trading desk for WhatsApp: source, quote, close',
    description:
      'Sell what you do not stock. Leadhood asks your vendors for rates, quotes the customer with your margin, relays questions and negotiates both sides without either learning the other, then closes with a PI, payment link and PO.',
    kicker: 'Feature · Trading desk',
    heading: 'Run a trading business without product knowledge',
    lead: 'A customer asks for something you do not have. The AI sources it from your vendors, quotes with your margin, negotiates both sides and closes with your PI, payment link and PO. You approve only the exceptions. The desk is off by default: switch it on in Settings → Trading.',
    sections: [
      {
        heading: 'You buy and sell in your own name',
        paragraphs: [
          'The trading desk works as the principal: your business buys from the vendor and sells to the customer. The PI, the payment link and the PO are always yours. The customer never learns who the vendor is, and the vendor never learns who the customer is: every message to either side passes a privacy filter that stops phone numbers, emails, GSTINs and the other side\'s name.',
        ],
      },
      {
        heading: 'Rates from your vendors in minutes',
        paragraphs: [
          'When a customer asks for a product, the desk ranks your vendors for it and sends a rate request (RFQ) in waves. Vendors who chatted with you recently get a normal message from your sales number. Vendors you have not spoken to get only an approved template from your official WhatsApp number, never from a WhatsApp Web number. A vendor who replies STOP is never asked again.',
        ],
        bullets: [
          'Vendor quotes side by side: rate, stock, size, freight, landed cost, grade and photo match',
          'Quotes far from the usual market rate are flagged',
          'You pick the vendor, or let the desk pick the best one',
        ],
      },
      {
        heading: 'A quote with your margin',
        paragraphs: [
          'The desk works out the landed cost (vendor rate plus freight), adds your margin for that category and rounds the rate up. You set a minimum and a target margin per category, per unit and as a percentage. Before anything goes out you can preview the exact message with the landed cost, your floor and the suggested rate.',
        ],
      },
      {
        heading: 'Questions and haggling, on both sides',
        paragraphs: [
          'When the customer asks about the stone, the desk answers from what it already knows about the material first, and asks the vendor only when it has to, without saying who is asking. When the customer or the vendor bargains, a negotiation engine written in code applies your floor, your target and the number of rounds. The AI only writes the words of a reply the engine has already decided, so it can never give away more than you allow.',
        ],
      },
      {
        heading: 'Close, QC and dispatch',
        paragraphs: [
          'Once the rate is agreed, the desk reconfirms the vendor\'s rate and stock, makes your PI with a Razorpay payment link from your own Razorpay account, and sends the PO. The advance counts as paid only when Razorpay\'s signed webhook confirms it; a payment screenshot only creates a task for accounts. The vendor sends QC photos, the desk compares them with the quote, then tracks the transport, the LR and the delivery.',
        ],
      },
      {
        heading: 'You approve only the exceptions',
        paragraphs: [
          'Choose how much the desk does alone. In Shadow it only drafts and every step waits for you. In Assisted, rate requests and questions go out on their own and quotes wait for you. In Auto it runs the deal and asks you only when the margin is low, the value is high, the vendor is new, the rate is unusual or the QC photos do not match. Approvals come to you on WhatsApp: reply OK, NO or a counter rate.',
        ],
        bullets: [
          'A Today screen: new enquiries, deals in negotiation, approvals, QC and dispatch, today\'s margin',
          'Autonomy per step: rate requests, quotes, questions, negotiation, close, QC',
          'Every step logged on the deal\'s timeline',
        ],
      },
    ],
    faqs: [
      {
        q: 'Is the trading desk on for every account?',
        a: 'No. It is off by default. The owner or an admin switches it on in Settings → Trading, sets the margins and the autonomy, and adds the Razorpay keys.',
      },
      {
        q: 'Will my customer find out who my vendor is?',
        a: 'No. Every outgoing message passes a privacy filter that blocks phone numbers, emails, GSTINs and the other side\'s name. A blocked message is not sent and you are told.',
      },
      {
        q: 'Can the AI agree to a price below my margin?',
        a: 'No. Your floor, target and maximum rounds are applied by code, not by the AI. A deal below your minimum margin waits for your approval.',
      },
      {
        q: 'Do I need my own Razorpay account?',
        a: 'Yes, for payment links. The links are made in your name from your Razorpay keys, and the advance is marked paid only from Razorpay\'s signed webhook.',
      },
    ],
    demoMessage: 'Hi Leadhood, I want a demo of the AI Trading desk',
  },
  {
    slug: 'email-marketing',
    name: 'Email marketing',
    title: 'Email marketing with AI, from your own domain',
    description:
      'Send email campaigns to your leads from Leadhood: audiences from filters, tags or CSV, AI-written emails, scheduled sends, one-click unsubscribe and open, click and reply reports.',
    kicker: 'Feature · Email marketing',
    heading: 'Email campaigns that the AI writes and Leadhood tracks',
    lead: 'Your leads are already in Leadhood. Now you can email them too: pick who gets it, tell the AI what the email is for, and see who opened, clicked and replied, next to their WhatsApp chats.',
    sections: [
      {
        heading: 'Pick the right people in seconds',
        paragraphs: [
          'Build an audience from a lead filter, a segment, a tag or a CSV file. People who unsubscribed, bounced or complained are left out on their own, and you can choose to email only those who agreed to hear from you.',
        ],
        bullets: [
          'Audiences from lead filters, segments, tags or a CSV upload',
          'Unsubscribed, bounced and complained addresses skipped automatically',
          'Opt-out or opt-in-only, as your business needs',
        ],
      },
      {
        heading: 'Describe the goal, get the email',
        paragraphs: [
          'Write one line, such as "Diwali offer on kitchen granite for builders in Jaipur", and the AI drafts the subject, the preview line and the email itself from your business details and the products you pick. Change anything in the block editor, add the customer\'s name with merge fields, and send yourself a test first.',
        ],
      },
      {
        heading: 'Send at the right time, at a safe pace',
        paragraphs: [
          'Send now or schedule it. Leadhood sends in a steady stream instead of all at once, which keeps your domain\'s reputation healthy, and you can pause and resume a campaign at any time.',
        ],
      },
      {
        heading: 'See who opened, clicked and replied',
        paragraphs: [
          'Each campaign has its own report with opens, clicks, replies and unsubscribes. Clicks and replies also land on the lead\'s timeline, so your salesperson knows who is interested before calling.',
        ],
      },
      {
        heading: 'Email steps in your follow-ups',
        paragraphs: [
          'Add email steps to the follow-up campaigns you already run, so a lead who does not answer on WhatsApp can get an email too.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Do I need another email marketing tool?',
        a: 'No. Audiences, templates, sending, unsubscribes and reports are all inside Leadhood, next to your leads and chats.',
      },
      {
        q: 'Can customers unsubscribe?',
        a: 'Yes. Every email has a one-click unsubscribe link and the matching email headers, and your business address goes in the footer.',
      },
      {
        q: 'Does the AI send emails on its own?',
        a: 'No. The AI writes drafts. A person in your team checks and sends or schedules the campaign.',
      },
    ],
    demoMessage: 'Hi Leadhood, I want a demo of email marketing',
  },
  {
    slug: 'email-from-your-domain',
    name: 'Email from your own domain',
    title: 'Send business email from your own domains',
    description:
      'Send from addresses on your own domains, several per business, with the DNS records, DKIM, SPF and DMARC status shown in Leadhood and bouncing addresses blocked automatically.',
    kicker: 'Feature · Sending domains',
    heading: 'Your emails, from your own name and domain',
    lead: 'Customers trust mail from sales@yourcompany.com more than from a free address. Leadhood lets one business send from several of its own domains and addresses, and shows exactly what to set up so mail reaches the inbox.',
    sections: [
      {
        heading: 'Several domains and addresses for one business',
        paragraphs: [
          'Add every domain you own and the addresses you send from, such as sales@, offers@ and support@. Campaigns, follow-ups and replies can each go out from the right one.',
        ],
      },
      {
        heading: 'Setup you can check yourself',
        paragraphs: [
          'Settings → Email lists the DNS records to add at your domain provider and shows the status of each one: DKIM, SPF and DMARC. Press "Check again" after you add them, and Leadhood tells you what is still missing.',
        ],
        bullets: [
          'DNS records shown per domain, ready to copy',
          'DKIM, SPF and DMARC status at a glance',
          'Bounce and complaint rates for each domain',
        ],
      },
      {
        heading: 'Bad addresses are stopped before they hurt you',
        paragraphs: [
          'When an email bounces or someone marks it as spam, that address goes on a block list and Leadhood stops sending to it. Your domain keeps a clean reputation without anyone watching it.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Can I use more than one domain?',
        a: 'Yes. One business can add several domains and several addresses on each.',
      },
      {
        q: 'What do I need to set up?',
        a: 'A few DNS records at your domain provider. Leadhood shows them, checks them and tells you when the domain is ready to send.',
      },
    ],
    demoMessage: 'Hi Leadhood, I want to send email from my own domain',
  },
  {
    slug: 'your-own-domain',
    name: 'Leadhood on your own domain',
    title: 'Leadhood on your own domain, with your brand',
    description:
      'Open Leadhood at your own address, such as app.yourcompany.com, with your name, logo and colour on the login page and in the app. Invite, login and notification links use it too.',
    kicker: 'Feature · Your own domain',
    heading: 'Your team works in your app, on your address',
    lead: 'Give your team one address to remember, such as app.yourcompany.com. They log in there, see your name, logo and colour, and every link Leadhood sends them points back to it.',
    sections: [
      {
        heading: 'Your name, logo and colour',
        paragraphs: [
          'The login page and the app show your business name, your logo and your brand colour. It looks like your own system, because for your team it is.',
        ],
      },
      {
        heading: 'Every link uses your address',
        paragraphs: [
          'Invites to new team members, login links and notification links all open on your domain, so nobody has to remember a second address.',
        ],
      },
      {
        heading: 'Set up in Settings → App domain',
        paragraphs: [
          'Add the two DNS records Leadhood shows at your domain provider and press check. You see the steps and the status, and the address works over secure https once it is verified.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Does the Leadhood address still work?',
        a: 'Yes. Your own domain is an extra way in; nothing changes for people who already use the usual address.',
      },
      {
        q: 'Does logging in on our domain open only our business?',
        a: 'Yes. The login page on your domain shows your brand and is for your own team members.',
      },
    ],
    demoMessage: 'Hi Leadhood, I want Leadhood on my own domain',
  },
  {
    slug: 'website-forms-landing-pages',
    name: 'Website forms and landing pages',
    title: 'Website forms, CTA buttons and AI landing pages',
    description:
      'Build website forms that send each enquiry to the right agent, add call, WhatsApp, form and download buttons to any page, and let AI draft campaign landing pages with UTM capture.',
    kicker: 'Feature · Forms and landing pages',
    heading: 'Turn website visitors into leads your team follows up',
    lead: 'A visitor who fills a form should not wait for someone to check an inbox. With Leadhood every form becomes a lead with an owner, and every campaign can have its own landing page and its own domain.',
    sections: [
      {
        heading: 'Forms that route to the right person',
        paragraphs: [
          'Make as many forms as you need, with your own fields mapped to lead details. Each form sets the lead source, tags and stage, and either goes to the agent you choose or lets your lead routing rules decide. Add an automatic WhatsApp reply and your own thank-you message.',
        ],
        bullets: [
          'Custom fields, required flags and a thank-you message or redirect',
          'Lead source, tags, stage and agent set per form',
          'A built-in spam guard',
          'All submissions in one list under Website → Submissions',
        ],
      },
      {
        heading: 'Buttons that start a conversation',
        paragraphs: [
          'Drop call, WhatsApp, form and download buttons onto any page of your Leadhood website, so a visitor can reach you the way they like.',
        ],
      },
      {
        heading: 'Landing pages drafted by AI',
        paragraphs: [
          'Describe the campaign, such as "Kitchen granite enquiries in Jaipur this Diwali", and the AI drafts a landing page with a form for it. Edit it and publish when it is ready. UTM tags from your ads are saved with each lead, so you know which campaign brought it.',
        ],
      },
      {
        heading: 'A domain for every campaign',
        paragraphs: [
          'Besides your main website domain, add up to 10 more and open a landing page at each one, such as a short address for a newspaper ad or a trade fair.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Where do form enquiries go?',
        a: 'Straight into Leadhood as leads, with the source, tags, stage and agent you set on the form.',
      },
      {
        q: 'Can I see which ad a form lead came from?',
        a: 'Yes. UTM tags in the link are saved on the lead, along with the landing page it came through.',
      },
      {
        q: 'How many domains can one website have?',
        a: 'Its main domain plus up to 10 extra domains for landing pages and campaigns.',
      },
    ],
    demoMessage: 'Hi Leadhood, I want website forms and landing pages',
  },
];

export const INDUSTRY_PAGES: MarketingTopic[] = [
  {
    slug: 'stone-and-marble',
    name: 'Stone and marble',
    title: 'CRM for marble and stone traders on WhatsApp',
    description:
      'For marble, granite and stone yards that sell on WhatsApp: slab photos, rates per sq ft, site visits and follow-ups in one place. Made in Kishangarh.',
    kicker: 'Industry · Stone and marble',
    heading: 'Built in a marble town, for stone businesses',
    lead: 'Leadhood started in Kishangarh, where buyers ask for slab photos, rates per sq ft and samples on WhatsApp all day. It is made for the way stone is sold.',
    sections: [
      {
        heading: 'Slab photos and rates without the chaos',
        paragraphs: [
          'Buyers ask for photos of the exact lot, the thickness, the finish and the rate. Share catalogue photos with or without the product text, and keep every photo a customer sent you in one gallery, so nothing is lost in a phone.',
        ],
      },
      {
        heading: 'From enquiry to site visit to order',
        paragraphs: [
          'Each enquiry becomes a lead with its own stage: rate given, sample sent, site visit, order. Follow-ups remind your team when an architect or contractor goes quiet.',
        ],
      },
      {
        heading: 'A website that shows your stones',
        paragraphs: [
          'The stone industry pack fills your website with where each stone works, how ordering works and a specs table from your products. Add your own projects, and every page has a WhatsApp button.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Can it handle rates per sq ft and per slab?',
        a: 'Yes. Products carry their own unit and price, and the AI quotes only what you have entered.',
      },
      {
        q: 'Our buyers write in Hindi. Does that work?',
        a: 'Yes. The inbox, the AI replies and the website work in Hindi and Hinglish.',
      },
    ],
    demoMessage: 'Hi Leadhood, I have a stone business and want a demo',
  },
  {
    slug: 'granite',
    name: 'Granite',
    title: 'CRM for granite dealers and processors',
    description:
      'For granite dealers, processors and exporters who sell on WhatsApp: track enquiries by colour and size, send photos fast and follow up every quote.',
    kicker: 'Industry · Granite',
    heading: 'Every granite enquiry, quote and follow-up in one place',
    lead: 'Granite buyers compare colours, sizes and finishes across many suppliers. The one who replies first with the right photo and rate, and follows up, wins the order.',
    sections: [
      {
        heading: 'Reply first, with the right photo',
        paragraphs: [
          'Keep your granite colours, sizes and finishes in Leadhood and share them in seconds. The AI can answer the first questions while your team is busy.',
        ],
      },
      {
        heading: 'Quotes that get followed up',
        paragraphs: [
          'Every quote sits on a lead with a follow-up date. Managers see which quotes are waiting and who owns them.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Can different salespeople handle domestic and export buyers?',
        a: 'Yes. Assign chats and leads to people, and each sees their own work.',
      },
    ],
    demoMessage: 'Hi Leadhood, I have a granite business and want a demo',
  },
  {
    slug: 'tiles',
    name: 'Tiles',
    title: 'CRM for tile showrooms and dealers',
    description:
      'For tile showrooms and dealers: answer WhatsApp enquiries with photos and prices, follow up every customer who visited, and see which ads bring buyers.',
    kicker: 'Industry · Tiles',
    heading: 'Turn showroom visits and WhatsApp chats into orders',
    lead: 'Tile buyers visit, take photos, ask family, and then message days later. Leadhood keeps every one of them on a list with a follow-up, so they come back to you.',
    sections: [
      {
        heading: 'Photos and prices on WhatsApp',
        paragraphs: [
          'Share designs from your catalogue with sizes and prices, and keep the customer\'s own room photos with the chat.',
        ],
      },
      {
        heading: 'Follow up every visitor',
        paragraphs: [
          'Add a walk-in as a lead in seconds and set the follow-up. Track your newspaper ads and hoardings with their own QR codes to see which bring buyers in.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Can we track which ad a walk-in customer saw?',
        a: 'Yes. Put a campaign QR code on the ad; the chat it starts is counted against that campaign.',
      },
    ],
    demoMessage: 'Hi Leadhood, I have a tiles business and want a demo',
  },
  {
    slug: 'manufacturing',
    name: 'Manufacturing',
    title: 'WhatsApp CRM for manufacturers in India',
    description:
      'For factories that take enquiries on WhatsApp and IndiaMART: every enquiry as a lead, quotes followed up, and dispatch questions answered without a call.',
    kicker: 'Industry · Manufacturing',
    heading: 'Enquiries from WhatsApp and IndiaMART, followed up properly',
    lead: 'Manufacturers get enquiries from many places, and most need two or three follow-ups before an order. Leadhood brings them into one list, with an owner and a next step for each.',
    sections: [
      {
        heading: 'All enquiries in one pipeline',
        paragraphs: [
          'WhatsApp chats and IndiaMART leads land in the same pipeline, with stages you set: requirement, quote, sample, negotiation, order.',
        ],
      },
      {
        heading: 'Quotes that do not go cold',
        paragraphs: [
          'Follow-ups and escalations keep every quote moving. Proforma invoices can be made and shared from the same place.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Does it pull IndiaMART leads?',
        a: 'Yes. Connect your IndiaMART CRM key and new leads come into Leadhood.',
      },
    ],
    demoMessage: 'Hi Leadhood, I run a factory and want a demo',
  },
  {
    slug: 'wholesale',
    name: 'Wholesale and distribution',
    title: 'WhatsApp CRM for wholesalers and distributors',
    description:
      'For wholesalers and distributors who take orders on WhatsApp: one inbox for the whole team, broadcasts to retailers, and follow-ups on every pending order.',
    kicker: 'Industry · Wholesale',
    heading: 'Run your retailer orders on WhatsApp, without losing any',
    lead: 'Retailers order, ask for rates and chase deliveries on WhatsApp. With several staff on several phones, messages get missed. Leadhood puts them in one inbox with clear owners.',
    sections: [
      {
        heading: 'One inbox, clear owners',
        paragraphs: [
          'Assign each retailer to a salesperson, keep notes on their orders, and see what is pending across the team.',
        ],
      },
      {
        heading: 'Broadcasts to your retailers',
        paragraphs: [
          'Send new stock, rate changes and offers to the right list of retailers, and see who replied.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Can we send rate lists to many retailers at once?',
        a: 'Yes, with broadcasts to the lists you choose.',
      },
    ],
    demoMessage: 'Hi Leadhood, I run a wholesale business and want a demo',
  },
];

export const findTopic = (list: MarketingTopic[], slug: string) => list.find((p) => p.slug === slug);

/** G9.A3 free tools (they run in the browser; no login). */
export const FREE_TOOLS = [
  {
    path: '/tools/whatsapp-link',
    name: 'WhatsApp link and QR code',
    text: 'A wa.me link and a printable QR code that opens a chat with you, with your own starting message.',
  },
  {
    path: '/tools/lost-leads-calculator',
    name: 'Missed follow-up calculator',
    text: 'What the WhatsApp enquiries nobody followed up are roughly worth to you each month.',
  },
];
