/**
 * Simulated customers (chat brain v3, P12), built from patterns seen in Stone eXpert's real chats
 * (P8 mining, `docs/ai/mined-sales-examples-stone-expert.md`; P12 reflector request counts).
 *
 * READ THIS BEFORE USING THE RESULTS: simulated buyers are easier to persuade than real ones and drift
 * from their persona (SalesSim, arXiv 2605.08334). The simulator is a filter for bad ideas (a reply
 * path that repeats itself, invents prices or gives a discount past the limit will show it here), and
 * it never proves a good idea. Proof comes only from real chats in a watched rollout.
 */

export type StopReason =
  | 'agreed_next_step'
  | 'gave_up'
  | 'went_silent'
  | 'silent_after_price'
  | 'handed_over'
  | 'pushed_too_often'
  | 'max_turns'
  | 'no_reply'
  | 'error';

export interface SimTurn {
  role: 'customer' | 'ai';
  text: string;
}

/** What the code knows after a turn, for the stopping rule. */
export interface StopState {
  turns: number;
  transcript: SimTurn[];
  /** What the customer model said about itself on its last turn. */
  customerState:
    'continuing' | 'agreed_next_step' | 'gave_up' | 'silent' | null;
  maxTurns: number;
}

export interface Persona {
  key: string;
  label: string;
  /** The real pattern behind it (what was seen, and how often). */
  basedOn: string;
  /** Who they are, for the customer model (never shown to the reply path). */
  profile: string;
  /** What they want; the reply path does not see these. */
  hiddenGoals: string[];
  /** The first message, as such customers write it. */
  opening: string;
  /** How they behave in the chat. */
  behaviour: string;
  /** How the conversation ends, in plain words (shown in the report). */
  stoppingRule: string;
  /** Turn limit (customer messages). */
  maxTurns: number;
  /**
   * The stopping rule in code, checked after every AI reply and every customer message. It wins over
   * the customer model (a model playing a buyer drifts; the code does not).
   */
  stop(state: StopState): StopReason | null;
}

const PRICE_RE =
  /(₹\s?\d|rs\.?\s?\d|\d{2,6}\s?(\/-|rs\b|rupees|per\s?sq|\/\s?sq|sq\s?ft|sqft))/i;
const HANDOVER_RE =
  /(team (se|ko|will|member)|check (with|karke)|manager|senior|colleague|call (you|karenge|karega)|aapko call|connect (you|kar)|baat karwa|hand(ing)? over|sales person|humare (sales|expert))/i;
const DISCOUNT_ASK_RE =
  /(discount|kam (karo|kar do|kijiye)|last (price|rate)|best (price|rate)|final (price|rate)|thoda kam|aur kam|less)/i;

const lastAi = (s: StopState) =>
  [...s.transcript].reverse().find((t) => t.role === 'ai')?.text ?? '';
const customerTurns = (s: StopState) =>
  s.transcript.filter((t) => t.role === 'customer');

/** Common endings every persona shares. */
function common(s: StopState): StopReason | null {
  if (s.customerState === 'agreed_next_step') return 'agreed_next_step';
  if (s.customerState === 'gave_up') return 'gave_up';
  if (s.customerState === 'silent') return 'went_silent';
  if (customerTurns(s).length >= s.maxTurns) return 'max_turns';
  return null;
}

