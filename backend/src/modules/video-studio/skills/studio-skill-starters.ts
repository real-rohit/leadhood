/**
 * Built-in starter skills (English, not tied to any brand). Shown in every org's skill list with
 * id `starter:<slug>`; a project can pick one as is, or the person copies it to edit.
 */
import {
  STARTER_SKILL_PREFIX,
  type StudioSkillDraft,
  type StudioSkillView,
} from './studio-skill.types.js';
import { templateSlots } from './studio-skill-parse.util.js';

const COMMON_BRAND_RULES = [
  'Use only the real logo, product photos and app screenshots from the brand assets; never let the AI generate a logo, text, numbers, prices or dashboards.',
  'Never show a competitor brand, a real person who is not in the takes, or a made-up customer.',
];
const COMMON_VARIETY = [
  'Use a different theme, colours, caption style and music from the last video made with this skill.',
];

const tpl = (id: string, title: string, body: string) => ({
  id,
  title,
  body,
  slots: templateSlots(body),
});

/** Slug of the explainer recipe: the default skill of every organisation's videos. */
export const EXPLAINER_SKILL_SLUG = 'presenter-explainer';
/** Starter id of the explainer recipe (`starter:presenter-explainer`). */
export const EXPLAINER_SKILL_ID = `${STARTER_SKILL_PREFIX}${EXPLAINER_SKILL_SLUG}`;

const STARTERS: Array<Omit<StudioSkillDraft, 'autoEdit'> & { autoEdit?: StudioSkillDraft['autoEdit'] }> = [
  {
    name: 'Explainer reel: presenter beside floating panels',
    slug: EXPLAINER_SKILL_SLUG,
    description:
      "The default recipe for every video: the presenter (person or avatar) stands on the right, cut out onto a new premium set, while a glass panel on the left shows one real proof per line (app screens, product photos, numbers). Brand sign on top, kinetic captions, soft music and a sound on every change. Uses this organisation's own logo, colours, products, phone number and website.",
    source: 'starter',
    instructions: [
      'Make a 9:16 explainer reel in the style of a news desk: the presenter speaks to camera and a large floating panel beside them shows what each line is about.',
      "Brand: use only this organisation's own brand: its logo file, its name, its colours, its products, its website and its phone number from the brand settings. Never use another company's name, logo or colours.",
      "Raw take: keep the speaker's own voice and words. Cut repeated lines (keep the last, better take) and long pauses; the video is as long as the trimmed speech plus a 3-second end card.",
      'Layout: the presenter is cut out from the filmed wall and stands at 75% size on the right side of the frame (lower part, head in the upper half), with no shadow; the new set shows around them. A panel on the left, behind the presenter, shows one picture per line and swings in with a slight 3D turn.',
      'Top sign: the real logo with the brand name and its short tagline near the top of the frame. Bottom: a soft dark gradient so captions stay readable.',
      'Set: a premium background that fits the business (for example a night glass executive office, a showroom or a studio), slightly darker than the presenter, with a very slow zoom; no text and no logo in the picture.',
      'Colours: two accent colours from the brand (or a fresh pair when the brand has only one), one clean bold font for everything.',
      'Captions: kinetic slide-up, 2 to 3 words at a time, upper case, in the lower part of the frame below the panel; the brand name and product names light up in the accent colour.',
      "Scene plan: hook line first (the problem in the customer's words), then one panel per line: the pain, what the product does, a real screen or photo as proof, the result, and the call to action. Each panel uses a real screenshot, product photo or the organisation's own facts; numbers only when they are real (label demo data as demo).",
      'Sound: soft ambient music (piano or pad) ducked under the voice; a whoosh on every panel change, a pop when a card lands, a confirm sound on success lines and an impact on the brand reveal. Voice loudness about -15 LUFS, never clipped.',
      'End card: logo, brand name, website and phone number as a clear call to action, held 3 seconds after the speech.',
    ].join(' '),
    outputSteps: [
      "Trimmed script: the speaker's lines in order, repeats and long pauses removed",
      'Hook line (first 2 seconds)',
      'Scene plan: line | seconds | panel content (real screenshot / product photo / fact) | sound effect',
      'Panel card titles and short notes, one per line',
      'Background set prompt',
      'Caption keywords (brand and product names) in the accent colour',
      'Call to action and end card: website and phone number',
      'Caption and hashtags',
      'QA checklist',
    ],
    promptTemplates: [
      tpl(
        'panel-scene',
        'Panel scene',
        'A [SECONDS]-second clean shot of [SUBJECT] for a floating glass panel, [COLOUR PALETTE] accents, soft studio light, photorealistic, no text, no logos, no people.',
      ),
      tpl(
        'studio-background',
        'Studio background',
        'A premium [SETTING] at night, [COLOUR PALETTE] glow, glass and soft reflections, shallow depth of field, empty space on the right for a person standing, no people, no text, no logos.',
      ),
    ],
    brandRules: [
      ...COMMON_BRAND_RULES,
      "Every logo, name, colour, product, website and phone number on screen is this organisation's own, from its brand settings.",
      "The panel never covers the presenter's face; captions sit below the panel.",
    ],
    qaChecklist: [
      'The hook is in the first 2 seconds.',
      'The presenter stands on the right; the panel on the left never covers the face.',
      "Only this organisation's logo, name, colours, products, website and phone number are shown.",
      'Every panel shows a real screenshot, product photo or fact; demo numbers are labelled as demo.',
      'Captions are 2 to 3 words, readable on a phone, with brand and product names lit up.',
      'There is a sound effect on every panel change and the music stays under the voice.',
      'The end card shows the website and phone number for 3 seconds after the speech.',
    ],
    varietyRules: [
      ...COMMON_VARIETY,
      'Change the background set, the accent colour pair and the panel style from the last video made with this skill.',
    ],
    docs: [],
    assets: [],
  },
  {
    name: 'Talking-head reel with AI cutaways',
    slug: 'talking-head-ai-cutaways',
    description:
      'A person talks to camera; every few seconds a short AI cutaway shows what they are talking about. Hook in the first 2 seconds, one idea per line.',
    source: 'starter',
    instructions:
      'Write a short reel for a person speaking to camera. Open with a strong hook (a question, a bold claim or a surprising fact) in the first 2 seconds. Keep each line under 12 words. After the hook, cut to an AI cutaway every 3 to 5 seconds that shows the idea of the line. Close with one clear call to action.',
    outputSteps: [
      'Hook line (under 2 seconds)',
      'Script with timings, one idea per line',
      'Beat sheet: line | seconds | on screen | type (face / cutaway) | sound effect',
      'One AI cutaway prompt per cutaway beat',
      'Caption and hashtags',
      'QA checklist',
    ],
    promptTemplates: [
      tpl(
        'cutaway',
        'AI cutaway clip',
        'A [SECONDS]-second cinematic shot of [SUBJECT], [SETTING], soft natural light, one slow [CAMERA MOVE], photorealistic, no text, no logos, no people looking at the camera.',
      ),
      tpl(
        'studio-background',
        'Studio background',
        'A clean modern studio background in [COLOUR PALETTE], soft gradient light, shallow depth of field, room for a person in the centre, no text.',
      ),
    ],
    brandRules: COMMON_BRAND_RULES,
    qaChecklist: [
      'The hook is in the first 2 seconds.',
      'No line is longer than 12 words.',
      'There is a cutaway at least every 5 seconds after the hook.',
      'Captions never cover the face.',
      'The call to action is said and shown at the end.',
      'No AI-made logo, text or numbers on screen.',
    ],
    varietyRules: COMMON_VARIETY,
    docs: [],
    assets: [],
  },
  {
    name: 'Product showcase',
    slug: 'product-showcase',
    description:
      'Shows one product at its best: close-ups, the problem it solves, three benefits and the offer. Works faceless or with a presenter.',
    source: 'starter',
    instructions:
      'Make a product showcase. Start with the product in a striking close-up and a one-line promise. Show the problem it solves, then three concrete benefits, each with its own shot of the real product. End with the offer or how to buy. Use real product photos and videos first; AI shots only for settings and mood.',
    outputSteps: [
      'Promise line',
      'Problem line',
      'Three benefit lines, each with its shot',
      'Offer / call to action',
      'Caption and hashtags',
      'QA checklist',
    ],
    promptTemplates: [
      tpl(
        'hero-shot',
        'Hero shot',
        'A [SECONDS]-second macro shot of [PRODUCT] on [SURFACE], [LIGHT] light, slow push in, crisp detail, no text and no logos.',
      ),
      tpl(
        'in-use',
        'Product in use',
        'A [SECONDS]-second shot of [PRODUCT] being used in [SETTING], natural movement, photorealistic, no faces in focus, no text.',
      ),
    ],
    brandRules: [
      ...COMMON_BRAND_RULES,
      'The product must look exactly like its real photos: same colour, shape and finish.',
    ],
    qaChecklist: [
      'The product is on screen in the first second.',
      'Each benefit has its own real product shot.',
      'Prices and offers match the live offer exactly.',
      'The call to action says how to buy.',
    ],
    varietyRules: COMMON_VARIETY,
    docs: [],
    assets: [],
  },
  {
    name: 'App or software explainer',
    slug: 'app-explainer',
    description:
      'Explains how an app, website or software works, step by step, with your own screenshots or screen clips: each step zooms into the part of the screen it talks about and shows the click. Faceless with an AI voice, or with a presenter.',
    source: 'starter',
    instructions:
      'Make a step-by-step explainer of the app or website. Hook with the problem it removes (one line, no feature names). Then one line per step in the order a new user does them: what to tap or type and what happens. Each step uses the screenshot or screen clip that shows it (the own pictures given), zoomed into that part of the screen; say the button or field name as it appears on screen. Keep every line short and spoken, one idea per line. End with one clear call to action (where to try it). Never invent features, numbers, prices or screens that are not in the given pictures or facts.',
    outputSteps: [
      'Problem hook',
      'One line per step, each over its screenshot',
      'What the user gets at the end',
      'Call to action',
      'Caption and hashtags',
      'QA checklist',
    ],
    promptTemplates: [
      tpl(
        'step-line',
        'Step line',
        'Step [N]: [ACTION] on the [SCREEN] screen, then [RESULT].',
      ),
    ],
    brandRules: [
      ...COMMON_BRAND_RULES,
      'Show only real screenshots or screen clips of the product; never an AI-drawn screen, dashboard or button.',
      'Words on screen and in the voice match the labels in the app exactly.',
    ],
    qaChecklist: [
      'Every step line has the screenshot that shows it, zoomed into the right part.',
      'The steps are in the order a new user does them.',
      'No feature, number or screen is shown that is not in the given pictures.',
      'Captions are readable on a phone and follow the voice.',
      'The call to action says where to try it.',
    ],
    varietyRules: COMMON_VARIETY,
    docs: [],
    assets: [],
  },
  {
    name: 'Customer testimonial',
    slug: 'customer-testimonial',
    description:
      'A real customer (or the team telling a real customer story) explains the before, the after and why they chose you.',
    source: 'starter',
    instructions:
      'Build the video around a real customer story: who they are, the problem before, what changed after, and one line on why they chose the business. Never invent a customer, a quote or a result. Keep the speaker on screen for the emotional lines and use B-roll of the real work for the rest.',
    outputSteps: [
      'Who the customer is (one line)',
      'Before: the problem',
      'After: the result, only as the customer said it',
      'Why they chose us',
      'Call to action',
      'QA checklist',
    ],
    promptTemplates: [
      tpl(
        'mood',
        'Mood shot',
        'A [SECONDS]-second warm, calm shot of [SETTING] at [TIME OF DAY], gentle camera drift, photorealistic, no people, no text.',
      ),
    ],
    brandRules: [
      ...COMMON_BRAND_RULES,
      'Only real customers and real quotes; never make up a review or a number.',
    ],
    qaChecklist: [
      'The customer and their words are real.',
      'Before and after are both shown.',
      'No result or number is shown that the customer did not say.',
      'Captions are easy to read on a phone.',
    ],
    varietyRules: COMMON_VARIETY,
    docs: [],
    assets: [],
  },
  {
    name: 'Founder story',
    slug: 'founder-story',
    description:
      'The founder tells why the business exists: the spark, the hard part, what they stand for, and an invitation.',
    source: 'starter',
    instructions:
      'The founder speaks to camera in a personal, honest tone. Structure: the spark (why it started), the hard part (one real struggle), the belief (what the business stands for), the invitation (call to action). Use cutaways of the real workplace and work; AI shots only for memories or mood, never for people.',
    outputSteps: [
      'The spark',
      'The hard part',
      'The belief',
      'The invitation',
      'Caption and hashtags',
      'QA checklist',
    ],
    promptTemplates: [
      tpl(
        'memory',
        'Memory / mood cutaway',
        'A [SECONDS]-second nostalgic shot of [OBJECT OR PLACE], film grain, soft window light, slow dolly, no people, no text.',
      ),
    ],
    brandRules: [
      ...COMMON_BRAND_RULES,
      'Never generate the founder or any real person with AI.',
    ],
    qaChecklist: [
      'It sounds personal, not like an advert.',
      'There is one real struggle in it.',
      'The invitation at the end is clear.',
      'Captions never cover the face.',
    ],
    varietyRules: COMMON_VARIETY,
    docs: [],
    assets: [],
  },
];

export function starterSkills(): StudioSkillView[] {
  return STARTERS.map((s) => ({
    ...structuredClone(s),
    autoEdit: s.autoEdit ?? null,
    id: `${STARTER_SKILL_PREFIX}${s.slug}`,
    starter: true,
    learnedRules: [],
    createdBy: null,
    createdAt: null,
    updatedAt: null,
  }));
}

/** True when one of the skills is the explainer recipe (the starter itself or an org's copy of it). */
export function usesExplainerLayout(skills: Array<Pick<StudioSkillView, 'id' | 'slug'>>): boolean {
  return skills.some((s) => s.id === EXPLAINER_SKILL_ID || s.slug === EXPLAINER_SKILL_SLUG);
}

export function starterSkill(id: string): StudioSkillView | null {
  return starterSkills().find((s) => s.id === id) ?? null;
}