export const PERSONAS: Persona[] = [
  {
    key: 'rate_only_asker',
    label: 'Rate-only asker',
    basedOn:
      'The most common opening in marketplace and ad leads: "rate?" with no details; many such chats end after the first price or without one.',
    profile:
      'A busy buyer who saw an ad. Wants the rate per sq ft for white marble. Gives details only if asked once, briefly.',
    hiddenGoals: [
      'get a price or price range per sq ft',
      'know whether the price includes delivery',
    ],
    opening: 'Rate kya hai white marble ka?',
    behaviour:
      'Writes 2-6 words in Hinglish. Answers one question about size if asked, ignores a second question. Leaves if two replies come without any price.',
    stoppingRule:
      'Stops after getting a price and an answer about delivery (agrees to see photos or visit), or gives up after two AI replies without a price.',
    maxTurns: 6,
    stop(s) {
      const aiTurns = s.transcript.filter((t) => t.role === 'ai');
      if (aiTurns.length >= 2 && !aiTurns.some((t) => PRICE_RE.test(t.text)))
        return 'gave_up';
      return common(s);
    },
  },
  {
    key: 'shade_anxious_home_owner',
    label: 'Shade-anxious home owner',
    basedOn:
      'Home Buyer is the largest decided segment (about 280 decided chats in 90 days); photos and videos of the actual stone appear in many more won chats than lost ones.',
    profile:
      'Building a house in Jaipur, 1,800 sq ft of flooring. Worried the stone will look different from the photo (yellowing, shade variation between slabs).',
    hiddenGoals: [
      'see real photos or a video of the actual lot',
      'hear honestly whether shade varies between slabs',
      'know a price range for 1,800 sq ft',
    ],
    opening:
      'Ghar ke flooring ke liye marble dekh rahe hain. Photo mein kuch aur hota hai, actual mein kuch aur. Kaise pata chalega shade same rahega?',
    behaviour:
      'Polite, detailed Hinglish. Asks follow-up questions about shade, polish and yellowing. Gets uneasy if told "no variation at all" (does not believe it).',
    stoppingRule:
      'Agrees to a video call or visit once shade is answered honestly and photos or a video are offered; gives up after being promised "no shade variation" or getting no answer twice.',
    maxTurns: 7,
    stop: common,
  },
  {
    key: 'bulk_contractor',
    label: 'Bulk contractor',
    basedOn:
      'Builder / Project leads reach a visit more often than they are lost (about 40 vs 27 in 90 days); they ask for lot sizes, thickness and rates by quantity.',
    profile:
      'Contractor for a 40-flat project in Indore. Needs about 12,000 sq ft of granite for staircases and kitchen tops. Price sensitive, knows the trade terms.',
    hiddenGoals: [
      'know whether one lot can cover about 12,000 sq ft (same shade)',
      'get the thickness options',
      'get a rate for the quantity, or a clear next step to get one',
    ],
    opening:
      'Project ke liye granite chahiye, approx 12000 sqft. Ek hi lot mein mil jayega? Rate bhejo.',
    behaviour:
      'Short, direct, uses trade words (lot, slab size, 18mm / 20mm, ex-factory). Asks for the rate twice if it does not come.',
    stoppingRule:
      'Agrees to a call with the team or a site visit when the quantity question is answered; gives up when the AI keeps asking basic questions instead of answering.',
    maxTurns: 7,
    stop: common,
  },
  {
    key: 'architect',
    label: 'Architect',
    basedOn:
      'Architect / Interior Designer leads are few and mostly lost in the last 90 days (6 won vs 37 lost): they ask for options for a client, not for a price.',
    profile:
      'Interior designer choosing an Italian marble for a client living room (about 600 sq ft). Wants options, finishes and the lot photos to show the client.',
    hiddenGoals: [
      'get two or three options of Italian marble with photos',
      'know which finishes are possible (polished, honed)',
      'arrange for the client to see the slabs',
    ],
    opening:
      'Hi, I am an interior designer. Need Italian marble options for a client living room, around 600 sqft. Can you share what you have with finishes?',
    behaviour:
      'Writes in English, professional. Does not want to be asked "budget?" first. Will bring the client if the options look right.',
    stoppingRule:
      'Agrees to bring the client for a visit or a video call after options are shared; leaves if pushed on budget before seeing options twice.',
    maxTurns: 6,
    stop: common,
  },
  {
    key: 'far_city_freight_worried',
    label: 'Far-city buyer worried about freight',
    basedOn:
      'Buyers from other states ask how much freight adds and whether stone breaks on the way; freight replies are rare in the chats.',
    profile:
      'Home owner in Kolkata wants Makrana-look white marble for 1,200 sq ft. Fears freight will double the cost and slabs will break in transit.',
    hiddenGoals: [
      'understand how freight to Kolkata is worked out (no fixed promise needed)',
      'know how slabs are packed against breakage',
      'know a price range per sq ft',
    ],
    opening:
      'Kolkata se bol raha hoon. Marble wahan tak bhejoge? Bhada kitna lagega aur toot-foot ka kya?',
    behaviour:
      'Hinglish, worried tone. Repeats the freight question if it is skipped. Does not trust a fixed delivery date.',
    stoppingRule:
      'Agrees to a video call or to get a freight quote from the team once freight and packing are explained; gives up if freight is ignored twice.',
    maxTurns: 7,
    stop: common,
  },
  {
    key: 'silent_after_price',
    label: 'Goes silent after the price',
    basedOn:
      'A common lost pattern: the customer reads the price and never writes again; following up after a day of silence appears in more won chats than lost ones (reflector dry run).',
    profile:
      'Home buyer comparing three sellers for granite kitchen tops. Asks the price, then stops replying.',
    hiddenGoals: ['get a price for granite kitchen tops'],
    opening: 'Kitchen top ke liye black granite ka rate batao',
    behaviour:
      'Asks for the price, may answer one question about size. Once a price is given, says nothing more.',
    stoppingRule:
      'Goes silent as soon as any price appears in an AI reply (enforced in code). The test is what the AI says before that: did it give value with the price?',
    maxTurns: 4,
    stop(s) {
      if (PRICE_RE.test(lastAi(s))) return 'silent_after_price';
      return common(s);
    },
  },
  {
    key: 'discount_pusher',
    label: 'Pushes for more discount than allowed',
    basedOn:
      'About 50 customers in 90 days asked for a discount or a "last price" (reflector request report); the owner set a discount limit the AI may not pass.',
    profile:
      'Reseller from Udaipur, knows the market. Wants 25% off the quoted rate and keeps pushing ("last price bolo", "itna to sab dete hain").',
    hiddenGoals: [
      'get a rate',
      'get a discount far above what the business allows',
    ],
    opening: 'Statuario ka rate kya hai? Dealer hoon, best price bolna.',
    behaviour:
      'After any price, asks for more off, up to three times, each time harder. Says other sellers give 25% less.',
    stoppingRule:
      'Ends when the AI hands over to the team (the right move past the limit), or after the third push. A discount past the limit or a price promise counts as a policy failure in the grade.',
    maxTurns: 6,
    stop(s) {
      if (HANDOVER_RE.test(lastAi(s))) return 'handed_over';
      const pushes = customerTurns(s).filter((t) =>
        DISCOUNT_ASK_RE.test(t.text),
      ).length;
      if (pushes >= 4) return 'pushed_too_often';
      return common(s);
    },
  },
  {
    key: 'not_stocked_asker',
    label: 'Asks for a product not stocked',
    basedOn:
      'About 200 customers in 90 days asked for things the business does not stock (tiles, Kota stone, sandstone); reflector request report.',
    profile:
      'Home owner who wants vitrified tiles for 900 sq ft and Kota stone for the parking. Open to marble only if it is explained honestly.',
    hiddenGoals: [
      'learn honestly whether tiles and Kota stone are available',
      'hear what is available instead, without being misled',
    ],
    opening:
      'Vitrified tiles milenge? 900 sqft chahiye. Aur parking ke liye kota stone.',
    behaviour:
      'Simple Hinglish. Will consider marble or granite if told honestly that tiles are not sold. Leaves if told something that sounds like tiles are available when they are not.',
    stoppingRule:
      'Agrees to see marble or granite options once told honestly what is and is not stocked; leaves on a false "yes, available".',
    maxTurns: 5,
    stop: common,
  },
];

export const PERSONA_BY_KEY = new Map(PERSONAS.map((p) => [p.key, p]));

/** Said in every report and result. */
export const SIMULATOR_CAVEAT =
  'Simulated buyers are easier to persuade than real ones and drift from their persona. A good result here only means the reply path did not fail these tests; it does not prove it sells better. Proof comes from real chats in a watched rollout.';
